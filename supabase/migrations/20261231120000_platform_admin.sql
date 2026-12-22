-- Painel de administração da RpmDelivery: aprovação de lojas, acompanhamento e mensagens de erro.
-- Forward-only; hosted application requires separate approval.
--
-- 1. A store created on the site starts PENDING and cannot do anything until a platform admin
--    approves it. The switch is the existing public.restaurants.is_active: most commands already
--    refuse an inactive store, and the three membership helpers behind RLS and the reads now do too.
--    Every store that exists today enters as it is (active stays active).
-- 2. private.store_accounts keeps what only the platform sees: status, trial, monthly fee, notes.
--    Nothing here is readable through the API except by the admin_* functions.
-- 3. private.feedback_reports: "Relatar erro ou sugestão", from the store's menu and the courier's app.
-- 4. private.admin_alerts: outbox of the admin's browser notifications (Edge Function admin-alerts).
--
-- A platform admin is a row in private.platform_admins, inserted by hand (docs/platform-admin.md):
-- no function of the API can create one.
begin;

-- =========================================================
-- 1. Tables
-- =========================================================
create table private.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);

-- status: PENDING (waiting for the approval), ACTIVE, SUSPENDED (was active), REFUSED.
-- restaurants.is_active is true only for ACTIVE; both change together, in admin_review_store.
-- trial_ends_on only warns the admin: nothing is blocked by date.
create table private.store_accounts (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  status text not null,
  trial_ends_on date,
  monthly_fee_cents integer,
  due_on date,
  note text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint store_accounts_status_check check (status in ('PENDING', 'ACTIVE', 'SUSPENDED', 'REFUSED')),
  constraint store_accounts_fee_check check (monthly_fee_cents is null or monthly_fee_cents between 0 and 10000000),
  constraint store_accounts_due_check check (due_on is null or monthly_fee_cents is not null),
  constraint store_accounts_trial_check check (trial_ends_on is null or monthly_fee_cents is null),
  constraint store_accounts_note_check check (char_length(note) <= 2000)
);

create table private.store_account_log (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  action text not null,
  detail text,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  constraint store_account_log_action_check check (action in
    ('SIGNUP', 'APPROVED', 'REFUSED', 'SUSPENDED', 'REACTIVATED', 'BILLING', 'PAID')),
  constraint store_account_log_detail_check check (detail is null or char_length(detail) <= 500)
);
create index store_account_log_store_idx on private.store_account_log (restaurant_id, created_at desc);

create table private.feedback_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  client_request_id uuid not null,
  origin text not null,
  restaurant_id uuid references public.restaurants(id) on delete set null,
  kind text not null,
  message text not null,
  context text,
  resolved_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  constraint feedback_reports_origin_check check (origin in ('STORE', 'COURIER')),
  constraint feedback_reports_kind_check check (kind in ('ERROR', 'IDEA')),
  constraint feedback_reports_message_check check (char_length(message) between 3 and 1000),
  constraint feedback_reports_context_check check (context is null or char_length(context) <= 200),
  constraint feedback_reports_request_unique unique (user_id, client_request_id)
);
create index feedback_reports_recent_idx on private.feedback_reports (created_at desc);
create index feedback_reports_store_idx on private.feedback_reports (restaurant_id);

create table private.admin_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references private.platform_admins(user_id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  signups boolean not null,
  reports boolean not null,
  updated_at timestamptz not null default clock_timestamp()
);
create index admin_push_subscriptions_user_idx on private.admin_push_subscriptions (user_id);

create table private.admin_alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  title text not null,
  body text not null,
  status text not null default 'PENDING',
  attempts integer not null default 0,
  claimed_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  constraint admin_alerts_kind_check check (kind in ('SIGNUP', 'REPORT')),
  constraint admin_alerts_status_check check (status in ('PENDING', 'SENT', 'SKIPPED', 'FAILED'))
);
create index admin_alerts_pending_idx on private.admin_alerts (created_at) where status = 'PENDING';

alter table private.platform_admins enable row level security;
alter table private.store_accounts enable row level security;
alter table private.store_account_log enable row level security;
alter table private.feedback_reports enable row level security;
alter table private.admin_push_subscriptions enable row level security;
alter table private.admin_alerts enable row level security;
revoke all on private.platform_admins, private.store_accounts, private.store_account_log,
  private.feedback_reports, private.admin_push_subscriptions, private.admin_alerts
  from public, anon, authenticated;

-- The admin panel reads every store's last weeks at once.
create index delivery_attempts_reported_idx on public.delivery_attempts (reported_at) where outcome = 'DELIVERED';
create index orders_restaurant_created_idx on public.orders (restaurant_id, created_at desc);

-- Every store has an account. The ones that exist today keep working (or stay off).
insert into private.store_accounts (restaurant_id, status, created_at)
  select id, case when is_active then 'ACTIVE' else 'SUSPENDED' end, created_at from public.restaurants;

create function private.open_store_account()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.store_accounts (restaurant_id, status)
    values (new.id, case when new.is_active then 'ACTIVE' else 'PENDING' end);
  return new;
end; $$;
create trigger restaurants_open_account after insert on public.restaurants
  for each row execute function private.open_store_account();

-- =========================================================
-- 2. The block: an inactive store has no members, for every policy and read
-- =========================================================
create or replace function private.is_restaurant_member(target_restaurant_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.restaurant_members as rm
    join public.restaurants as r on r.id = rm.restaurant_id
    where rm.restaurant_id = target_restaurant_id
      and rm.user_id = auth.uid() and rm.active and r.is_active);
$$;

create or replace function private.is_restaurant_manager(target_restaurant_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.restaurant_members as rm
    join public.restaurants as r on r.id = rm.restaurant_id
    where rm.restaurant_id = target_restaurant_id
      and rm.user_id = auth.uid() and rm.active and r.is_active
      and rm.role in ('OWNER', 'MANAGER'));
$$;

create or replace function private.is_restaurant_owner(target_restaurant_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.restaurant_members as rm
    join public.restaurants as r on r.id = rm.restaurant_id
    where rm.restaurant_id = target_restaurant_id
      and rm.user_id = auth.uid() and rm.active and r.is_active
      and rm.role = 'OWNER');
$$;

-- The courier's and the team's contacts (20261015092344) joined the members by themselves: a store that
-- is not active reads none of them either.
create or replace function private.can_view_courier(target_courier_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select target_courier_id = private.current_courier_id()
    or exists (
      select 1 from public.restaurant_couriers rc
      join public.restaurant_members rm on rm.restaurant_id = rc.restaurant_id
      join public.restaurants r on r.id = rc.restaurant_id
      where rc.courier_id = target_courier_id
        and rm.user_id = auth.uid() and rm.active and r.is_active
        and (rc.status = 'ACTIVE'
          or (rc.status = 'PENDING' and rm.role in ('OWNER','MANAGER')))
    );
$$;

create or replace function private.can_view_profile(target_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select target_user_id = auth.uid()
    or exists (
      select 1 from public.restaurant_members me
      join public.restaurant_members target on target.restaurant_id = me.restaurant_id
      join public.restaurants r on r.id = me.restaurant_id
      where me.user_id = auth.uid() and me.active and r.is_active
        and me.role in ('OWNER','MANAGER')
        and target.user_id = target_user_id and target.active
    )
    or exists (
      select 1 from public.couriers c
      where c.user_id = target_user_id and private.can_view_courier(c.id)
    );
$$;

-- The courier invites had their own check.
create or replace function private.require_courier_invite_manager(p_restaurant_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'RPM_AUTH_REQUIRED' using errcode='28000'; end if;
  -- Lock authorization until command commits; no client-provided actor.
  perform 1 from public.restaurant_members rm
    join public.restaurants r on r.id = rm.restaurant_id
    where rm.restaurant_id=p_restaurant_id and rm.user_id=auth.uid() and rm.active and r.is_active
      and rm.role in ('OWNER','MANAGER') for share of rm;
  if not found then raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
end; $$;

-- start_route (20261112120000) without "the store is active": a route the store built before being
-- suspended still leaves and finishes. A suspended store builds no new one, and no new shift opens there.
create or replace function public.start_route(p_route_id uuid, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_courier uuid := private.require_courier();
  v_route public.routes;
  v_shift public.courier_shifts;
  v_ids uuid[];
begin
  perform private.courier_route_id(v_courier, p_route_id);
  v_route := private.lock_route_execution(p_route_id);

  if v_route.status in ('ON_ROUTE','RETURNING','COMPLETED') then
    return private.route_progress(v_route.id) || jsonb_build_object('started', false);
  end if;
  if v_route.status <> 'PREPARING' then
    raise exception 'RPM_ROUTE_STATE' using errcode='55000';
  end if;
  if p_expected_version is distinct from v_route.composition_version then
    raise exception 'RPM_ROUTE_STALE' using errcode='55000';
  end if;
  if v_route.pickup_released_at is null then
    raise exception 'RPM_PICKUP_NOT_RELEASED' using errcode='55000';
  end if;

  select * into v_shift from public.courier_shifts where id = v_route.courier_shift_id;
  if v_shift.status <> 'AVAILABLE' then
    raise exception 'RPM_SHIFT_NOT_AVAILABLE' using errcode='55000';
  end if;
  perform 1 from public.restaurant_couriers rc
    where rc.id = v_shift.restaurant_courier_id and rc.status = 'ACTIVE'
    for share of rc;
  if not found then
    raise exception 'RPM_COURIER_LINK_REQUIRED' using errcode='55000';
  end if;

  v_ids := private.route_delivery_ids(v_route.id);
  if cardinality(v_ids) = 0 or exists (select 1 from public.deliveries
    where id = any(v_ids) and status <> 'ASSIGNED') then
    raise exception 'RPM_DELIVERY_UNAVAILABLE' using errcode='55000';
  end if;

  update public.deliveries set status='ON_ROUTE', started_at=v_now where id = any(v_ids);
  update public.orders set status='DELIVERING'
    where id in (select order_id from public.deliveries where id = any(v_ids));
  update public.routes set status='ON_ROUTE', started_at=v_now where id = v_route.id;
  update public.courier_shifts set status='ON_ROUTE' where id = v_shift.id;
  perform private.advance_route(v_route.id, v_now);
  return private.route_progress(v_route.id) || jsonb_build_object('started', true);
end; $$;

-- =========================================================
-- 3. The store's side
-- =========================================================
-- As 20261002231941, and the store starts waiting for approval. One waiting (or refused, or
-- suspended) store per login: a repeated click or a script cannot fill the admin's list.
create or replace function public.create_restaurant(
  p_name text,
  p_address text,
  p_phone text,
  p_latitude double precision,
  p_longitude double precision,
  p_address_provider text,
  p_address_provider_id text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_address text := btrim(coalesce(p_address, ''));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_digits text;
  v_restaurant_id uuid;
begin
  if v_user_id is null then
    raise exception 'Usuário não autenticado' using errcode = '28000';
  end if;
  if not exists (select 1 from public.profiles where id = v_user_id) then
    raise exception 'Perfil não encontrado' using errcode = 'P0002';
  end if;
  if v_name = '' or char_length(v_name) > 160
    or v_address = '' or char_length(v_address) > 500 then
    raise exception 'Nome ou endereço inválido' using errcode = '22023';
  end if;
  if p_latitude is null or not (p_latitude between -90 and 90)
    or p_longitude is null or not (p_longitude between -180 and 180)
    or p_address_provider is distinct from 'mapbox'
    or p_address_provider_id is null
    or p_address_provider_id !~ '^[A-Za-z0-9_-]{1,255}$' then
    raise exception 'Localização inválida' using errcode = '22023';
  end if;
  if v_phone is not null then
    if char_length(v_phone) > 30 or v_phone !~ '^\+?[0-9() .-]+$'
      or (v_phone like '+%' and v_phone not like '+55%') then
      raise exception 'Celular inválido' using errcode = '22023';
    end if;
    v_digits := regexp_replace(v_phone, '[^0-9]', '', 'g');
    if v_phone like '+55%' and char_length(v_digits) = 13 then
      v_digits := substring(v_digits from 3);
    end if;
    if v_digits !~ '^[1-9][0-9]9[0-9]{8}$' then
      raise exception 'Celular inválido' using errcode = '22023';
    end if;
    v_phone := '+55' || v_digits;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('store:' || v_user_id::text, 0));
  if exists (select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.user_id = v_user_id and rm.active and not r.is_active) then
    raise exception 'RPM_STORE_WAITING' using errcode = '55000';
  end if;

  insert into public.restaurants
    (name, address, phone, latitude, longitude, address_provider, address_provider_id, is_active)
  values (v_name, v_address, v_phone, p_latitude, p_longitude, p_address_provider, p_address_provider_id, false)
  returning id into v_restaurant_id;

  insert into public.restaurant_members (restaurant_id, user_id, role, active)
  values (v_restaurant_id, v_user_id, 'OWNER', true);
  insert into private.store_account_log (restaurant_id, action, actor_id)
  values (v_restaurant_id, 'SIGNUP', v_user_id);
  insert into private.admin_alerts (kind, title, body)
  values ('SIGNUP', 'Loja nova esperando aprovação', left(v_name, 80) || ', ' || left(v_address, 120));
  return v_restaurant_id;
end;
$$;

-- What the signed-in user may open: the admin panel, and their store with its situation. The store's
-- own row is hidden by RLS until it is approved, so the waiting page reads it here.
create function public.get_my_access()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'RPM_AUTH_REQUIRED' using errcode='28000'; end if;
  return jsonb_build_object(
    'admin', private.is_platform_admin(),
    'store', (select jsonb_build_object('id', r.id, 'name', r.name, 'address', r.address, 'phone', r.phone,
        'status', a.status, 'createdAt', r.created_at)
      from public.restaurant_members rm
      join public.restaurants r on r.id = rm.restaurant_id
      join private.store_accounts a on a.restaurant_id = r.id
      where rm.user_id = auth.uid() and rm.active
      order by r.is_active desc, rm.created_at, rm.id limit 1));
end; $$;

-- "Relatar erro ou sugestão". p_restaurant_id: the store's panel; null: the courier's app (the store
-- of the open shift goes along). The same p_request_id again returns the same report.
create function public.submit_feedback(p_request_id uuid, p_kind text, p_message text,
  p_restaurant_id uuid default null, p_context text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_message text := private.clean_text(p_message);
  v_context text := left(private.clean_text(regexp_replace(p_context, '[[:cntrl:]]', ' ', 'g')), 200);
  v_courier uuid;
  v_store uuid := p_restaurant_id;
  v_id uuid;
  v_from text;
begin
  if auth.uid() is null then raise exception 'RPM_AUTH_REQUIRED' using errcode='28000'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('ERROR', 'IDEA')
    or v_message is null or char_length(v_message) not between 3 and 1000 then
    raise exception 'RPM_FEEDBACK_FIELDS' using errcode='22023'; end if;
  if p_restaurant_id is not null then
    perform private.require_restaurant_member(p_restaurant_id);
    select name into v_from from public.restaurants where id = p_restaurant_id;
  else
    v_courier := private.require_courier();
    select restaurant_id into v_store from public.courier_shifts
      where courier_id = v_courier and status not in ('ENDED', 'REJECTED');
    select name into v_from from public.profiles where id = auth.uid();
  end if;

  -- One at a time per person: the limit below cannot be passed by parallel calls.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('feedback:' || auth.uid()::text, 0));
  select id into v_id from private.feedback_reports
    where user_id = auth.uid() and client_request_id = p_request_id;
  if found then return v_id; end if;
  if (select count(*) from private.feedback_reports
      where user_id = auth.uid() and created_at > clock_timestamp() - interval '1 hour') >= 10 then
    raise exception 'RPM_FEEDBACK_TOO_MANY' using errcode='54000'; end if;

  insert into private.feedback_reports (user_id, client_request_id, origin, restaurant_id, kind, message, context)
    values (auth.uid(), p_request_id, case when p_restaurant_id is null then 'COURIER' else 'STORE' end,
      v_store, p_kind, v_message, v_context)
    returning id into v_id;
  insert into private.admin_alerts (kind, title, body) values ('REPORT',
    case p_kind when 'ERROR' then 'Erro relatado' else 'Sugestão recebida' end,
    left(coalesce(v_from, case when p_restaurant_id is null then 'Motoboy' else 'Loja' end), 60)
      || case when p_restaurant_id is null then ' (motoboy)' else '' end || ': ' || left(v_message, 120));
  return v_id;
end; $$;

-- =========================================================
-- 4. The admin's side
-- =========================================================
create function private.is_platform_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from private.platform_admins where user_id = auth.uid());
$$;

create function private.require_platform_admin()
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'RPM_AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.is_platform_admin() then raise exception 'RPM_ADMIN_REQUIRED' using errcode='42501'; end if;
end; $$;

-- Every store with its use, money and contact. No customer of a store appears here: only counts.
-- Days are São Paulo days; a delivery counts when it was marked delivered, as in "Relatórios".
create function private.admin_stores()
returns jsonb language sql stable security definer set search_path='' as $$
  with clock as (
    select (clock_timestamp() at time zone 'America/Sao_Paulo')::date as today
  ), counts as (
    select a.restaurant_id, (a.reported_at at time zone 'America/Sao_Paulo')::date as day, count(*)::integer as n
      from public.delivery_attempts a, clock
      where a.outcome = 'DELIVERED'
        and a.reported_at >= ((clock.today - 59)::timestamp at time zone 'America/Sao_Paulo')
      group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'name', r.name, 'address', r.address, 'phone', r.phone,
      'status', a.status, 'createdAt', r.created_at,
      'ownerName', owner.name, 'ownerEmail', owner.email, 'emailConfirmed', owner.confirmed,
      'trialEndsOn', a.trial_ends_on, 'feeCents', a.monthly_fee_cents, 'dueOn', a.due_on,
      'note', a.note, 'reviewedAt', a.reviewed_at,
      'last30', coalesce((select sum(c.n) from counts c where c.restaurant_id = r.id and c.day > clock.today - 30), 0),
      'previous30', coalesce((select sum(c.n) from counts c where c.restaurant_id = r.id and c.day <= clock.today - 30), 0),
      'days', (select jsonb_agg(coalesce(c.n, 0) order by back.d desc)
        from generate_series(0, 13) as back(d)
        left join counts c on c.restaurant_id = r.id and c.day = clock.today - back.d),
      'lastUseAt', (select greatest(
        (select o.created_at from public.orders o where o.restaurant_id = r.id order by o.created_at desc limit 1),
        (select max(rt.created_at) from public.routes rt where rt.restaurant_id = r.id))),
      'couriers', (select count(*) from public.restaurant_couriers rc where rc.restaurant_id = r.id and rc.status = 'ACTIVE'),
      'openRoutes', (select count(*) from public.routes rt where rt.restaurant_id = r.id
        and rt.status in ('PREPARING', 'ON_ROUTE', 'RETURNING')),
      'sources', (select coalesce(jsonb_agg(distinct o.source), '[]'::jsonb) from public.orders o
        where o.restaurant_id = r.id and o.created_at > clock_timestamp() - interval '30 days'),
      'integrations', (select coalesce(jsonb_agg(jsonb_build_object('provider', si.provider,
          'errorAt', case when si.last_error_at > coalesce(si.last_event_at, '-infinity') then si.last_error_at end)
          order by si.provider), '[]'::jsonb)
        from public.store_integrations si where si.restaurant_id = r.id and si.status = 'ACTIVE'),
      'samePhone', (select other.name from public.restaurants other
        where a.status = 'PENDING' and other.phone = r.phone and other.id <> r.id order by other.created_at limit 1),
      'log', (select coalesce(jsonb_agg(jsonb_build_object('action', l.action, 'detail', l.detail, 'at', l.created_at)
          order by l.created_at desc, l.id desc), '[]'::jsonb)
        from (select * from private.store_account_log x where x.restaurant_id = r.id
          order by x.created_at desc, x.id desc limit 20) l))
    order by r.created_at desc, r.id), '[]'::jsonb)
  from public.restaurants r
  join private.store_accounts a on a.restaurant_id = r.id
  cross join clock
  left join lateral (
    select p.name, u.email, u.email_confirmed_at is not null as confirmed
      from public.restaurant_members rm
      join public.profiles p on p.id = rm.user_id
      join auth.users u on u.id = rm.user_id
      where rm.restaurant_id = r.id and rm.role = 'OWNER' and rm.active
      order by rm.created_at, rm.id limit 1) owner on true;
$$;

-- What is open, and the last resolved ones.
create function private.admin_feedback()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'origin', f.origin, 'kind', f.kind, 'message', f.message, 'context', f.context,
      'createdAt', f.created_at, 'resolvedAt', f.resolved_at,
      'senderName', p.name, 'restaurantId', f.restaurant_id, 'restaurantName', r.name,
      'phone', case when f.origin = 'STORE' then coalesce(r.phone, p.phone) else p.phone end)
    order by f.created_at desc, f.id), '[]'::jsonb)
  from (select * from (
      (select * from private.feedback_reports where resolved_at is null order by created_at desc limit 200)
      union all
      (select * from private.feedback_reports where resolved_at is not null order by created_at desc limit 50)) x) f
  left join public.profiles p on p.id = f.user_id
  left join public.restaurants r on r.id = f.restaurant_id;
$$;

create function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.require_platform_admin();
  return jsonb_build_object('now', clock_timestamp(),
    'today', (clock_timestamp() at time zone 'America/Sao_Paulo')::date,
    'stores', private.admin_stores(), 'feedback', private.admin_feedback());
end; $$;

-- APPROVE (PENDING, REFUSED), REFUSE (PENDING), SUSPEND (ACTIVE), REACTIVATE (SUSPENDED).
-- The account and restaurants.is_active change in the same transaction.
create function public.admin_review_store(p_restaurant_id uuid, p_action text,
  p_trial_days integer default null, p_reason text default null)
returns text language plpgsql security definer set search_path='' as $$
declare
  v_from text;
  v_to text;
  v_logged text;
  v_reason text := left(private.clean_text(p_reason), 500);
begin
  perform private.require_platform_admin();
  select status into v_from from private.store_accounts where restaurant_id = p_restaurant_id for update;
  if not found then raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002'; end if;
  if p_trial_days is not null and (p_action is distinct from 'APPROVE' or p_trial_days not between 1 and 365) then
    raise exception 'RPM_ADMIN_FIELDS' using errcode='22023'; end if;
  case
    when p_action = 'APPROVE' and v_from in ('PENDING', 'REFUSED') then v_to := 'ACTIVE'; v_logged := 'APPROVED';
    when p_action = 'REFUSE' and v_from = 'PENDING' then v_to := 'REFUSED'; v_logged := 'REFUSED';
    when p_action = 'SUSPEND' and v_from = 'ACTIVE' then v_to := 'SUSPENDED'; v_logged := 'SUSPENDED';
    when p_action = 'REACTIVATE' and v_from = 'SUSPENDED' then v_to := 'ACTIVE'; v_logged := 'REACTIVATED';
    else raise exception 'RPM_STORE_STATE' using errcode='55000';
  end case;
  update private.store_accounts set status = v_to, reviewed_at = clock_timestamp(), updated_at = clock_timestamp(),
      trial_ends_on = case when p_action = 'APPROVE' and p_trial_days is not null
        then (clock_timestamp() at time zone 'America/Sao_Paulo')::date + p_trial_days else trial_ends_on end
    where restaurant_id = p_restaurant_id;
  update public.restaurants set is_active = (v_to = 'ACTIVE'), updated_at = clock_timestamp() where id = p_restaurant_id;
  insert into private.store_account_log (restaurant_id, action, detail, actor_id)
    values (p_restaurant_id, v_logged,
      coalesce(v_reason, case when p_trial_days is not null then p_trial_days || ' dias de teste' end), auth.uid());
  return v_to;
end; $$;

-- One of: free trial until a day; a monthly fee with its next due day; neither (nothing charged).
create function public.admin_set_store_billing(p_restaurant_id uuid, p_trial_ends_on date default null,
  p_fee_cents integer default null, p_due_on date default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_platform_admin();
  if (p_fee_cents is null) <> (p_due_on is null) or (p_trial_ends_on is not null and p_fee_cents is not null)
    or p_fee_cents not between 1 and 10000000
    or p_due_on not between date '2026-01-01' and date '2100-01-01'
    or p_trial_ends_on not between date '2026-01-01' and date '2100-01-01' then
    raise exception 'RPM_ADMIN_FIELDS' using errcode='22023'; end if;
  update private.store_accounts set trial_ends_on = p_trial_ends_on, monthly_fee_cents = p_fee_cents,
      due_on = p_due_on, updated_at = clock_timestamp()
    where restaurant_id = p_restaurant_id;
  if not found then raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002'; end if;
  insert into private.store_account_log (restaurant_id, action, detail, actor_id)
    values (p_restaurant_id, 'BILLING', case
      when p_fee_cents is not null then 'R$ ' || replace(to_char(p_fee_cents / 100.0, 'FM999990.00'), '.', ',')
        || ', vence em ' || to_char(p_due_on, 'DD/MM')
      when p_trial_ends_on is not null then 'Teste grátis até ' || to_char(p_trial_ends_on, 'DD/MM')
      else 'Sem cobrança' end, auth.uid());
end; $$;

-- The month due on p_due_on was paid: the next one is a month later. p_due_on is what the admin saw,
-- so a double click (or two open tabs) never skips a month.
create function public.admin_mark_store_paid(p_restaurant_id uuid, p_due_on date)
returns date language plpgsql security definer set search_path='' as $$
declare v_next date;
begin
  perform private.require_platform_admin();
  update private.store_accounts set due_on = (due_on + interval '1 month')::date, updated_at = clock_timestamp()
    where restaurant_id = p_restaurant_id and due_on = p_due_on
    returning due_on into v_next;
  if v_next is null then raise exception 'RPM_STORE_STATE' using errcode='55000'; end if;
  insert into private.store_account_log (restaurant_id, action, detail, actor_id)
    values (p_restaurant_id, 'PAID', 'Vencimento ' || to_char(p_due_on, 'DD/MM'), auth.uid());
  return v_next;
end; $$;

create function public.admin_save_store_note(p_restaurant_id uuid, p_note text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_platform_admin();
  if char_length(coalesce(p_note, '')) > 2000 then raise exception 'RPM_ADMIN_FIELDS' using errcode='22023'; end if;
  update private.store_accounts set note = coalesce(p_note, ''), updated_at = clock_timestamp()
    where restaurant_id = p_restaurant_id;
  if not found then raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002'; end if;
end; $$;

create function public.admin_resolve_feedback(p_feedback_id uuid, p_resolved boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_platform_admin();
  if p_resolved is null then raise exception 'RPM_ADMIN_FIELDS' using errcode='22023'; end if;
  update private.feedback_reports
    set resolved_at = case when p_resolved then coalesce(resolved_at, clock_timestamp()) end
    where id = p_feedback_id;
  if not found then raise exception 'RPM_FEEDBACK_NOT_FOUND' using errcode='P0002'; end if;
end; $$;

-- This browser's notifications: which of the two it wants. Neither: it is forgotten.
create function public.admin_save_push(p_endpoint text, p_p256dh text, p_auth text, p_signups boolean, p_reports boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_platform_admin();
  if p_signups is null or p_reports is null or not coalesce(private.valid_push_endpoint(p_endpoint), false)
    or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{86,88}=*$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{21,24}=*$' then
    raise exception 'RPM_PUSH_FIELDS' using errcode='22023'; end if;
  if not p_signups and not p_reports then
    delete from private.admin_push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
    return;
  end if;
  insert into private.admin_push_subscriptions as s (user_id, endpoint, p256dh, auth, signups, reports)
    values (auth.uid(), p_endpoint, p_p256dh, p_auth, p_signups, p_reports)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
      signups = excluded.signups, reports = excluded.reports, updated_at = clock_timestamp();
end; $$;

create function public.admin_get_push(p_endpoint text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.require_platform_admin();
  return coalesce((select jsonb_build_object('signups', signups, 'reports', reports)
    from private.admin_push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()),
    '{"signups": false, "reports": false}'::jsonb);
end; $$;

-- =========================================================
-- 5. The notifications' outbox (service_role: the Edge Function admin-alerts)
-- =========================================================
-- Each alert goes to the browsers that asked for its kind. A claim holds for 2 minutes. An alert is
-- given up after 5 tries or 24 hours; with no browser asking for it, it is skipped (the panel shows it).
create function public.claim_admin_alerts()
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_now timestamptz := clock_timestamp(); v_claimed jsonb;
begin
  update private.admin_alerts a set status = case
        when a.attempts >= 5 or a.created_at < v_now - interval '24 hours' then 'FAILED' else 'SKIPPED' end
    where a.status = 'PENDING' and (a.claimed_until is null or a.claimed_until < v_now)
      and (a.attempts >= 5 or a.created_at < v_now - interval '24 hours'
        or not exists (select 1 from private.admin_push_subscriptions s
          where case a.kind when 'SIGNUP' then s.signups else s.reports end));
  with due as (
    select id from private.admin_alerts
      where status = 'PENDING' and (claimed_until is null or claimed_until < v_now)
      order by created_at limit 20 for update skip locked
  ), claimed as (
    update private.admin_alerts a set attempts = a.attempts + 1, claimed_until = v_now + interval '2 minutes'
      from due where a.id = due.id returning a.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'title', c.title, 'body', c.body,
      'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
        from private.admin_push_subscriptions s
        where case c.kind when 'SIGNUP' then s.signups else s.reports end)) order by c.created_at), '[]'::jsonb)
    into v_claimed from claimed c;
  return v_claimed;
end; $$;

create function public.complete_admin_alert(p_alert_id uuid, p_outcome text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_outcome is null or p_outcome not in ('SENT', 'RETRY', 'FAILED') then
    raise exception 'RPM_ADMIN_FIELDS' using errcode='22023'; end if;
  update private.admin_alerts set claimed_until = null,
      status = case p_outcome when 'RETRY' then 'PENDING' else p_outcome end
    where id = p_alert_id and status = 'PENDING';
end; $$;

create function public.drop_admin_push(p_subscription_id uuid)
returns void language sql security definer set search_path='' as $$
  delete from private.admin_push_subscriptions where id = p_subscription_id;
$$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function private.open_store_account(), private.is_platform_admin(), private.require_platform_admin(),
  private.admin_stores(), private.admin_feedback() from public, anon, authenticated;
revoke all on function public.get_my_access(), public.submit_feedback(uuid, text, text, uuid, text),
  public.admin_overview(), public.admin_review_store(uuid, text, integer, text),
  public.admin_set_store_billing(uuid, date, integer, date), public.admin_mark_store_paid(uuid, date),
  public.admin_save_store_note(uuid, text), public.admin_resolve_feedback(uuid, boolean),
  public.admin_save_push(text, text, text, boolean, boolean), public.admin_get_push(text)
  from public, anon;
grant execute on function public.get_my_access(), public.submit_feedback(uuid, text, text, uuid, text),
  public.admin_overview(), public.admin_review_store(uuid, text, integer, text),
  public.admin_set_store_billing(uuid, date, integer, date), public.admin_mark_store_paid(uuid, date),
  public.admin_save_store_note(uuid, text), public.admin_resolve_feedback(uuid, boolean),
  public.admin_save_push(text, text, text, boolean, boolean), public.admin_get_push(text)
  to authenticated;
revoke all on function public.claim_admin_alerts(), public.complete_admin_alert(uuid, text),
  public.drop_admin_push(uuid) from public, anon, authenticated;
grant execute on function public.claim_admin_alerts(), public.complete_admin_alert(uuid, text),
  public.drop_admin_push(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
