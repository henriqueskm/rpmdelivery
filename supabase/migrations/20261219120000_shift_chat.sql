-- Chat loja ↔ motoboy, por turno.
-- Forward-only; hosted application requires separate approval.
--
-- One conversation per courier shift, text only, between the store (any active member) and the
-- courier of the shift:
--   * either side sends while the shift is open (waiting for approval, in line, out on a route or
--     on the way back). A message carries a client id, so a send repeated after a lost answer (no
--     internet) saves it once;
--   * "seen" is per message: when one side opens the conversation, the other side's messages get
--     read_at. The sender then shows two ticks;
--   * the store reads every conversation of the day, an ended shift's too (read only), until it
--     closes the day: "Fechar o dia" deletes the conversations of the shifts it ended and of every
--     shift already ended. A courier still out on a route keeps the conversation until the next close;
--   * every change broadcasts the same bare "changed" live signal as orders and routes, to the
--     store and to the courier, so both read it again at once.
-- The table has no policies: nobody reads or writes it directly, only through these functions.
begin;

create table public.shift_messages (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  shift_id uuid not null references public.courier_shifts(id) on delete cascade,
  sender text not null,
  body text not null,
  client_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  constraint shift_messages_sender_check check (sender in ('STORE', 'COURIER')),
  constraint shift_messages_body_check check (char_length(body) between 1 and 500),
  constraint shift_messages_client_unique unique (shift_id, client_id)
);
create index shift_messages_shift_idx on public.shift_messages (shift_id, created_at);
create index shift_messages_store_idx on public.shift_messages (restaurant_id, created_at);
alter table public.shift_messages enable row level security;
revoke all on table public.shift_messages from public, anon, authenticated;

-- Which side the caller is on in this shift's conversation: the shift's courier, or an active member
-- of its active store. Anyone else (or a shift that does not exist) is refused alike. No lock: reads
-- run in read-only transactions.
create function private.chat_side(p_shift_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  v_restaurant uuid;
  v_courier_user uuid;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode='28000';
  end if;
  select s.restaurant_id, c.user_id into v_restaurant, v_courier_user
    from public.courier_shifts s join public.couriers c on c.id = s.courier_id
    where s.id = p_shift_id;
  if v_courier_user is not null and v_courier_user = auth.uid() then
    return 'COURIER';
  end if;
  if v_restaurant is not null and exists (select 1 from public.restaurant_members rm
      join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = v_restaurant and rm.user_id = auth.uid() and rm.active and r.is_active) then
    return 'STORE';
  end if;
  raise exception 'RPM_CHAT_FORBIDDEN' using errcode='42501';
end; $$;

create function private.chat_message_json(m public.shift_messages)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('id', m.id, 'clientId', m.client_id, 'from', m.sender, 'body', m.body,
    'sentAt', m.created_at, 'readAt', m.read_at);
$$;

-- The conversation as one side sees it. The last 200 messages, oldest first.
create function private.chat_view(p_shift_id uuid, p_side text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'shiftId', s.id,
    'side', p_side,
    'courierName', coalesce(p.name, 'Motoboy'),
    'storeName', r.name,
    'open', s.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING'),
    'unread', (select count(*) from public.shift_messages m
      where m.shift_id = s.id and m.sender <> p_side and m.read_at is null),
    'messages', coalesce((select jsonb_agg(private.chat_message_json(x) order by x.created_at, x.id)
      from (select * from public.shift_messages m where m.shift_id = s.id
              order by m.created_at desc, m.id desc limit 200) x), '[]'::jsonb))
  from public.courier_shifts s
  join public.restaurants r on r.id = s.restaurant_id
  join public.couriers k on k.id = s.courier_id
  left join public.profiles p on p.id = k.user_id
  where s.id = p_shift_id;
$$;

-- Sends a message. Repeating the same client id answers the message already saved.
create function public.send_shift_message(p_shift_id uuid, p_body text, p_client_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_side text := private.chat_side(p_shift_id);
  v_body text := btrim(coalesce(p_body, ''));
  v_shift public.courier_shifts;
  v_message public.shift_messages;
begin
  if p_client_id is null or char_length(v_body) not between 1 and 500 then
    raise exception 'RPM_CHAT_MESSAGE_INVALID' using errcode='22023';
  end if;
  select * into v_message from public.shift_messages where shift_id = p_shift_id and client_id = p_client_id;
  if found then
    return private.chat_message_json(v_message);
  end if;
  -- The shift stays as it is until the message is saved: ending it waits, then sees the message.
  select * into v_shift from public.courier_shifts where id = p_shift_id for share;
  if v_shift.status not in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING') then
    raise exception 'RPM_CHAT_CLOSED' using errcode='55000';
  end if;
  -- A stuck button or a loop, not a person: 20 messages a minute per side.
  if (select count(*) from public.shift_messages m where m.shift_id = p_shift_id and m.sender = v_side
      and m.created_at > clock_timestamp() - interval '1 minute') >= 20 then
    raise exception 'RPM_CHAT_TOO_FAST' using errcode='54000';
  end if;
  insert into public.shift_messages (restaurant_id, shift_id, sender, body, client_id)
    values (v_shift.restaurant_id, p_shift_id, v_side, v_body, p_client_id)
    on conflict (shift_id, client_id) do nothing
    returning * into v_message;
  if v_message.id is null then
    select * into v_message from public.shift_messages where shift_id = p_shift_id and client_id = p_client_id;
  end if;
  return private.chat_message_json(v_message);
end; $$;

-- The caller opened the conversation: the other side's messages are seen. Returns how many.
create function public.mark_shift_chat_read(p_shift_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare
  v_side text := private.chat_side(p_shift_id);
  v_count integer;
begin
  update public.shift_messages set read_at = clock_timestamp()
    where shift_id = p_shift_id and sender <> v_side and read_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- One conversation, for either side.
create function public.get_shift_chat(p_shift_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  return private.chat_view(p_shift_id, private.chat_side(p_shift_id));
end; $$;

-- The courier's conversation with the store of their open shift; null without one.
create function public.get_courier_chat()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_shift uuid;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode='28000';
  end if;
  select s.id into v_shift from public.courier_shifts s join public.couriers c on c.id = s.courier_id
    where c.user_id = auth.uid() and s.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING')
    order by s.requested_at desc, s.id limit 1;
  if v_shift is null then return null; end if;
  return private.chat_view(v_shift, 'COURIER');
end; $$;

-- The courier's home says how the conversation stands, so the app shows the badge and rings for a
-- new store message without reading the whole conversation on every read: the store messages the
-- courier has not seen yet, and the newest of them. null without an open shift.
alter function public.get_courier_home() set schema private;
alter function private.get_courier_home() rename to courier_home_ended;

create function public.get_courier_home()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_home jsonb := private.courier_home_ended();
  v_shift uuid := (v_home #>> '{shift,shiftId}')::uuid;
begin
  -- The core checked the courier.
  if v_shift is null then
    return v_home || jsonb_build_object('chat', null);
  end if;
  return v_home || jsonb_build_object('chat', (
    select jsonb_build_object('shiftId', v_shift, 'unread', count(*)::integer,
        'lastId', (array_agg(m.id order by m.created_at desc, m.id desc))[1],
        'lastBody', left((array_agg(m.body order by m.created_at desc, m.id desc))[1], 200))
      from public.shift_messages m
      where m.shift_id = v_shift and m.sender = 'STORE' and m.read_at is null));
end; $$;

-- The board adds the store's conversations of the day: one per shift with messages, newest first,
-- with what the store has not read yet and the last message.
alter function public.get_operations_board(uuid) set schema private;
alter function private.get_operations_board(uuid) rename to operations_board_ifood;

create function public.get_operations_board(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_board jsonb := private.operations_board_ifood(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object('chats', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'shiftId', c.shift_id, 'courierName', coalesce(p.name, 'Motoboy'),
        'open', s.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING'),
        'unread', c.unread, 'lastAt', c.last_at, 'lastFrom', c.last_from, 'lastBody', left(c.last_body, 120))
        order by c.last_at desc, c.shift_id), '[]'::jsonb)
    from (
      select m.shift_id,
        count(*) filter (where m.sender = 'COURIER' and m.read_at is null)::integer as unread,
        max(m.created_at) as last_at,
        (array_agg(m.sender order by m.created_at desc, m.id desc))[1] as last_from,
        (array_agg(m.body order by m.created_at desc, m.id desc))[1] as last_body
      from public.shift_messages m
      where m.restaurant_id = p_restaurant_id
      group by m.shift_id
    ) c
    join public.courier_shifts s on s.id = c.shift_id
    join public.couriers k on k.id = s.courier_id
    left join public.profiles p on p.id = k.user_id));
end; $$;

-- Live signals: a message sent or seen reaches the store and the courier at once.
create function private.live_on_shift_message()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_row public.shift_messages;
  v_user uuid;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  perform private.live_signal('store:' || v_row.restaurant_id);
  select c.user_id into v_user from public.courier_shifts s join public.couriers c on c.id = s.courier_id
    where s.id = v_row.shift_id;
  if v_user is not null then perform private.live_signal('courier:' || v_user); end if;
  return null;
end; $$;
create trigger live_signal after insert or update on public.shift_messages
  for each row execute function private.live_on_shift_message();

-- "Fechar o dia" deletes the conversations of the ended shifts (the ones it just ended included).
create function private.delete_closed_chats()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.shift_messages m using public.courier_shifts s
    where s.id = m.shift_id and m.restaurant_id = new.restaurant_id and s.status = 'ENDED';
  return null;
end; $$;
create trigger delete_closed_chats after insert on private.store_day_closes
  for each row execute function private.delete_closed_chats();

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function private.chat_side(uuid), private.chat_message_json(public.shift_messages),
  private.chat_view(uuid, text), private.operations_board_ifood(uuid), private.courier_home_ended(),
  private.live_on_shift_message(), private.delete_closed_chats()
  from public, anon, authenticated;
revoke all on function public.send_shift_message(uuid, text, uuid), public.mark_shift_chat_read(uuid),
  public.get_shift_chat(uuid), public.get_courier_chat(), public.get_operations_board(uuid), public.get_courier_home()
  from public, anon;
grant execute on function public.send_shift_message(uuid, text, uuid), public.mark_shift_chat_read(uuid),
  public.get_shift_chat(uuid), public.get_courier_chat(), public.get_operations_board(uuid), public.get_courier_home()
  to authenticated;

notify pgrst, 'reload schema';
commit;
