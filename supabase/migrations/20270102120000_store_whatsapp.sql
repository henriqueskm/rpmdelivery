-- The store's own WhatsApp (Orkesio): "saiu para entrega" and "está chegando" leave from the number
-- the customer already talks to. Forward-only and additive; hosted application requires separate
-- approval. Design: docs/store-whatsapp.md
--
-- The queue stays public.delivery_notifications, exactly as it was (one message of each kind per
-- delivery, 30 and 10 minute limits, 3 tries). What is new is who sends it: a store that linked its
-- number (a QR code read on its phone, like WhatsApp Web) sends through its own inbox at Orkesio.
--
--   private.store_whatsapp     one inbox per store: its id and token (never leave the Edge Functions),
--                              the last state known, and whether the store paused the messages.
--   get_store_whatsapp         what the store sees: state, number, how many went out and failed.
--   set_store_whatsapp_paused  the store stops the messages for a while.
--   whatsapp_store_*           the Edge Functions (service_role): link, record the state, unlink.
--   open_route_whatsapp        dispatch-notifications: the inbox a route's messages leave from.
begin;

create table private.store_whatsapp (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  inbox_id text not null unique,
  token text not null,
  status text not null default 'CONNECTING',
  paused boolean not null default false,
  phone text,
  profile_name text,
  -- Why it is off, in Orkesio's own words: logged_out, banned, plan_limit, token_expired...
  reason text,
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  -- First time the number was linked; null while the store never finished reading the code.
  connected_at timestamptz,
  status_at timestamptz not null default clock_timestamp(),
  constraint store_whatsapp_status_check check (status in ('CONNECTING', 'CONNECTED', 'DISCONNECTED')),
  constraint store_whatsapp_inbox_check check (inbox_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  constraint store_whatsapp_token_check check (char_length(token) between 8 and 500 and token !~ '[[:cntrl:][:space:]]'),
  constraint store_whatsapp_phone_check check (phone is null or phone ~ '^[0-9]{8,15}$'),
  constraint store_whatsapp_name_check check (char_length(profile_name) <= 120),
  constraint store_whatsapp_reason_check check (char_length(reason) <= 60)
);
alter table private.store_whatsapp enable row level security;

-- =========================================================
-- The store (authenticated)
-- =========================================================
create function public.get_store_whatsapp(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_since timestamptz := clock_timestamp() - interval '24 hours';
begin
  perform private.require_member_to_read(p_restaurant_id);
  return jsonb_build_object(
    'canManage', private.is_store_manager(auth.uid(), p_restaurant_id),
    'link', (
      select jsonb_build_object(
          'status', w.status, 'paused', w.paused, 'phone', w.phone, 'profileName', w.profile_name,
          'reason', w.reason, 'connectedAt', w.connected_at,
          'lastSentAt', (select max(n.sent_at) from public.delivery_notifications n
            where n.restaurant_id = w.restaurant_id and n.provider = 'orkesio' and n.status = 'SENT'),
          'sent24h', (select count(*) from public.delivery_notifications n
            where n.restaurant_id = w.restaurant_id and n.provider = 'orkesio' and n.status = 'SENT'
              and n.sent_at >= v_since),
          -- Not the ones that only came too late (EXPIRED) or whose stop had passed (NOT_NEXT).
          'failed24h', (select count(*) from public.delivery_notifications n
            where n.restaurant_id = w.restaurant_id and n.provider = 'orkesio' and n.status = 'FAILED'
              and n.created_at >= v_since and coalesce(n.error_message, '') not in ('EXPIRED', 'NOT_NEXT')))
        from private.store_whatsapp w where w.restaurant_id = p_restaurant_id));
end; $$;

create function public.set_store_whatsapp_paused(p_restaurant_id uuid, p_paused boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'RPM_AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.is_store_manager(auth.uid(), p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  if p_paused is null then raise exception 'RPM_WHATSAPP_FIELDS' using errcode='22023'; end if;
  update private.store_whatsapp set paused = p_paused where restaurant_id = p_restaurant_id;
  if not found then raise exception 'RPM_WHATSAPP_NOT_FOUND' using errcode='P0002'; end if;
  return p_paused;
end; $$;

-- =========================================================
-- The Edge Functions (service_role)
-- =========================================================
-- The store's inbox, for a member the function identified by the JWT; canManage says whether they may
-- link and unlink. link is null when the store has none yet.
create function public.whatsapp_store_access(p_user_id uuid, p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_user_id is null or not exists (
      select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
        where rm.restaurant_id = p_restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active) then
    raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002'; end if;
  return jsonb_build_object(
    'canManage', private.is_store_manager(p_user_id, p_restaurant_id),
    'restaurantName', (select r.name from public.restaurants r where r.id = p_restaurant_id),
    'link', (select jsonb_build_object('inboxId', w.inbox_id, 'token', w.token, 'status', w.status,
        'connectedAt', w.connected_at)
      from private.store_whatsapp w where w.restaurant_id = p_restaurant_id));
end; $$;

-- Keeps the inbox just created. Two clicks at the same time create two inboxes: the first one kept
-- wins and its id comes back, so the function deletes the other.
create function public.whatsapp_store_save(p_user_id uuid, p_restaurant_id uuid, p_inbox_id text, p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.is_store_manager(p_user_id, p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  insert into private.store_whatsapp (restaurant_id, inbox_id, token, created_by)
    values (p_restaurant_id, p_inbox_id, p_token, p_user_id)
    on conflict (restaurant_id) do nothing;
  return (select jsonb_build_object('inboxId', w.inbox_id, 'token', w.token)
    from private.store_whatsapp w where w.restaurant_id = p_restaurant_id);
end; $$;

-- What Orkesio says about the inbox now. Answers false when the store no longer has this inbox.
create function public.whatsapp_store_status(p_restaurant_id uuid, p_inbox_id text, p_status text,
  p_phone text default null, p_profile_name text default null, p_reason text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '');
begin
  if p_status is null or p_status not in ('CONNECTING', 'CONNECTED', 'DISCONNECTED') then
    raise exception 'RPM_WHATSAPP_FIELDS' using errcode='22023'; end if;
  if v_phone !~ '^[0-9]{8,15}$' then v_phone := null; end if;
  update private.store_whatsapp w set
      status = p_status,
      phone = coalesce(v_phone, w.phone),
      profile_name = coalesce(left(private.clean_text(p_profile_name), 120), w.profile_name),
      reason = case when p_status = 'DISCONNECTED' then left(private.clean_text(p_reason), 60) end,
      connected_at = case when p_status = 'CONNECTED' then coalesce(w.connected_at, clock_timestamp()) else w.connected_at end,
      status_at = case when w.status is distinct from p_status then clock_timestamp() else w.status_at end
    where w.restaurant_id = p_restaurant_id and w.inbox_id = p_inbox_id;
  return found;
end; $$;

create function public.whatsapp_store_remove(p_user_id uuid, p_restaurant_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.is_store_manager(p_user_id, p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  delete from private.store_whatsapp where restaurant_id = p_restaurant_id;
  return found;
end; $$;

-- The inbox a route's messages leave from, for the route's courier or a member of its store. Null when
-- the store linked no number (then nothing changes: the platform's own number, if set up). The route's
-- waiting messages are marked as Orkesio's, which is what the store's card counts.
create function public.open_route_whatsapp(p_user_id uuid, p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_store uuid;
  v_link private.store_whatsapp;
begin
  select r.restaurant_id into v_store from public.routes r
    where r.id = p_route_id and p_user_id is not null and (
      exists (select 1 from public.couriers c where c.id = r.courier_id and c.user_id = p_user_id)
      or exists (select 1 from public.restaurant_members rm join public.restaurants s on s.id = rm.restaurant_id
        where rm.restaurant_id = r.restaurant_id and rm.user_id = p_user_id and rm.active and s.is_active));
  if v_store is null then raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002'; end if;
  select * into v_link from private.store_whatsapp where restaurant_id = v_store and connected_at is not null;
  if not found then return null; end if;
  if not v_link.paused then
    update public.delivery_notifications n set provider = 'orkesio'
      from public.route_deliveries rd
      where rd.route_id = p_route_id and n.delivery_id = rd.delivery_id
        and n.channel = 'WHATSAPP' and n.status = 'PENDING' and n.provider is distinct from 'orkesio';
  end if;
  return jsonb_build_object('restaurantId', v_store, 'inboxId', v_link.inbox_id, 'token', v_link.token,
    'status', v_link.status, 'paused', v_link.paused,
    'waiting', (select count(*) from public.delivery_notifications n
      join public.route_deliveries rd on rd.delivery_id = n.delivery_id and rd.route_id = p_route_id
      where n.channel = 'WHATSAPP' and n.status = 'PENDING'));
end; $$;

-- =========================================================
-- Privileges
-- =========================================================
revoke all on table private.store_whatsapp from public, anon, authenticated;
revoke all on function public.get_store_whatsapp(uuid) from public, anon, authenticated;
revoke all on function public.set_store_whatsapp_paused(uuid, boolean) from public, anon, authenticated;
revoke all on function public.whatsapp_store_access(uuid, uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_store_save(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.whatsapp_store_status(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.whatsapp_store_remove(uuid, uuid) from public, anon, authenticated;
revoke all on function public.open_route_whatsapp(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_store_whatsapp(uuid) to authenticated;
grant execute on function public.set_store_whatsapp_paused(uuid, boolean) to authenticated;
grant execute on function public.whatsapp_store_access(uuid, uuid) to service_role;
grant execute on function public.whatsapp_store_save(uuid, uuid, text, text) to service_role;
grant execute on function public.whatsapp_store_status(uuid, text, text, text, text, text) to service_role;
grant execute on function public.whatsapp_store_remove(uuid, uuid) to service_role;
grant execute on function public.open_route_whatsapp(uuid, uuid) to service_role;

commit;
