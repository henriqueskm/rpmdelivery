-- The store sees, on each iFood order, how far iFood accepted the delivery's progress.
-- Forward-only; hosted application requires separate approval.
--
-- The panel only had a count ("O iFood não aceitou 2 avisos..."), without saying which order. Now
-- get_operations_board adds ifoodProgress: for each iFood order on the board that already has steps
-- (the route left), the last step iFood accepted (1 courier, 2 going to the store, 3 at the store,
-- 4 on the way, 5 at the customer's door), the first step it refused for good, and whether a step is
-- still waiting to be sent. The reason text of a refusal stays in the database: the store acts on
-- the order in iFood's manager, not on an error code.
begin;

alter function public.get_operations_board(uuid) set schema private;
alter function private.get_operations_board(uuid) rename to operations_board_arrivals;

create function public.get_operations_board(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_board jsonb := private.operations_board_arrivals(p_restaurant_id);
begin
  -- Membership was checked by the core. Only the orders the board shows.
  return v_board || jsonb_build_object('ifoodProgress', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'deliveryId', p.delivery_id, 'sent', p.sent, 'failedStep', p.failed_step, 'pending', p.pending)
        order by p.delivery_id), '[]')
    from (
      select a.delivery_id,
        coalesce(max(a.step) filter (where a.status = 'SENT'), 0) as sent,
        min(a.step) filter (where a.status = 'FAILED') as failed_step,
        bool_or(a.status in ('PENDING', 'SENDING')) as pending
      from private.ifood_order_actions a
      where a.restaurant_id = p_restaurant_id
        and a.delivery_id in (select (o->>'deliveryId')::uuid from jsonb_array_elements(v_board->'orders') o)
      group by a.delivery_id
    ) p));
end; $$;

revoke all on function private.operations_board_arrivals(uuid) from public, anon, authenticated;
revoke all on function public.get_operations_board(uuid) from public, anon;
grant execute on function public.get_operations_board(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
