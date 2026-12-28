import type { RpcHandler, RpcReply } from "./supabase";

// In-memory stand-in for the store RPCs, following the database rules the
// panel depends on. Synthetic data only; nothing reaches Supabase.

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const minutesAhead = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

type Order = {
  deliveryId: string; orderId: string; reference: string; customer: string; phone: string | null; address: string;
  neighborhood: string | null; complement: string | null; notes: string | null; orderedAt: string; createdAt: string;
  promisedMinutes: number; orderStatus: string; deliveryStatus: string; failedAttempts: number;
};
const order = (reference: string, customer: string, neighborhood: string, deliveryStatus = "WAITING", orderStatus = "OPEN"): Order => ({
  deliveryId: `d-${reference}`, orderId: `o-${reference}`, reference, customer, phone: "+5511987650000",
  address: `Rua Sintética, ${reference}`, neighborhood, complement: null, notes: null,
  orderedAt: minutesAgo(20), createdAt: minutesAgo(19), promisedMinutes: 60, orderStatus, deliveryStatus, failedAttempts: 0,
});

export type MissingReport = {
  id: string; deliveryId: string; routeId: string; reference: string | null; customer: string; courierName: string;
  items: { quantity: number; name: string; details: string[] }[]; reportedAt: string; paymentMethod: string | null;
  amountDueCents: number | null; source: string; resolution: string | null; refundCents: number | null;
  resolvedAt: string | null; replacementDeliveryId: string | null; replacementReference: string | null;
};

export function storeBackend() {
  // Courier pay of the day: R$ 30 encosta, R$ 7 per delivery.
  const pay = {
    shiftFeeCents: 3000, deliveryFeeCents: 700, canEdit: true,
    couriers: [
      { name: "Ana Souza", deliveries: 3, shiftFeeCents: 3000, deliveryFeesCents: 2100, totalCents: 5100 },
      { name: "Maria Aparecida dos Santos Albuquerque de Vasconcelos", deliveries: 1, shiftFeeCents: 3000, deliveryFeesCents: 700, totalCents: 3700 },
    ],
  };
  const board = {
    restaurant: { defaultPromiseMinutes: 60, issueTimeoutMinutes: 10 },
    couriers: [
      { shiftId: "s-ana", name: "Ana Souza", status: "ON_ROUTE", linkActive: true, requestedAt: minutesAgo(90), availableSince: minutesAgo(60) },
      { shiftId: "s-dani", name: "Dani Lima", status: "AVAILABLE", linkActive: true, requestedAt: minutesAgo(80), availableSince: minutesAgo(40) },
      { shiftId: "s-bruno", name: "Bruno Alves", status: "AVAILABLE", linkActive: true, requestedAt: minutesAgo(70), availableSince: minutesAgo(15) },
      { shiftId: "s-carla", name: "Carla Dias", status: "PENDING", linkActive: true, requestedAt: minutesAgo(2), availableSince: null as string | null },
    ],
    routes: [
      { id: "r-7", reference: "R-7", shiftId: "s-ana", status: "ON_ROUTE", compositionVersion: 1, startedAt: minutesAgo(18),
        pickupReleasedAt: minutesAgo(30), deliveryIds: ["d-1050", "d-1051"], retryDeliveryIds: [] as string[] },
      { id: "r-6", reference: "R-6", shiftId: "s-dani", status: "PREPARING", compositionVersion: 2,
        pickupReleasedAt: null as string | null, deliveryIds: ["d-1047"], retryDeliveryIds: [] as string[] },
    ],
    orders: [
      order("1048", "Helena Prado", "Bela Vista"),
      order("1049", "Igor Nunes", "Consolação"),
      { ...order("1050", "Júlia Reis", "Liberdade", "ATTEMPT_FAILED", "DELIVERING"), failedAttempts: 1 },
      order("1051", "Kauã Melo", "Aclimação", "NEXT", "DELIVERING"),
      order("1047", "Lara Costa", "Paraíso", "ASSIGNED"),
    ],
    issues: [
      { id: "a-1050", deliveryId: "d-1050", routeId: "r-7", attempt: 1, reason: "CUSTOMER_NOT_RESPONDING",
        notes: "Toquei três vezes", reportedAt: minutesAgo(2), decisionDeadline: minutesAhead(8),
        decision: null as string | null, decidedAt: null as string | null, decidedBy: null as string | null },
    ],
    orderSources: [] as { deliveryId: string; source: string; app: string | null; externalId: string }[],
    // How each order is paid (orders saved before the payment existed have none).
    // The delivery app's contact of orders without a mobile (iFood's 0800).
    customerContacts: [] as { deliveryId: string; contact: string }[],
    orderPayments: [{ deliveryId: "d-1049", method: "CARD", amountDueCents: 3990 as number | null, changeForCents: null as number | null }],
    // "Faltou item" from the couriers (resolve_missing_items).
    missingItems: [] as MissingReport[],
    // Orders of a cancelled route, or taken out of one, with the automatic dispatch on.
    autoDispatchHeld: [] as string[],
  };
  /** "Despacho automático" as the database has it: undoing a route then holds its orders. */
  const dispatch = { auto: false };
  /** Keeps the payment a command sent, as the database does. */
  const keepPayment = (deliveryId: string, body: Record<string, unknown>) => {
    board.orderPayments = board.orderPayments.filter(item => item.deliveryId !== deliveryId);
    if (body.p_payment_method) board.orderPayments.push({ deliveryId, method: String(body.p_payment_method),
      amountDueCents: (body.p_amount_due_cents as number | null) ?? null, changeForCents: (body.p_change_for_cents as number | null) ?? null });
  };
  // The period's report as the server would build it (fictional numbers).
  const dayReport = () => ({
    periodStart: minutesAgo(600), periodEnd: new Date().toISOString(),
    couriers: [
      { name: "Ana Souza", deliveries: 3, shiftFeeCents: 3000, deliveryFeesCents: 2100, totalCents: 5100,
        cashCents: 5290, cardCents: 4590, pixCents: 0 },
      { name: "Bruno Alves", deliveries: 2, shiftFeeCents: 3000, deliveryFeesCents: 1400, totalCents: 4400,
        cashCents: 0, cardCents: 0, pixCents: 3000 },
    ],
    orders: { received: 7, delivered: 5, cancelled: 1, waiting: 1, onTheWay: 0 },
    payments: { paid: 2, cashCents: 5290, cardCents: 4590, pixCents: 3000, notInformed: 0 },
  });
  const dayCloses: { id: string; requestId: string; periodStart: string; closedAt: string; closedBy: string;
    report: ReturnType<typeof dayReport> & { endedShifts: string[]; stillOut: string[] } }[] = [];
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  const failures = new Map<string, RpcReply>();
  let offline = false;
  let nextRoute = 8;

  const ok = (json: unknown = {}): RpcReply => ({ json });
  const find = <T extends { [k: string]: unknown }>(items: T[], key: keyof T, value: unknown) => items.find(item => item[key] === value);

  /** On a route that is not over: with the courier, on the street or on the way back. */
  const carried = (deliveryId: string) => board.routes.some(route => route.deliveryIds.includes(deliveryId)
    && ["ON_ROUTE", "RETURNING"].includes(route.status));
  /** The order is in the store's hands: waiting, or brought back with its route over. */
  const atStore = (order: { deliveryId: string; deliveryStatus: string }) => order.deliveryStatus === "WAITING"
    || (order.deliveryStatus === "RETURN_TO_STORE" && !carried(order.deliveryId));

  const commands: Record<string, (body: Record<string, unknown>) => RpcReply> = {
    review_shift(body) {
      const shift = find(board.couriers, "shiftId", body.p_shift_id)!;
      shift.status = body.p_approve ? "AVAILABLE" : "REJECTED";
      if (body.p_approve) shift.availableSince = new Date().toISOString();
      else board.couriers.splice(board.couriers.indexOf(shift), 1);
      return ok(shift.status);
    },
    create_order(body) {
      const reference = String(body.p_reference ?? 2000 + board.orders.length);
      const created = { ...order(reference, String(body.p_customer_name), String(body.p_neighborhood ?? "")),
        phone: body.p_customer_phone ? String(body.p_customer_phone) : null, address: String(body.p_delivery_address),
        orderedAt: String(body.p_ordered_at), createdAt: new Date().toISOString(), promisedMinutes: Number(body.p_promised_minutes) };
      board.orders.unshift(created);
      keepPayment(created.deliveryId, body);
      return ok({ orderId: created.orderId, deliveryId: created.deliveryId, created: true });
    },
    // Same code from the same system answers the order already there (created: false), unchanged.
    import_order(body) {
      const same = board.orderSources.find(source => source.source === body.p_source
        && (source.app ?? "") === String(body.p_source_app ?? "") && source.externalId === body.p_external_id);
      if (same) return ok({ orderId: find(board.orders, "deliveryId", same.deliveryId)?.orderId, deliveryId: same.deliveryId, created: false });
      const reply = commands.create_order(body) as { json: { deliveryId: string } };
      if (body.p_customer_contact) board.customerContacts.push({ deliveryId: reply.json.deliveryId, contact: String(body.p_customer_contact) });
      board.orderSources.push({ deliveryId: reply.json.deliveryId, source: String(body.p_source),
        app: (body.p_source_app as string | null) ?? null, externalId: String(body.p_external_id) });
      return reply;
    },
    set_default_promise(body) {
      const minutes = Number(body.p_minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240)
        return { status: 400, json: { code: "22023", message: "RPM_PROMISE_INVALID" } };
      board.restaurant.defaultPromiseMinutes = minutes;
      return ok(minutes);
    },
    create_route(body) {
      const ids = body.p_delivery_ids as string[];
      if (ids.some(id => find(board.orders, "deliveryId", id)?.deliveryStatus !== "WAITING"))
        return { status: 400, json: { code: "P0001", message: "RPM_DELIVERY_UNAVAILABLE" } };
      const id = `r-${nextRoute}`;
      board.routes.unshift({ id, reference: `R-${nextRoute++}`, shiftId: String(body.p_shift_id), status: "PREPARING",
        compositionVersion: 1, pickupReleasedAt: null, deliveryIds: ids, retryDeliveryIds: [] });
      ids.forEach(deliveryId => { find(board.orders, "deliveryId", deliveryId)!.deliveryStatus = "ASSIGNED"; });
      board.autoDispatchHeld = board.autoDispatchHeld.filter(held => !ids.includes(held));
      return ok({ routeId: id });
    },
    update_route_composition(body) {
      const route = find(board.routes, "id", body.p_route_id)!;
      if (route.compositionVersion !== body.p_expected_version)
        return { status: 400, json: { code: "P0001", message: "RPM_ROUTE_STALE" } };
      const ids = body.p_delivery_ids as string[];
      if (ids.some(id => !route.deliveryIds.includes(id) && find(board.orders, "deliveryId", id)?.deliveryStatus !== "WAITING"))
        return { status: 400, json: { code: "P0001", message: "RPM_DELIVERY_UNAVAILABLE" } };
      route.deliveryIds.filter(id => !ids.includes(id)).forEach(id => { find(board.orders, "deliveryId", id)!.deliveryStatus = "WAITING"; });
      ids.forEach(id => { find(board.orders, "deliveryId", id)!.deliveryStatus = "ASSIGNED"; });
      board.autoDispatchHeld = board.autoDispatchHeld.filter(held => !ids.includes(held));
      if (dispatch.auto) board.autoDispatchHeld.push(...route.deliveryIds.filter(id => !ids.includes(id)));
      route.deliveryIds = ids;
      route.compositionVersion += 1;
      route.pickupReleasedAt = null;
      return ok({ routeId: route.id, changed: true });
    },
    release_route_pickup(body) {
      const route = find(board.routes, "id", body.p_route_id)!;
      if (route.compositionVersion !== body.p_expected_version)
        return { status: 400, json: { code: "P0001", message: "RPM_ROUTE_STALE" } };
      route.pickupReleasedAt = new Date().toISOString();
      return ok({ routeId: route.id });
    },
    revoke_route_pickup(body) {
      find(board.routes, "id", body.p_route_id)!.pickupReleasedAt = null;
      return ok({ routeId: body.p_route_id });
    },
    decide_delivery_failure(body) {
      const issue = board.issues.find(item => item.deliveryId === body.p_delivery_id && item.decision === null);
      if (!issue) return { status: 400, json: { code: "P0001", message: "RPM_ISSUE_CLOSED" } };
      Object.assign(issue, { decision: body.p_decision, decidedAt: new Date().toISOString(), decidedBy: "11111111-1111-4111-8111-111111111111" });
      const delivery = find(board.orders, "deliveryId", issue.deliveryId)!;
      if (body.p_decision === "RETRY") {
        delivery.deliveryStatus = "ON_ROUTE";
        find(board.routes, "id", issue.routeId)!.retryDeliveryIds.push(issue.deliveryId);
      } else delivery.deliveryStatus = body.p_decision === "CANCEL" ? "CANCELLED" : "RETURN_TO_STORE";
      return ok({ deliveryId: issue.deliveryId });
    },
    cancel_delivery_on_route(body) {
      find(board.orders, "deliveryId", body.p_delivery_id)!.deliveryStatus = "CANCELLED";
      return ok({ deliveryId: body.p_delivery_id });
    },
    mark_route_arrived(body) {
      const route = find(board.routes, "id", body.p_route_id);
      if (!route || route.status !== "RETURNING") return { status: 400, json: { code: "55000", message: "RPM_ROUTE_STATE" } };
      route.status = "COMPLETED";
      const shift = find(board.couriers, "shiftId", route.shiftId)!;
      shift.status = "AVAILABLE";
      shift.availableSince = new Date().toISOString();
      return ok({ routeId: route.id, changed: true });
    },
    // The courier's phone died: the store says he left (releasing the pickup) and marks the stops.
    store_start_route(body) {
      const route = find(board.routes, "id", body.p_route_id);
      if (!route || route.status !== "PREPARING") return { status: 400, json: { code: "55000", message: "RPM_ROUTE_STATE" } };
      const now = new Date().toISOString();
      Object.assign(route, { status: "ON_ROUTE", startedAt: now, pickupReleasedAt: route.pickupReleasedAt ?? now });
      route.deliveryIds.forEach((id, index) => Object.assign(find(board.orders, "deliveryId", id)!,
        { deliveryStatus: index === 0 ? "NEXT" : "ON_ROUTE", orderStatus: "DELIVERING" }));
      find(board.couriers, "shiftId", route.shiftId)!.status = "ON_ROUTE";
      return ok({ routeId: route.id, started: true });
    },
    resolve_missing_items(body) {
      const report = find(board.missingItems, "id", body.p_report_id);
      if (!report) return { status: 404, json: { code: "P0002", message: "RPM_ISSUE_NOT_FOUND" } };
      if (report.resolution) return { status: 400, json: { code: "55000", message: "RPM_ISSUE_CLOSED" } };
      const resolution = String(body.p_resolution);
      let replacement: string | null = null;
      if (resolution === "SEND") {
        const original = find(board.orders, "deliveryId", report.deliveryId)!;
        const created = order(`${original.reference} faltou`, original.customer, original.neighborhood ?? "");
        board.orders.push(created);
        board.orderPayments.push({ deliveryId: created.deliveryId, method: "PAID", amountDueCents: null, changeForCents: null });
        replacement = created.deliveryId;
      }
      Object.assign(report, { resolution, refundCents: resolution === "REFUND" ? Number(body.p_refund_cents) : null,
        resolvedAt: new Date().toISOString(), replacementDeliveryId: replacement,
        replacementReference: replacement ? find(board.orders, "deliveryId", replacement)!.reference : null });
      return ok({ reportId: report.id, resolution, replacementDeliveryId: replacement });
    },
    store_complete_delivery(body) {
      const route = find(board.routes, "id", body.p_route_id);
      if (!route || route.status !== "ON_ROUTE") return { status: 400, json: { code: "55000", message: "RPM_ROUTE_STATE" } };
      const target = find(board.orders, "deliveryId", body.p_delivery_id)!;
      if (!["NEXT", "ON_ROUTE"].includes(target.deliveryStatus))
        return { status: 400, json: { code: "55000", message: "RPM_DELIVERY_STATE" } };
      const wasNext = target.deliveryStatus === "NEXT";
      Object.assign(target, { deliveryStatus: "DELIVERED", orderStatus: "DELIVERED" });
      const left = route.deliveryIds.map(id => find(board.orders, "deliveryId", id)!)
        .filter(item => ["NEXT", "ON_ROUTE"].includes(item.deliveryStatus));
      if (wasNext && left.length) left[0].deliveryStatus = "NEXT";
      if (!left.length && !board.issues.some(issue => issue.routeId === route.id && issue.decision === null)) {
        route.status = "RETURNING";
        find(board.couriers, "shiftId", route.shiftId)!.status = "RETURNING";
      }
      return ok({ routeId: route.id, outcome: "DELIVERED", replayed: false });
    },
    cancel_route(body) {
      const route = find(board.routes, "id", body.p_route_id);
      if (!route || route.status !== "PREPARING") return { status: 400, json: { code: "P0001", message: "RPM_ROUTE_STATE" } };
      board.routes = board.routes.filter(item => item !== route);
      for (const id of route.deliveryIds) find(board.orders, "deliveryId", id)!.deliveryStatus = "WAITING";
      if (dispatch.auto) board.autoDispatchHeld.push(...route.deliveryIds);
      return ok("CANCELLED");
    },
    return_to_auto_dispatch(body) {
      const ids = body.p_delivery_ids as string[];
      board.autoDispatchHeld = board.autoDispatchHeld.filter(id => !ids.includes(id));
      return ok(ids.length);
    },
    cancel_order(body) {
      const target = find(board.orders, "orderId", body.p_order_id);
      if (!target || !atStore(target)) return { status: 400, json: { code: "P0001", message: "RPM_ORDER_NOT_CANCELLABLE" } };
      target.deliveryStatus = "CANCELLED"; target.orderStatus = "CANCELLED";
      return ok("CANCELLED");
    },
    update_order(body) {
      const target = find(board.orders, "orderId", body.p_order_id);
      if (!target) return { status: 400, json: { code: "P0002", message: "RPM_ORDER_NOT_FOUND" } };
      if (!atStore(target)) return { status: 400, json: { code: "55000", message: "RPM_ORDER_NOT_EDITABLE" } };
      Object.assign(target, { customer: body.p_customer_name, phone: body.p_customer_phone, address: body.p_delivery_address,
        neighborhood: body.p_neighborhood ?? null, complement: body.p_complement ?? null, notes: body.p_notes ?? null,
        reference: body.p_reference ?? target.reference, promisedMinutes: body.p_promised_minutes });
      keepPayment(target.deliveryId, body);
      return ok({ orderId: target.orderId, updated: true });
    },
    requeue_delivery(body) {
      const target = find(board.orders, "deliveryId", body.p_delivery_id)!;
      if (carried(target.deliveryId)) return { status: 400, json: { code: "P0001", message: "RPM_DELIVERY_IN_TRANSIT" } };
      target.deliveryStatus = "WAITING"; target.orderStatus = "OPEN";
      return ok({ deliveryId: target.deliveryId });
    },
    get_courier_card(body) {
      const shift = find(board.couriers, "shiftId", body.p_shift_id);
      if (!shift) return { status: 404, json: { code: "P0002", message: "RPM_COURIER_NOT_FOUND" } };
      const ana = shift.shiftId === "s-ana";
      return ok({
        shiftId: shift.shiftId, name: shift.name, phone: ana ? "+5511987650011" : null,
        photoPath: ana ? "u-ana/avatar.jpg" : null,
        motorcycle: ana ? { model: "Honda CG 160", plate: "ABC1D23", color: "Vermelha" } : { model: null, plate: null, color: null },
        linkStatus: "ACTIVE", linkedSince: "2026-11-02T13:00:00Z", shiftStatus: shift.status,
        requestedAt: shift.requestedAt, availableSince: shift.availableSince,
        locationAt: ana ? minutesAgo(3) : null,
        today: ana ? { deliveries: 3, totalCents: 5100 } : { deliveries: 0, totalCents: 0 },
        deliveriesHere: ana ? 42 : 0,
      });
    },
    get_courier_pay(body) {
      return ok({ day: body.p_day ?? new Date().toISOString().slice(0, 10), ...structuredClone(pay) });
    },
    // "Fechar o dia": open shifts from the board, a fixed report, the closes saved so far.
    get_day_close() {
      return ok({
        openShifts: board.couriers.filter(c => ["PENDING", "AVAILABLE", "ON_ROUTE", "RETURNING"].includes(c.status)).map(c => ({
          shiftId: c.shiftId, name: c.name, status: c.status,
          onRoute: c.status === "ON_ROUTE" || c.status === "RETURNING" || board.routes.some(r => r.shiftId === c.shiftId && r.status !== "COMPLETED"),
        })),
        preview: dayReport(),
        closes: dayCloses.map(({ id, periodStart, closedAt, closedBy }) => ({ id, periodStart, closedAt, closedBy })),
      });
    },
    close_store_day(body) {
      const same = dayCloses.find(close => close.requestId === body.p_request_id);
      if (same) return ok({ closeId: same.id, created: false, report: same.report });
      const out = board.couriers.filter(c => c.status === "ON_ROUTE" || c.status === "RETURNING"
        || board.routes.some(r => r.shiftId === c.shiftId && r.status !== "COMPLETED"));
      const ended = board.couriers.filter(c => !out.includes(c));
      board.couriers.splice(0, board.couriers.length, ...out);
      const report = { ...dayReport(), endedShifts: ended.map(c => c.name).sort(), stillOut: out.map(c => c.name).sort() };
      const close = { id: `close-${dayCloses.length + 1}`, requestId: String(body.p_request_id), periodStart: report.periodStart,
        closedAt: report.periodEnd, closedBy: "Operador Teste", report };
      dayCloses.unshift(close);
      return ok({ closeId: close.id, created: true, report });
    },
    get_day_close_report(body) {
      const close = dayCloses.find(item => item.id === body.p_close_id);
      return close ? ok(close.report) : { status: 404, json: { code: "P0002", message: "RPM_DAY_CLOSE_NOT_FOUND" } };
    },
    set_courier_pay(body) {
      if (!pay.canEdit) return { status: 403, json: { code: "42501", message: "RPM_MANAGER_REQUIRED" } };
      pay.shiftFeeCents = Number(body.p_shift_fee_cents);
      pay.deliveryFeeCents = Number(body.p_delivery_fee_cents);
      return ok({ shiftFeeCents: pay.shiftFeeCents, deliveryFeeCents: pay.deliveryFeeCents });
    },
  };

  const handlers: Record<string, RpcHandler> = {
    get_operations_board: body => {
      calls.push({ fn: "get_operations_board", body });
      return offline ? "abort" : ok({ ...structuredClone(board), serverNow: new Date().toISOString() });
    },
  };
  for (const [fn, run] of Object.entries(commands)) {
    handlers[fn] = body => {
      calls.push({ fn, body });
      const failure = failures.get(fn);
      if (failure) { failures.delete(fn); return failure; }
      return run(body);
    };
  }

  return {
    board, calls, handlers, pay, dispatch,
    /** The next call of `fn` answers this instead (e.g. a stale version). */
    failOnce(fn: string, reply: RpcReply) { failures.set(fn, reply); },
    setOffline(value: boolean) { offline = value; },
    commandCalls: () => calls.filter(call => call.fn !== "get_operations_board"),
    boardReads: () => calls.filter(call => call.fn === "get_operations_board").length,
  };
}
