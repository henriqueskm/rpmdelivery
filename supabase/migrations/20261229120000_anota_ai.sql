-- Anota AI: what its own Edge Functions keep, on top of the integrations base (20261225120000).
-- Forward-only and additive; hosted application requires separate approval. Touches no order, route,
-- iFood or base function: only new tables and functions, all named anota_ai_*, service_role only.
--
--   1. The partner's access token. Anota AI gives ONE OAuth token (client_credentials) for all our
--      stores, valid for 1 hour, and its token route takes at most 15 calls a minute. Each Edge
--      Function instance would ask for its own; this keeps the one in use, so every instance shares it.
--   2. The backstop read of a store's orders (GET /ping/list). Anota AI drops a webhook after 5 failed
--      tries, so the panel's call every minute also reads the store's open orders. Anota AI blocks a
--      store read more often than every 30 s; several panels open at once (two computers) share this
--      turn, so only one of them reads per 45 s.
--   3. Which of those orders are already in: one query instead of one call per order.
begin;

-- =========================================================
-- 1. The partner's access token
-- =========================================================
create table private.anota_ai_partner_token (
  id boolean primary key default true,
  access_token text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default clock_timestamp(),
  constraint anota_ai_partner_token_single check (id),
  constraint anota_ai_partner_token_check check (char_length(access_token) between 20 and 8192)
);

-- The token while it still has a minute left: { accessToken, expiresAt }, or null.
create function public.anota_ai_partner_token()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('accessToken', t.access_token, 'expiresAt', t.expires_at)
    from private.anota_ai_partner_token t
    where t.expires_at > clock_timestamp() + interval '1 minute';
$$;

-- Keeps a new token (the one just received).
create function public.anota_ai_save_partner_token(p_access_token text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_access_token is null or p_expires_at is null or p_expires_at <= clock_timestamp() then
    raise exception 'RPM_INTEGRATION_FIELDS' using errcode='22023'; end if;
  insert into private.anota_ai_partner_token (id, access_token, expires_at) values (true, p_access_token, p_expires_at)
    on conflict (id) do update set access_token = excluded.access_token, expires_at = excluded.expires_at,
      updated_at = clock_timestamp();
end; $$;

-- Forgets the token Anota AI refused (401), unless another call already replaced it.
create function public.anota_ai_drop_partner_token(p_access_token text)
returns void language sql security definer set search_path='' as $$
  delete from private.anota_ai_partner_token t where t.access_token = p_access_token;
$$;

-- =========================================================
-- 2. The backstop read's turn
-- =========================================================
create table private.anota_ai_polls (
  integration_id uuid primary key references public.store_integrations(id) on delete cascade,
  polled_at timestamptz not null default clock_timestamp()
);

-- True when this call may read the store's orders now (none read them in the last 45 s): the turn
-- is taken in the same statement, so two panels never both get it.
create function public.anota_ai_take_poll(p_integration_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_taken uuid;
begin
  if not exists (select 1 from public.store_integrations si
      where si.id = p_integration_id and si.provider = 'ANOTA_AI' and si.status = 'ACTIVE') then
    return false; end if;
  insert into private.anota_ai_polls as p (integration_id) values (p_integration_id)
    on conflict (integration_id) do update set polled_at = clock_timestamp()
      where p.polled_at < clock_timestamp() - interval '45 seconds'
    returning p.integration_id into v_taken;
  return v_taken is not null;
end; $$;

-- =========================================================
-- 3. Orders already in
-- =========================================================
-- Of these Anota AI order ids, the ones this link already brought (at most 200 asked at once).
create function public.anota_ai_known_orders(p_integration_id uuid, p_external_ids text[])
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(o.external_id), '{}'::text[])
    from public.orders o
    where o.integration_id = p_integration_id and o.source = 'ANOTA_AI'
      and o.external_id = any (p_external_ids[1:200]);
$$;

revoke all on table private.anota_ai_partner_token, private.anota_ai_polls from public, anon, authenticated;
revoke all on function public.anota_ai_partner_token(),
  public.anota_ai_save_partner_token(text, timestamptz),
  public.anota_ai_drop_partner_token(text),
  public.anota_ai_take_poll(uuid),
  public.anota_ai_known_orders(uuid, text[])
  from public, anon, authenticated;
grant execute on function public.anota_ai_partner_token(),
  public.anota_ai_save_partner_token(text, timestamptz),
  public.anota_ai_drop_partner_token(text),
  public.anota_ai_take_poll(uuid),
  public.anota_ai_known_orders(uuid, text[])
  to service_role;

commit;
