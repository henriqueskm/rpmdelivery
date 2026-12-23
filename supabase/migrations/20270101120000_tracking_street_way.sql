-- O caminho pelas ruas, os minutos e os km no acompanhamento do cliente (docs/route-paths.md).
-- Forward-only; hosted application requires separate approval.
--
-- The panel already keeps, per store, the way along the streets between the stops of its routes
-- (private.route_paths, 20261230120000). On the customer's turn, the tracking page now shows the part of
-- it still ahead of the courier. It only reads what is kept: a tracking page never asks Mapbox for a route.
--
-- What the customer gets is cut here, not in the browser: a kept way starts at the store or at another
-- customer's door, so
--   * only the piece from the courier to this customer's own pin goes out, and only while the courier's
--     exact point does too (NEXT, with a recent reading);
--   * a way that starts at another customer's door stays out until the courier is 150 m into it;
--   * a courier more than 200 m from every kept way (the panel's own rule) has no line.
begin;

-- Where a courier is on an encoded polyline (5 decimals). Null when farther than p_max_away meters from it,
-- when not yet p_min_ridden meters into it, or when the text is broken. Otherwise:
--   away   meters from the courier to the way;
--   share  how much of the way is left, 0 to 1;
--   start  the point of the way closest to the courier, then the next corner;
--   rest   the encoded text after that corner. Each pair of a polyline is relative to the one before it, so
--          the end of the text is the end of the way once the corner is known.
create function private.street_way_ahead(p_path text, p_latitude double precision, p_longitude double precision,
  p_max_away double precision, p_min_ridden double precision)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_bytes bytea := convert_to(p_path, 'UTF8');
  v_length integer := length(v_bytes);
  v_at integer := 0;
  v_byte integer;
  v_shift integer;
  v_value bigint;
  v_delta bigint[] := array[0, 0];
  v_lat bigint := 0;
  v_lng bigint := 0;
  -- Meters east and north of the courier: flat is exact enough at the size of a city.
  v_north constant double precision := 111195;
  v_east constant double precision := 111195 * cos(radians(p_latitude));
  x double precision; y double precision;
  px double precision; py double precision;
  dx double precision; dy double precision;
  v_part double precision;
  t double precision;
  v_away double precision;
  v_ridden double precision := 0;
  v_best_away double precision;
  v_best_ridden double precision;
  v_best_x double precision; v_best_y double precision;
  v_corner_lat bigint; v_corner_lng bigint; v_corner_end integer;
begin
  while v_at < v_length loop
    for i in 1..2 loop
      v_shift := 0; v_value := 0;
      loop
        if v_at >= v_length or v_shift > 25 then return null; end if;
        v_byte := get_byte(v_bytes, v_at) - 63;
        if v_byte < 0 or v_byte > 63 then return null; end if;
        v_at := v_at + 1;
        v_value := v_value | ((v_byte & 31)::bigint << v_shift);
        v_shift := v_shift + 5;
        exit when v_byte < 32;
      end loop;
      v_delta[i] := case when v_value & 1 = 1 then -(v_value >> 1) - 1 else v_value >> 1 end;
    end loop;
    v_lat := v_lat + v_delta[1]; v_lng := v_lng + v_delta[2];
    x := (v_lng / 1e5::double precision - p_longitude) * v_east;
    y := (v_lat / 1e5::double precision - p_latitude) * v_north;
    if px is not null then
      dx := x - px; dy := y - py;
      v_part := sqrt(dx * dx + dy * dy);
      t := case when v_part = 0 then 0 else least(1, greatest(0, -(px * dx + py * dy) / (v_part * v_part))) end;
      v_away := sqrt((px + t * dx) ^ 2 + (py + t * dy) ^ 2);
      if v_best_away is null or v_away < v_best_away then
        v_best_away := v_away; v_best_ridden := v_ridden + t * v_part;
        v_best_x := px + t * dx; v_best_y := py + t * dy;
        v_corner_lat := v_lat; v_corner_lng := v_lng; v_corner_end := v_at;
      end if;
      v_ridden := v_ridden + v_part;
    end if;
    px := x; py := y;
  end loop;
  if v_best_away is null or v_best_away > p_max_away or v_best_ridden < p_min_ridden then return null; end if;
  return jsonb_build_object(
    'away', v_best_away,
    'share', case when v_ridden = 0 then 0 else (v_ridden - v_best_ridden) / v_ridden end,
    'start', jsonb_build_array(
      jsonb_build_object('latitude', round((p_latitude + v_best_y / v_north)::numeric, 5),
        'longitude', round((p_longitude + v_best_x / v_east)::numeric, 5)),
      jsonb_build_object('latitude', round(v_corner_lat / 1e5, 5), 'longitude', round(v_corner_lng / 1e5, 5))),
    -- One byte per character: checked above.
    'rest', substr(p_path, v_corner_end + 1));
end; $$;

-- The kept way that leads from where the courier is to this delivery's pin: {start, rest, seconds, meters},
-- or null. The planned one comes from the stop before (or the store); after a delivery out of order another
-- kept way may lead here, so the closest to the courier wins. seconds is null when the reading is older
-- than 2 minutes: the courier is no longer there, and a count from it would be wrong.
create function private.tracking_street_way(p_delivery_id uuid, p_latitude double precision, p_longitude double precision,
  p_recorded_at timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with trip as (
    select r.id as route_id, d.restaurant_id,
           round(o.latitude::numeric, 5) as to_lat, round(o.longitude::numeric, 5) as to_lng
      from public.deliveries d
      join public.orders o on o.id = d.order_id
      join public.route_deliveries rd on rd.delivery_id = d.id
      join public.routes r on r.id = rd.route_id and r.status = 'ON_ROUTE'
     where d.id = p_delivery_id and o.latitude is not null
  ), places as (
    select round(s.latitude::numeric, 5) as lat, round(s.longitude::numeric, 5) as lng, 0 as min_ridden
      from trip join public.restaurants s on s.id = trip.restaurant_id
     where s.latitude is not null
    union
    select round(o.latitude::numeric, 5), round(o.longitude::numeric, 5), 150
      from trip
      join public.route_deliveries rd on rd.route_id = trip.route_id and rd.delivery_id <> p_delivery_id
      join public.deliveries d on d.id = rd.delivery_id
      join public.orders o on o.id = d.order_id
     where o.latitude is not null
  )
  select jsonb_build_object(
      'start', w.ahead->'start', 'rest', w.ahead->'rest',
      'seconds', case when p_recorded_at >= now() - interval '2 minutes'
        then round(w.seconds * (w.ahead->>'share')::numeric) end,
      'meters', round(w.meters * (w.ahead->>'share')::numeric))
    from (
      select p.seconds, p.meters,
             private.street_way_ahead(p.path, p_latitude, p_longitude, 200, places.min_ridden) as ahead
        from trip
        cross join places
        join private.route_paths p on p.restaurant_id = trip.restaurant_id
         and p.from_latitude = places.lat and p.from_longitude = places.lng
         and p.to_latitude = trip.to_lat and p.to_longitude = trip.to_lng
       where p.fetched_at > now() - interval '90 days'
    ) w
   where w.ahead is not null
   order by (w.ahead->>'away')::double precision
   limit 1
$$;

-- Same as 20261228120000, plus courierWay.
create or replace function public.get_tracking(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  -- Unknown and expired links raise here, exactly as before.
  v_tracking jsonb := private.tracking_chat(p_token);
  v_delivery public.deliveries := private.tracking_delivery(p_token);
  v_order public.orders;
  v_coming boolean := v_tracking->>'status' in ('PREPARING', 'ON_ROUTE', 'NEXT');
  -- Only on this customer's turn, with a recent reading.
  v_courier jsonb := nullif(v_tracking->'courier', 'null'::jsonb);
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
      else v_tracking->'destination' end,
    'arrivedAt', case when v_tracking->>'status' = 'NEXT' then v_delivery.arrived_at end,
    'deliveryCode', v_coming and private.store_delivery_code(v_delivery.id) is not null,
    'courierWay', case when v_courier is not null then private.tracking_street_way(v_delivery.id,
      (v_courier->>'latitude')::double precision, (v_courier->>'longitude')::double precision,
      (v_courier->>'recordedAt')::timestamptz) end);
end; $$;

revoke all on function private.street_way_ahead(text, double precision, double precision, double precision, double precision)
  from public, anon, authenticated;
revoke all on function private.tracking_street_way(uuid, double precision, double precision, timestamptz)
  from public, anon, authenticated;
revoke all on function public.get_tracking(uuid) from public;
grant execute on function public.get_tracking(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
