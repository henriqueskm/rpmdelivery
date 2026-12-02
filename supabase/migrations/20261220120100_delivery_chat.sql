-- Chat motoboy ↔ cliente (2/2), por entrega.
-- Forward-only; hosted application requires separate approval.
--
-- One conversation per delivery, between its courier and the customer on the tracking page:
--   * it is open while the order is on the street (on the route, next, or a failed attempt the
--     courier may still sort out), and only for the store's own orders: an iFood order never has it;
--   * the customer writes from the tracking page. The tracking token is the only credential, as for
--     get_tracking; a send repeated after a lost answer carries the same client id and is saved once;
--   * the courier writes from the app (quick replies while riding: the app decides that);
--   * the store reads every conversation, and never writes in it;
--   * "seen" is per message, as in the store ↔ courier chat;
--   * a courier message rings the customer's browser when they turned notifications on: the same
--     outbox as the other pushes, re-armed for every new message; the courier app dispatches it;
--   * a customer message reaches the courier and the store at once by the live signal;
--   * "Fechar o dia" deletes the conversations of the deliveries that ended.
-- The table has no policies: nobody reads or writes it directly, only through these functions.
begin;

create table public.delivery_messages (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  delivery_id uuid not null references public.deliveries(id) on delete cascade,
  sender text not null,
  body text not null,
  client_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  constraint delivery_messages_sender_check check (sender in ('COURIER', 'CUSTOMER')),
  constraint delivery_messages_body_check check (char_length(body) between 1 and 500),
  constraint delivery_messages_client_unique unique (delivery_id, client_id)
);
create index delivery_messages_delivery_idx on public.delivery_messages (delivery_id, created_at);
create index delivery_messages_store_idx on public.delivery_messages (restaurant_id, created_at);
alter table public.delivery_messages enable row level security;
revoke all on table public.delivery_messages from public, anon, authenticated;

-- The store's own orders only: iFood talks to its customers itself.
create function private.delivery_chat_allowed(p_delivery uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select o.source <> 'IFOOD' from public.deliveries d join public.orders o on o.id = d.order_id
    where d.id = p_delivery), false);
$$;

create function private.delivery_chat_open(p_status public.delivery_status)
returns boolean language sql immutable set search_path='' as $$
  select p_status in ('ON_ROUTE', 'NEXT', 'ATTEMPT_FAILED');
$$;

-- The latest route that carried the delivery (a returned order may go out again).
create function private.delivery_chat_route(p_delivery uuid)
returns public.routes language sql stable security definer set search_path='' as $$
  select r.* from public.route_deliveries rd join public.routes r on r.id = rd.route_id
    where rd.delivery_id = p_delivery and r.status <> 'CANCELLED'
    order by r.created_at desc, r.id limit 1;
$$;

-- The delivery behind a tracking link, with the same expiry as get_tracking: expired and unknown
-- links look the same.
create function private.tracking_delivery(p_token uuid)
returns public.deliveries language plpgsql stable security definer set search_path='' as $$
declare
  v_delivery public.deliveries;
  v_final_at timestamptz;
begin
  select * into v_delivery from public.deliveries where tracking_token = p_token;
  if not found then
    raise exception 'RPM_TRACKING_NOT_FOUND' using errcode='P0002';
  end if;
  v_final_at := case v_delivery.status
    when 'DELIVERED' then v_delivery.delivered_at
    when 'CANCELLED' then v_delivery.cancelled_at
    else v_delivery.created_at + interval '6 days' end;
  if coalesce(v_final_at, v_delivery.updated_at) < clock_timestamp() - interval '24 hours' then
    raise exception 'RPM_TRACKING_NOT_FOUND' using errcode='P0002';
  end if;
  return v_delivery;
end; $$;

-- Which side a signed-in caller is on: the courier of the delivery's route, or an active member of
-- its active store (who only reads). Anyone else, or a delivery that does not exist, is refused alike.
create function private.delivery_chat_side(p_delivery uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  v_restaurant uuid;
  v_route public.routes;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode='28000';
  end if;
  select restaurant_id into v_restaurant from public.deliveries where id = p_delivery;
  v_route := private.delivery_chat_route(p_delivery);
  if v_route.id is not null and exists (select 1 from public.couriers c
      where c.id = v_route.courier_id and c.user_id = auth.uid()) then
    return 'COURIER';
  end if;
  if v_restaurant is not null and exists (select 1 from public.restaurant_members rm
      join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = v_restaurant and rm.user_id = auth.uid() and rm.active and r.is_active) then
    return 'STORE';
  end if;
  raise exception 'RPM_CHAT_FORBIDDEN' using errcode='42501';
end; $$;

create function private.delivery_message_json(m public.delivery_messages)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('id', m.id, 'clientId', m.client_id, 'from', m.sender, 'body', m.body,
    'sentAt', m.created_at, 'readAt', m.read_at);
$$;

-- The courier's first name: what the customer sees.
create function private.delivery_courier_name(p_delivery uuid)
returns text language sql stable security definer set search_path='' as $$
  select coalesce(nullif(split_part(btrim(p.name), ' ', 1), ''), 'Entregador')
    from (select 1) one
    left join public.routes r on r.id = (private.delivery_chat_route(p_delivery)).id
    left join public.couriers c on c.id = r.courier_id
    left join public.profiles p on p.id = c.user_id;
$$;

-- The conversation as one side sees it. The last 200 messages, oldest first. The customer gets no
-- name of their own back; the store has nothing to read as "unread" (it does not take part).
create function private.delivery_chat_view(p_delivery uuid, p_side text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'deliveryId', d.id,
    'side', p_side,
    'courierName', private.delivery_courier_name(d.id),
    'customerName', case when p_side <> 'CUSTOMER' then o.customer_name end,
    'storeName', r.name,
    'open', private.delivery_chat_open(d.status) and private.delivery_chat_allowed(d.id),
    'unread', case p_side when 'STORE' then 0 else (select count(*) from public.delivery_messages m
      where m.delivery_id = d.id and m.sender <> p_side and m.read_at is null) end,
    'messages', coalesce((select jsonb_agg(private.delivery_message_json(x) order by x.created_at, x.id)
      from (select * from public.delivery_messages m where m.delivery_id = d.id
              order by m.created_at desc, m.id desc limit 200) x), '[]'::jsonb))
  from public.deliveries d
  join public.orders o on o.id = d.order_id
  join public.restaurants r on r.id = d.restaurant_id
  where d.id = p_delivery;
$$;

-- A courier message rings the customer's browser, when they asked for notifications. One outbox row
-- per delivery and kind: an already sent (or failed) one is armed again for the new message. One
-- still waiting will carry the newest message anyway (the claim reads it), so it is left alone.
create function private.queue_courier_message_push(p_delivery uuid, p_restaurant uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not exists (select 1 from public.push_subscriptions where delivery_id = p_delivery and active) then
    return;
  end if;
  update public.delivery_notifications set status = 'PENDING', attempts = 0, claimed_at = null,
      created_at = clock_timestamp(), sent_at = null, error_message = null, provider_message_id = null
    where delivery_id = p_delivery and channel = 'PUSH' and type = 'COURIER_MESSAGE' and status <> 'PENDING';
  insert into public.delivery_notifications (restaurant_id, delivery_id, channel, type, provider, status)
    values (p_restaurant, p_delivery, 'PUSH', 'COURIER_MESSAGE', 'web_push', 'PENDING')
  on conflict (delivery_id, channel, type) do nothing;
end; $$;

-- Saves a message from one side. Repeating the same client id answers the message already saved.
create function private.delivery_chat_send(p_delivery uuid, p_side text, p_body text, p_client_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_delivery public.deliveries;
  v_message public.delivery_messages;
begin
  if p_client_id is null or char_length(v_body) not between 1 and 500 then
    raise exception 'RPM_CHAT_MESSAGE_INVALID' using errcode='22023';
  end if;
  select * into v_message from public.delivery_messages where delivery_id = p_delivery and client_id = p_client_id;
  if found then
    return private.delivery_message_json(v_message);
  end if;
  -- The delivery stays as it is until the message is saved: finishing it waits, then sees the message.
  select * into v_delivery from public.deliveries where id = p_delivery for share;
  if not private.delivery_chat_open(v_delivery.status) or not private.delivery_chat_allowed(p_delivery) then
    raise exception 'RPM_CHAT_CLOSED' using errcode='55000';
  end if;
  -- A stuck button or a loop, not a person: 20 a minute from the courier, 10 from the customer, and
  -- the customer at most 100 in all (the page has no login).
  if (select count(*) from public.delivery_messages m where m.delivery_id = p_delivery and m.sender = p_side
      and m.created_at > clock_timestamp() - interval '1 minute') >= (case p_side when 'COURIER' then 20 else 10 end) then
    raise exception 'RPM_CHAT_TOO_FAST' using errcode='54000';
  end if;
  if p_side = 'CUSTOMER' and (select count(*) from public.delivery_messages m
      where m.delivery_id = p_delivery and m.sender = 'CUSTOMER') >= 100 then
    raise exception 'RPM_CHAT_LIMIT' using errcode='54000';
  end if;
  insert into public.delivery_messages (restaurant_id, delivery_id, sender, body, client_id)
    values (v_delivery.restaurant_id, p_delivery, p_side, v_body, p_client_id)
    on conflict (delivery_id, client_id) do nothing
    returning * into v_message;
  if v_message.id is null then
    select * into v_message from public.delivery_messages where delivery_id = p_delivery and client_id = p_client_id;
  elsif p_side = 'COURIER' then
    perform private.queue_courier_message_push(p_delivery, v_delivery.restaurant_id);
  end if;
  return private.delivery_message_json(v_message);
end; $$;

-- =========================================================
-- THE COURIER AND THE STORE (signed in)
-- =========================================================

-- The courier writes; the store only reads.
create function public.send_delivery_message(p_delivery_id uuid, p_body text, p_client_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if private.delivery_chat_side(p_delivery_id) <> 'COURIER' then
    raise exception 'RPM_CHAT_FORBIDDEN' using errcode='42501';
  end if;
  return private.delivery_chat_send(p_delivery_id, 'COURIER', p_body, p_client_id);
end; $$;

-- The courier opened the conversation: the customer's messages are seen. The store reading it marks
-- nothing. Returns how many.
create function public.mark_delivery_chat_read(p_delivery_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare v_count integer := 0;
begin
  if private.delivery_chat_side(p_delivery_id) = 'COURIER' then
    update public.delivery_messages set read_at = clock_timestamp()
      where delivery_id = p_delivery_id and sender = 'CUSTOMER' and read_at is null;
    get diagnostics v_count = row_count;
  end if;
  return v_count;
end; $$;

create function public.get_delivery_chat(p_delivery_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  return private.delivery_chat_view(p_delivery_id, private.delivery_chat_side(p_delivery_id));
end; $$;

-- =========================================================
-- THE CUSTOMER (tracking page, no login)
-- =========================================================

-- null for an order that has no chat (iFood).
create function public.get_tracking_chat(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_delivery public.deliveries := private.tracking_delivery(p_token);
begin
  if not private.delivery_chat_allowed(v_delivery.id) then
    return null;
  end if;
  return private.delivery_chat_view(v_delivery.id, 'CUSTOMER');
end; $$;

create function public.send_tracking_message(p_token uuid, p_body text, p_client_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_delivery public.deliveries := private.tracking_delivery(p_token);
begin
  return private.delivery_chat_send(v_delivery.id, 'CUSTOMER', p_body, p_client_id);
end; $$;

create function public.mark_tracking_chat_read(p_token uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  v_delivery public.deliveries := private.tracking_delivery(p_token);
  v_count integer;
begin
  update public.delivery_messages set read_at = clock_timestamp()
    where delivery_id = v_delivery.id and sender = 'COURIER' and read_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- The tracking page learns from its usual read whether the chat is there and what is new, so it
-- reads the whole conversation only while it is open: null without a chat (iFood, or before the
-- order leaves the store with nothing said yet); otherwise open, the courier messages not seen yet
-- and the courier's first name.
alter function public.get_tracking(uuid) set schema private;
alter function private.get_tracking(uuid) rename to tracking_area;

create function public.get_tracking(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_tracking jsonb := private.tracking_area(p_token);
  v_delivery public.deliveries := private.tracking_delivery(p_token);
  v_open boolean := private.delivery_chat_open(v_delivery.status);
begin
  if not private.delivery_chat_allowed(v_delivery.id)
    or (not v_open and not exists (select 1 from public.delivery_messages where delivery_id = v_delivery.id)) then
    return v_tracking || jsonb_build_object('chat', null);
  end if;
  return v_tracking || jsonb_build_object('chat', jsonb_build_object(
    'open', v_open,
    'unread', (select count(*) from public.delivery_messages m
      where m.delivery_id = v_delivery.id and m.sender = 'COURIER' and m.read_at is null),
    'courierName', private.delivery_courier_name(v_delivery.id)));
end; $$;

-- =========================================================
-- HOME, BOARD, PUSH
-- =========================================================

-- The courier's home lists the customer conversations of their routes on the street: every stop
-- that has one (the store's own orders on the street, or any with messages), what the courier has
-- not seen yet and the newest of it, so the app shows the button on the stop, the badge, and rings.
alter function public.get_courier_home() set schema private;
alter function private.get_courier_home() rename to courier_home_shift_chat;

create function public.get_courier_home()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_home jsonb := private.courier_home_shift_chat();
begin
  -- The core checked the courier.
  return v_home || jsonb_build_object('customerChats', (
    select coalesce(jsonb_agg(jsonb_build_object('deliveryId', x.delivery_id,
        'open', private.delivery_chat_open(x.status), 'unread', x.unread, 'lastId', x.last_id, 'lastBody', x.last_body)
        order by x.delivery_id), '[]'::jsonb)
    from (
      select d.id as delivery_id, d.status,
        count(m.id) filter (where m.sender = 'CUSTOMER' and m.read_at is null)::integer as unread,
        (array_agg(m.id order by m.created_at desc, m.id desc) filter (where m.sender = 'CUSTOMER' and m.read_at is null))[1] as last_id,
        left((array_agg(m.body order by m.created_at desc, m.id desc) filter (where m.sender = 'CUSTOMER' and m.read_at is null))[1], 200) as last_body
      from public.route_deliveries rd
      join public.routes r on r.id = rd.route_id and r.status in ('ON_ROUTE', 'RETURNING')
      join public.couriers c on c.id = r.courier_id and c.user_id = auth.uid()
      join public.deliveries d on d.id = rd.delivery_id
      left join public.delivery_messages m on m.delivery_id = d.id
      where private.delivery_chat_allowed(d.id)
      group by d.id, d.status
      having private.delivery_chat_open(d.status) or count(m.id) > 0
    ) x));
end; $$;

-- The board adds the customer conversations of the day, newest first, for the store to read.
alter function public.get_operations_board(uuid) set schema private;
alter function private.get_operations_board(uuid) rename to operations_board_shift_chat;

create function public.get_operations_board(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_board jsonb := private.operations_board_shift_chat(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object('customerChats', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'deliveryId', x.delivery_id, 'customerName', o.customer_name,
        'courierName', private.delivery_courier_name(x.delivery_id),
        'open', private.delivery_chat_open(d.status), 'count', x.total,
        'lastAt', x.last_at, 'lastFrom', x.last_from, 'lastBody', left(x.last_body, 120))
        order by x.last_at desc, x.delivery_id), '[]'::jsonb)
    from (
      select m.delivery_id, count(*)::integer as total, max(m.created_at) as last_at,
        (array_agg(m.sender order by m.created_at desc, m.id desc))[1] as last_from,
        (array_agg(m.body order by m.created_at desc, m.id desc))[1] as last_body
      from public.delivery_messages m
      where m.restaurant_id = p_restaurant_id
      group by m.delivery_id
    ) x
    join public.deliveries d on d.id = x.delivery_id
    join public.orders o on o.id = d.order_id));
end; $$;

-- A new status push no longer cancels a courier message still waiting to go: both matter.
create or replace function private.queue_push(p_delivery uuid, p_restaurant uuid, p_type text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not exists (select 1 from public.push_subscriptions where delivery_id = p_delivery and active) then
    return;
  end if;
  update public.delivery_notifications set status = 'FAILED', error_message = 'SUPERSEDED'
    where delivery_id = p_delivery and channel = 'PUSH' and status = 'PENDING' and claimed_at is null
      and type::text not in (p_type, 'COURIER_MESSAGE');
  insert into public.delivery_notifications (restaurant_id, delivery_id, channel, type, provider, status)
    values (p_restaurant, p_delivery, 'PUSH', p_type::public.notification_type, 'web_push', 'PENDING')
  on conflict (delivery_id, channel, type) do nothing;
end; $$;

-- Same claim as before; a courier message carries its newest text, for the notification.
create or replace function public.claim_route_push(p_user_id uuid, p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_route public.routes;
  v_claimed jsonb;
begin
  select * into v_route from public.routes where id = p_route_id;
  if not found or p_user_id is null or not (
    exists (select 1 from public.couriers where id = v_route.courier_id and user_id = p_user_id)
    or exists (select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = v_route.restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active)) then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;

  update public.delivery_notifications n
    set status = 'FAILED', error_message = case
      when n.attempts >= 3 then 'MAX_ATTEMPTS'
      when n.created_at < v_now - interval '15 minutes' then 'EXPIRED'
      else 'NO_SUBSCRIPTION' end
    from public.route_deliveries rd
    where rd.route_id = p_route_id and rd.delivery_id = n.delivery_id
      and n.channel = 'PUSH' and n.status = 'PENDING'
      and (n.claimed_at is null or n.claimed_at < v_now - interval '2 minutes')
      and (n.attempts >= 3 or n.created_at < v_now - interval '15 minutes'
        or not exists (select 1 from public.push_subscriptions s where s.delivery_id = n.delivery_id and s.active));

  with candidates as (
    select n.id from public.delivery_notifications n
      join public.route_deliveries rd on rd.delivery_id = n.delivery_id and rd.route_id = p_route_id
      where n.channel = 'PUSH' and n.status = 'PENDING'
        and (n.claimed_at is null or n.claimed_at < v_now - interval '2 minutes')
      order by n.created_at, n.id
      limit 30
      for update of n skip locked
  ), claimed as (
    update public.delivery_notifications n set claimed_at = v_now, attempts = n.attempts + 1
      from candidates c where n.id = c.id
      returning n.id, n.delivery_id, n.type
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'notificationId', c.id,
      'type', c.type,
      'trackingToken', d.tracking_token,
      'restaurantName', r.name,
      'message', case when c.type = 'COURIER_MESSAGE' then (select left(m.body, 140) from public.delivery_messages m
        where m.delivery_id = c.delivery_id and m.sender = 'COURIER' order by m.created_at desc, m.id desc limit 1) end,
      'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth) order by s.created_at), '[]'::jsonb)
        from public.push_subscriptions s where s.delivery_id = c.delivery_id and s.active)
    ) order by c.id), '[]'::jsonb)
    into v_claimed
    from claimed c
    join public.deliveries d on d.id = c.delivery_id
    join public.restaurants r on r.id = d.restaurant_id;
  return v_claimed;
end; $$;

-- Live signals: a message sent or seen reaches the store and the courier at once. The customer's
-- page has no live channel (it is not signed in): it reads every 5 s while the chat is open.
create function private.live_on_delivery_message()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_row public.delivery_messages;
  v_user uuid;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  perform private.live_signal('store:' || v_row.restaurant_id);
  select c.user_id into v_user from public.couriers c
    where c.id = (private.delivery_chat_route(v_row.delivery_id)).courier_id;
  if v_user is not null then perform private.live_signal('courier:' || v_user); end if;
  return null;
end; $$;
create trigger live_signal after insert or update on public.delivery_messages
  for each row execute function private.live_on_delivery_message();

-- "Fechar o dia" deletes the conversations of the deliveries that ended (delivered, cancelled or
-- back at the store). One still on the street keeps it until the next close.
create function private.delete_closed_delivery_chats()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.delivery_messages m using public.deliveries d
    where d.id = m.delivery_id and m.restaurant_id = new.restaurant_id
      and d.status in ('DELIVERED', 'CANCELLED', 'RETURN_TO_STORE');
  return null;
end; $$;
create trigger delete_closed_delivery_chats after insert on private.store_day_closes
  for each row execute function private.delete_closed_delivery_chats();

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function private.delivery_chat_allowed(uuid), private.delivery_chat_open(public.delivery_status),
  private.delivery_chat_route(uuid), private.tracking_delivery(uuid), private.delivery_chat_side(uuid),
  private.delivery_message_json(public.delivery_messages), private.delivery_courier_name(uuid),
  private.delivery_chat_view(uuid, text), private.queue_courier_message_push(uuid, uuid),
  private.delivery_chat_send(uuid, text, text, uuid), private.tracking_area(uuid),
  private.courier_home_shift_chat(), private.operations_board_shift_chat(uuid),
  private.queue_push(uuid, uuid, text), private.live_on_delivery_message(), private.delete_closed_delivery_chats()
  from public, anon, authenticated;
revoke all on function public.send_delivery_message(uuid, text, uuid), public.mark_delivery_chat_read(uuid),
  public.get_delivery_chat(uuid), public.get_courier_home(), public.get_operations_board(uuid)
  from public, anon;
grant execute on function public.send_delivery_message(uuid, text, uuid), public.mark_delivery_chat_read(uuid),
  public.get_delivery_chat(uuid), public.get_courier_home(), public.get_operations_board(uuid)
  to authenticated;
revoke all on function public.get_tracking_chat(uuid), public.send_tracking_message(uuid, text, uuid),
  public.mark_tracking_chat_read(uuid), public.get_tracking(uuid) from public;
grant execute on function public.get_tracking_chat(uuid), public.send_tracking_message(uuid, text, uuid),
  public.mark_tracking_chat_read(uuid), public.get_tracking(uuid) to anon, authenticated;
revoke all on function public.claim_route_push(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_route_push(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
