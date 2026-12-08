-- Cardápio Web: what its own Edge Functions keep, on top of the integrations base (20261225120000).
-- Forward-only and additive; hosted application requires separate approval. Touches no order, route,
-- iFood or base function: only new tables and functions, all named cardapio_web_*.
--
--   1. The connection attempts: the store's owner (or manager) clicks "Conectar" on the Integrações
--      page; cardapio-web-oauth keeps the opaque state and the PKCE verifier here (never in the URL,
--      10 minutes, used once) and takes them back when Cardápio Web sends the browser back. The
--      tokens it gets then wait here too, and the link is made only when the SAME signed-in user
--      confirms from the panel: a Cardápio Web authorization started by someone else (a link sent to
--      the store's owner) can never tie that owner's Cardápio Web store to another RpmDelivery store.
--   2. Courier ↔ Cardápio Web driver: Cardápio Web only takes a driver registered in the store's own
--      Cardápio Web account (id and name; the API cannot create one). The store picks the driver for
--      each courier on the Integrações page (MANUAL), or the outbox matches the same name once (NAME).
--      A pick belongs to the Cardápio Web account it was made for: reconnecting another account
--      ignores the old picks.
begin;

-- =========================================================
-- 1. Connection attempts (service_role only)
-- =========================================================
create table private.cardapio_web_oauth_attempts (
  state text primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  verifier text not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp() + interval '10 minutes',
  -- Set when Cardápio Web sends the browser back (the state is used then, once).
  taken_at timestamptz,
  -- After the code is traded: what the panel's confirmation links (with the same user).
  confirm_token text unique,
  account_id text,
  account_name text,
  secret jsonb,
  constraint cardapio_web_oauth_attempts_state_check check (state ~ '^[A-Za-z0-9_-]{32,128}$'),
  constraint cardapio_web_oauth_attempts_verifier_check check (verifier ~ '^[A-Za-z0-9._~-]{43,128}$'),
  constraint cardapio_web_oauth_attempts_confirm_check check (confirm_token is null or confirm_token ~ '^[A-Za-z0-9_-]{32,128}$'),
  constraint cardapio_web_oauth_attempts_secret_check check (secret is null or (jsonb_typeof(secret) = 'object'
    and pg_column_size(secret) <= 8192))
);
create index cardapio_web_oauth_attempts_store_idx on private.cardapio_web_oauth_attempts (restaurant_id);

-- A new attempt by the store's owner or manager. Old attempts (expired, or beyond the last 5 of the
-- store) are dropped, so the table stays small.
create function public.cardapio_web_oauth_begin(p_user_id uuid, p_restaurant_id uuid, p_state text, p_verifier text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.is_store_manager(p_user_id, p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  delete from private.cardapio_web_oauth_attempts a where a.expires_at < clock_timestamp();
  delete from private.cardapio_web_oauth_attempts a
    where a.restaurant_id = p_restaurant_id and a.state in (
      select b.state from private.cardapio_web_oauth_attempts b where b.restaurant_id = p_restaurant_id
        order by b.created_at desc offset 4);
  insert into private.cardapio_web_oauth_attempts (state, restaurant_id, user_id, verifier)
    values (p_state, p_restaurant_id, p_user_id, p_verifier);
end; $$;

-- Takes the attempt back, once: { restaurantId, userId, verifier }, or null (unknown, used or expired).
create function public.cardapio_web_oauth_take(p_state text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_attempt private.cardapio_web_oauth_attempts;
begin
  update private.cardapio_web_oauth_attempts a set taken_at = clock_timestamp()
    where a.state = p_state and a.taken_at is null and a.expires_at >= clock_timestamp()
    returning * into v_attempt;
  if v_attempt.state is null then return null; end if;
  return jsonb_build_object('restaurantId', v_attempt.restaurant_id, 'userId', v_attempt.user_id,
    'verifier', v_attempt.verifier);
end; $$;

-- The code was traded: the Cardápio Web store that authorized and its tokens wait for the panel's
-- confirmation (10 more minutes), under a new one-time token.
create function public.cardapio_web_oauth_finish(p_state text, p_confirm_token text, p_account_id text,
  p_account_name text, p_secret jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update private.cardapio_web_oauth_attempts a set confirm_token = p_confirm_token,
      account_id = left(private.clean_text(p_account_id), 120), account_name = left(private.clean_text(p_account_name), 160),
      secret = p_secret, expires_at = clock_timestamp() + interval '10 minutes'
    where a.state = p_state and a.taken_at is not null and a.confirm_token is null;
  return found;
end; $$;

-- The panel confirms, with the signed-in user's id: only the user who started the attempt links it.
-- Answers the link's id; RPM_CONNECT_EXPIRED (unknown, used or late) or RPM_CONNECT_OTHER_USER.
create function public.cardapio_web_oauth_confirm(p_user_id uuid, p_confirm_token text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_attempt private.cardapio_web_oauth_attempts;
begin
  select * into v_attempt from private.cardapio_web_oauth_attempts a
    where a.confirm_token = p_confirm_token for update;
  if v_attempt.state is null or v_attempt.expires_at < clock_timestamp() or v_attempt.account_id is null then
    raise exception 'RPM_CONNECT_EXPIRED' using errcode='P0002'; end if;
  if v_attempt.user_id is distinct from p_user_id then
    raise exception 'RPM_CONNECT_OTHER_USER' using errcode='42501'; end if;
  delete from private.cardapio_web_oauth_attempts a where a.state = v_attempt.state;
  return public.integration_connect(v_attempt.user_id, v_attempt.restaurant_id, 'CARDAPIO_WEB',
    v_attempt.account_id, v_attempt.account_name, null, v_attempt.secret);
end; $$;

-- The store's Cardápio Web link, for a manager about to list its drivers. Raises otherwise.
create function public.cardapio_web_manager_link(p_user_id uuid, p_restaurant_id uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare v_id uuid;
begin
  if not private.is_store_manager(p_user_id, p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  select si.id into v_id from public.store_integrations si
    where si.restaurant_id = p_restaurant_id and si.provider = 'CARDAPIO_WEB'
      and si.status in ('ACTIVE', 'PAUSED');
  if v_id is null then raise exception 'RPM_INTEGRATION_OFF' using errcode='P0002'; end if;
  return v_id;
end; $$;

-- =========================================================
-- 2. Courier ↔ Cardápio Web driver
-- =========================================================
create table private.cardapio_web_drivers (
  integration_id uuid not null references public.store_integrations(id) on delete cascade,
  courier_id uuid not null references public.couriers(id) on delete cascade,
  -- The Cardápio Web account (store_integrations.external_account_id) the pick was made in.
  account_id text not null,
  driver_id bigint not null,
  driver_name text,
  matched text not null default 'MANUAL',
  updated_at timestamptz not null default clock_timestamp(),
  primary key (integration_id, courier_id),
  constraint cardapio_web_drivers_driver_check check (driver_id between 1 and 9007199254740991),
  constraint cardapio_web_drivers_name_check check (driver_name is null or char_length(driver_name) <= 200),
  constraint cardapio_web_drivers_matched_check check (matched in ('MANUAL', 'NAME'))
);

-- The driver for the courier on this link (service_role, the outbox). Null: none picked.
create function public.cardapio_web_driver_for(p_integration_id uuid, p_courier_id uuid)
returns bigint language sql stable security definer set search_path='' as $$
  select d.driver_id from private.cardapio_web_drivers d
    join public.store_integrations si on si.id = d.integration_id
    where d.integration_id = p_integration_id and d.courier_id = p_courier_id
      and d.account_id = si.external_account_id and si.status <> 'DISCONNECTED';
$$;

-- The outbox found the driver by the courier's name: kept, unless the store already picked one.
create function public.cardapio_web_remember_driver(p_integration_id uuid, p_courier_id uuid,
  p_driver_id bigint, p_driver_name text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_account text;
begin
  select si.external_account_id into v_account from public.store_integrations si
    where si.id = p_integration_id and si.provider = 'CARDAPIO_WEB' and si.status <> 'DISCONNECTED';
  if v_account is null or p_driver_id is null or p_driver_id < 1 then return false; end if;
  insert into private.cardapio_web_drivers (integration_id, courier_id, account_id, driver_id, driver_name, matched)
    values (p_integration_id, p_courier_id, v_account, p_driver_id, left(private.clean_text(p_driver_name), 200), 'NAME')
    on conflict (integration_id, courier_id) do update set account_id = excluded.account_id,
        driver_id = excluded.driver_id, driver_name = excluded.driver_name, matched = 'NAME',
        updated_at = clock_timestamp()
      where private.cardapio_web_drivers.account_id <> excluded.account_id;
  return true;
end; $$;

-- The store (authenticated, owner or manager): its active couriers and the driver picked for each.
create function public.get_cardapio_web_couriers(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_link public.store_integrations;
begin
  if not private.is_store_manager(auth.uid(), p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  select * into v_link from public.store_integrations si
    where si.restaurant_id = p_restaurant_id and si.provider = 'CARDAPIO_WEB' and si.status <> 'DISCONNECTED';
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'courierId', co.id,
        'name', coalesce(nullif(p.name, ''), 'Motoboy'),
        'driverId', d.driver_id,
        'driverName', d.driver_name,
        'matched', d.matched)
      order by lower(coalesce(p.name, '')), co.id)
      from public.restaurant_couriers rc
      join public.couriers co on co.id = rc.courier_id
      join public.profiles p on p.id = co.user_id
      left join private.cardapio_web_drivers d on d.courier_id = co.id and d.integration_id = v_link.id
        and d.account_id = v_link.external_account_id
      where rc.restaurant_id = p_restaurant_id and rc.status = 'ACTIVE'), '[]'::jsonb);
end; $$;

-- The store picks the driver for a courier (null: none, the courier's name is not sent).
create function public.set_cardapio_web_driver(p_restaurant_id uuid, p_courier_id uuid,
  p_driver_id bigint, p_driver_name text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_link public.store_integrations;
begin
  if not private.is_store_manager(auth.uid(), p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  select * into v_link from public.store_integrations si
    where si.restaurant_id = p_restaurant_id and si.provider = 'CARDAPIO_WEB'
      and si.status in ('ACTIVE', 'PAUSED') and si.external_account_id is not null;
  if v_link.id is null then raise exception 'RPM_INTEGRATION_OFF' using errcode='P0002'; end if;
  if not exists (select 1 from public.restaurant_couriers rc
      where rc.restaurant_id = p_restaurant_id and rc.courier_id = p_courier_id and rc.status = 'ACTIVE') then
    raise exception 'RPM_COURIER_NOT_FOUND' using errcode='P0002'; end if;
  if p_driver_id is null then
    delete from private.cardapio_web_drivers d where d.integration_id = v_link.id and d.courier_id = p_courier_id;
    return true;
  end if;
  if p_driver_id < 1 or p_driver_id > 9007199254740991 then
    raise exception 'RPM_INTEGRATION_FIELDS' using errcode='22023'; end if;
  insert into private.cardapio_web_drivers (integration_id, courier_id, account_id, driver_id, driver_name, matched)
    values (v_link.id, p_courier_id, v_link.external_account_id, p_driver_id,
      left(private.clean_text(p_driver_name), 200), 'MANUAL')
    on conflict (integration_id, courier_id) do update set account_id = excluded.account_id,
      driver_id = excluded.driver_id, driver_name = excluded.driver_name, matched = 'MANUAL',
      updated_at = clock_timestamp();
  return true;
end; $$;

-- =========================================================
-- Grants
-- =========================================================
alter table private.cardapio_web_oauth_attempts enable row level security;
alter table private.cardapio_web_drivers enable row level security;
revoke all on table private.cardapio_web_oauth_attempts, private.cardapio_web_drivers
  from public, anon, authenticated;

revoke all on function public.cardapio_web_oauth_begin(uuid, uuid, text, text),
  public.cardapio_web_oauth_take(text),
  public.cardapio_web_oauth_finish(text, text, text, text, jsonb),
  public.cardapio_web_oauth_confirm(uuid, text),
  public.cardapio_web_manager_link(uuid, uuid),
  public.cardapio_web_driver_for(uuid, uuid),
  public.cardapio_web_remember_driver(uuid, uuid, bigint, text),
  public.get_cardapio_web_couriers(uuid),
  public.set_cardapio_web_driver(uuid, uuid, bigint, text)
  from public, anon, authenticated;
grant execute on function public.cardapio_web_oauth_begin(uuid, uuid, text, text),
  public.cardapio_web_oauth_take(text),
  public.cardapio_web_oauth_finish(text, text, text, text, jsonb),
  public.cardapio_web_oauth_confirm(uuid, text),
  public.cardapio_web_manager_link(uuid, uuid),
  public.cardapio_web_driver_for(uuid, uuid),
  public.cardapio_web_remember_driver(uuid, uuid, bigint, text)
  to service_role;
grant execute on function public.get_cardapio_web_couriers(uuid),
  public.set_cardapio_web_driver(uuid, uuid, bigint, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
