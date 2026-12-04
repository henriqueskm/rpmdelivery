-- The customer's tracking page, closer to what customers know from the big apps:
--   promisedAt     the store's promise in large type ("Previsão de entrega até 19:51"), the same
--                  deadline the panel counts down: ordered_at + promised_minutes. Null without one.
--   storeLocation  the store's own pin (a business address, not personal data), while the order is
--                  still coming (PREPARING, ON_ROUTE, NEXT), so the map shows from the start.
--   destination    this customer's own pin, now also while the order is PREPARING (it was already
--                  sent on the street). Only to the holder of this order's link, as before.
-- Everything else in the answer of get_tracking is unchanged.
alter function public.get_tracking(uuid) set schema private;
alter function private.get_tracking(uuid) rename to tracking_chat;

create function public.get_tracking(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  -- Unknown and expired links raise here, exactly as before.
  v_tracking jsonb := private.tracking_chat(p_token);
  v_delivery public.deliveries := private.tracking_delivery(p_token);
  v_order public.orders;
  v_coming boolean := v_tracking->>'status' in ('PREPARING', 'ON_ROUTE', 'NEXT');
begin
  select * into v_order from public.orders where id = v_delivery.order_id;
  return v_tracking || jsonb_build_object(
    'promisedAt', v_order.ordered_at + make_interval(mins => v_order.promised_minutes),
    'storeLocation', case when v_coming then (
      select jsonb_build_object('latitude', r.latitude, 'longitude', r.longitude)
      from public.restaurants r where r.id = v_order.restaurant_id and r.latitude is not null) end,
    'destination', case
      when v_tracking->>'status' = 'PREPARING' and v_order.latitude is not null
        then jsonb_build_object('latitude', v_order.latitude, 'longitude', v_order.longitude)
      else v_tracking->'destination' end);
end; $$;

revoke all on function private.tracking_chat(uuid) from public, anon, authenticated;
revoke all on function public.get_tracking(uuid) from public;
grant execute on function public.get_tracking(uuid) to anon, authenticated;
