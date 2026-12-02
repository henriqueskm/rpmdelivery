-- Relatórios: tempo de entrega, atrasos, entregas por motoboy e por bairro, e o mapa de calor.
-- Forward-only; hosted application requires separate approval.
--
-- One read for the "Relatórios" page, over the last p_days days in São Paulo time (1 = today since
-- midnight, 7 = today and the 6 days before, up to 90). It only reads what is already stored:
--   * a delivery counts on the day the courier marked it delivered (delivery_attempts DELIVERED);
--   * its time is from the order (ordered_at, else when it was created) to that moment, split in
--     "na loja" (until the route left) and "na rua" (from the route leaving);
--   * it is late when delivered after the order's promise (its own, else the store's default);
--   * "não entregues" are the attempts the courier marked as not delivered (FAILED);
--   * the map gets the delivered addresses rounded to about 100 m, with how many fell on each spot.
-- Any active member of the store reads it (owner, manager or operator), like "Fechar o dia".
begin;

create function public.get_delivery_report(p_restaurant_id uuid, p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_from timestamptz;
  v_promise integer;
begin
  perform private.require_member_to_read(p_restaurant_id);
  if p_days is null or p_days not between 1 and 90 then
    raise exception 'RPM_REPORT_PERIOD_INVALID' using errcode='22023';
  end if;
  v_from := (date_trunc('day', v_now at time zone 'America/Sao_Paulo') - make_interval(days => p_days - 1))
    at time zone 'America/Sao_Paulo';
  select r.default_delivery_promise_minutes into v_promise from public.restaurants r where r.id = p_restaurant_id;

  return (
    with done as (
      select a.outcome, a.reported_at, r.courier_id, r.started_at,
             coalesce(o.ordered_at, o.created_at) as ordered_at,
             coalesce(o.ordered_at, o.created_at) + make_interval(mins => coalesce(o.promised_minutes, v_promise)) as deadline,
             nullif(btrim(o.neighborhood), '') as neighborhood, o.latitude, o.longitude
        from public.delivery_attempts a
        join public.routes r on r.id = a.route_id
        join public.deliveries d on d.id = a.delivery_id
        join public.orders o on o.id = d.order_id
        where a.restaurant_id = p_restaurant_id and a.outcome in ('DELIVERED', 'FAILED')
          and a.reported_at >= v_from and a.reported_at < v_now
    ), delivered as (
      select *, extract(epoch from reported_at - ordered_at) / 60 as minutes,
             extract(epoch from started_at - ordered_at) / 60 as store_minutes,
             extract(epoch from reported_at - started_at) / 60 as street_minutes,
             reported_at > deadline as late,
             extract(epoch from reported_at - deadline) / 60 as late_minutes
        from done where outcome = 'DELIVERED'
    ), per_courier as (
      select d.courier_id, count(*) filter (where d.outcome = 'DELIVERED')::integer as delivered,
             count(*) filter (where d.outcome = 'FAILED')::integer as failed
        from done d group by d.courier_id
    ), per_bairro as (
      select lower(coalesce(neighborhood, '')) as bairro_key,
             (array_agg(neighborhood order by reported_at desc))[1] as name,
             count(*)::integer as delivered,
             round(avg(minutes))::integer as avg_minutes,
             count(*) filter (where late)::integer as late
        from delivered group by 1
    ), spots as (
      select round(latitude::numeric, 3) as lat, round(longitude::numeric, 3) as lng, count(*)::integer as n
        from delivered where latitude is not null and longitude is not null
        group by 1, 2
    )
    select jsonb_build_object(
      'periodStart', v_from,
      'periodEnd', v_now,
      'days', p_days,
      'summary', (select jsonb_build_object(
          'delivered', count(*),
          'failed', (select count(*) from done where outcome = 'FAILED'),
          'avgMinutes', round(avg(minutes))::integer,
          'avgStoreMinutes', round(avg(store_minutes))::integer,
          'avgStreetMinutes', round(avg(street_minutes))::integer,
          'late', count(*) filter (where late),
          'avgLateMinutes', round(avg(late_minutes) filter (where late))::integer)
        from delivered),
      'couriers', coalesce((select jsonb_agg(jsonb_build_object(
          'name', coalesce(p.name, 'Conta excluída'),
          'delivered', c.delivered, 'failed', c.failed,
          'avgMinutes', (select round(avg(x.minutes))::integer from delivered x where x.courier_id = c.courier_id),
          'avgStreetMinutes', (select round(avg(x.street_minutes))::integer from delivered x where x.courier_id = c.courier_id),
          'late', (select count(*) from delivered x where x.courier_id = c.courier_id and x.late))
          order by c.delivered desc, p.name, c.courier_id)
        from per_courier c
        left join public.couriers k on k.id = c.courier_id
        left join public.profiles p on p.id = k.user_id), '[]'::jsonb),
      'neighborhoods', coalesce((select jsonb_agg(jsonb_build_object(
          'name', b.name, 'delivered', b.delivered, 'avgMinutes', b.avg_minutes, 'late', b.late)
          order by b.delivered desc, b.bairro_key)
        from (select * from per_bairro order by delivered desc, bairro_key limit 40) b), '[]'::jsonb),
      'spots', coalesce((select jsonb_agg(jsonb_build_object('latitude', s.lat, 'longitude', s.lng, 'deliveries', s.n)
          order by s.n desc, s.lat, s.lng)
        from (select * from spots order by n desc, lat, lng limit 3000) s), '[]'::jsonb)));
end; $$;

revoke all on function public.get_delivery_report(uuid, integer) from public, anon;
grant execute on function public.get_delivery_report(uuid, integer) to authenticated;

notify pgrst, 'reload schema';

commit;
