import { useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { createDemoState, type Scenario } from "./fixtures";
import { availableCouriers, operationsReducer, type Command, type NewOrder } from "./model";
import { localDateTime } from "./deadlines";
import type { AssignmentProposal } from "./automatic-assignment";
import type { PlannedGroup, PlanningParameters } from "../route-planning/types";
import { DEMO_STORE_ACTOR, type AlertReceipt } from "./issue-types";
import { RESOLUTIONS } from "./issue-presentation";
import { getSupabase } from "@/lib/supabase/client";
import { boardToState, type Board } from "./live/board";
import { errorMessage, rpcFor, type StoreCommand } from "./live/commands";
import { autoGrowNotice, autoRouteNotice } from "./live/auto-dispatch";
import { itemsLine, refundMoney, type MissingItemsReport, type MissingResolution } from "./live/missing-items";

// Routes have no column: they live in "Acompanhar rotas", and a banner calls the store to release them.
export const tabs = [
  { id: "orders", label: "Pedidos" }, { id: "builder", label: "Montagem" }, { id: "couriers", label: "Motoboys" },
] as const;
type Tab = (typeof tabs)[number]["id"];

/** Real data: the board read from Supabase and how to read it again. */
export type LiveSource = { restaurantId: string; board: Board; receivedAt: number; refresh: () => Promise<void> };

// Alert receipts (seen / dismissed) are per device, like the sound toggle.
const receiptsKey = (restaurantId: string) => `rpm:alert-receipts:${restaurantId}`;
function readReceipts(restaurantId?: string): Record<string, AlertReceipt> {
  if (!restaurantId) return {};
  try { return JSON.parse(window.localStorage.getItem(receiptsKey(restaurantId)) ?? "{}"); } catch { return {}; }
}
function saveReceipts(restaurantId: string, receipts: Record<string, AlertReceipt>) {
  try { window.localStorage.setItem(receiptsKey(restaurantId), JSON.stringify(receipts)); } catch { /* private mode */ }
}

export function useOperationsController(scenario: Scenario, seedTime: number, live?: LiveSource) {
  const [demoState, dispatch] = useReducer(operationsReducer, scenario, s => createDemoState(s, seedTime));
  const [receipts, setReceipts] = useState(() => readReceipts(live?.restaurantId));
  const liveBoard = useMemo(() => live && boardToState(live.board, { now: seedTime, receivedAt: live.receivedAt, alertReceipts: receipts }),
    [live, seedTime, receipts]);
  const state = liveBoard?.state ?? demoState;
  const [selected, setSelected] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string>();
  const [courierId, setCourierId] = useState("");
  const [activeTab, setActiveTab] = useState<Tab>("orders");
  const [feedback, setFeedback] = useState({text:"",cursor:0,count:0});
  const setNotice = (text: string) => setFeedback(last => ({text,cursor:state.events.length,count:last.count+1}));
  const lastAutomatic = state.events.findLastIndex(e => e.type === "ISSUE_AUTO_RETURNED");
  const automaticEvent = state.events[lastAutomatic];
  const notice = lastAutomatic >= feedback.cursor && automaticEvent
    ? `Pedido #${state.orders.find(o => o.id === automaticEvent.orderId)?.reference}: ${RESOLUTIONS[automaticEvent.detail as keyof typeof RESOLUTIONS]}. Retorno definido pelo sistema demonstrativo.` : feedback.text;
  const uiCommand = useRef(0);
  const [courierRouteId, setCourierRouteId] = useState<string>();
  const [deadlineTarget, setDeadlineTarget] = useState<string>();
  const newDialog = useRef<HTMLDialogElement>(null);
  const courierDialog = useRef<HTMLDialogElement>(null);
  const deadlineDialog = useRef<HTMLDialogElement>(null);
  const issueDialog = useRef<HTMLDialogElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // A retry of the same creation after a network failure reuses its request id,
  // so the server answers with what it already created instead of a duplicate.
  const requestIds = useRef(new Map<string, string>());
  const busy = useRef(false);
  /** What the last successful RPC answered (import_order says whether the order was new). */
  const lastReply = useRef<unknown>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {dispatch({type:"issues-tick",now:seedTime});},[seedTime]);

  /** Applies a validated command: in memory for the demo, through the RPC for real data. */
  /** [quiet]: the automatic dispatch's own tries say nothing when refused (another panel got there first). */
  async function run(command: Command | StoreCommand, quiet = false): Promise<boolean> {
    if (!live || !liveBoard) { dispatch(command as Command); return true; }
    if (command.type === "alert-view" || command.type === "alert-dismiss") {
      const next = operationsReducer(state, command).alertReceipts;
      setReceipts(next); saveReceipts(live.restaurantId, next);
      return true;
    }
    if (busy.current) { if (!quiet) setNotice("Aguarde: a ação anterior ainda está sendo salva."); return false; }
    const key = command.type === "add" ? `add:${JSON.stringify(command.order)}`
      : command.type === "assign" && !command.editingId ? `route:${command.courierId}:${command.ids.join(",")}`
      : command.type === "store-deliver" ? `deliver:${command.routeId}:${command.orderId}` : "";
    const requestId = (key && requestIds.current.get(key)) || crypto.randomUUID();
    if (key) requestIds.current.set(key, requestId);
    busy.current = true; setPending(true);
    try {
      const call = rpcFor(command, live.restaurantId, liveBoard, requestId);
      if (!call) return false;
      // The command name comes from rpcFor; its arguments were built for that RPC.
      const { data, error } = await getSupabase().rpc(call.fn as never, call.args as never);
      if (error) { if (!quiet) setNotice(errorMessage(error)); await live.refresh(); return false; }
      lastReply.current = data;
      if (key) requestIds.current.delete(key);
      await live.refresh();
      return true;
    } catch {
      if (!quiet) setNotice(errorMessage(null));
      return false;
    } finally {
      busy.current = false; setPending(false);
    }
  }

  function showArea(tab: Tab) {
    setActiveTab(tab);
    if (window.matchMedia("(max-width: 1099px)").matches)
      tabRefs.current[tabs.findIndex(t => t.id === tab)]?.focus();
  }
  function cancel() { setSelected([]); setEditingId(undefined); setCourierId(""); }
  /** True when the route was created or updated. [held]: with the automatic dispatch on, what leaves the route stays out of it. */
  async function assign(held = false) {
    const chosen = editingId ? state.routes.find(r => r.id === editingId)?.courierId
      : (availableCouriers(state).find(c => c.id === courierId)?.id ?? availableCouriers(state)[0]?.id);
    if (!chosen) return false;
    const command: Command = { type: "assign", ids: selected, courierId: chosen, editingId };
    const next = operationsReducer(state, command);
    if (next === state) {
      setNotice("Não foi possível montar essa rota. Confira os pedidos e a disponibilidade.");
      return false;
    }
    const previous = state.routes.find(r => r.id === editingId);
    const updated = next.routes.find(r => r.id === editingId);
    if (!(await run(command))) return false;
    const removed = held && previous ? previous.orderIds.filter(id => !selected.includes(id)).length : 0;
    const out = !removed ? "" : removed === 1 ? " O pedido que saiu fica fora do despacho automático até você montar a rota ou devolver."
      : ` Os ${removed} pedidos que saíram ficam fora do despacho automático até você montar a rota ou devolver.`;
    setNotice((editingId
      ? previous?.pickupReleasedAt && updated?.pickupReleasedAt === null
        ? "Pedidos alterados. Retirada voltou a Aguardando liberação; libere todos novamente."
        : updated?.pickupReleasedAt ? "Sequência atualizada. Liberação de retirada preservada."
          : "Montagem atualizada. Aguardando liberação da loja e início manual pelo motoboy."
      : live ? "Rota em preparação. Motoboy reservado; aguardando a loja liberar a retirada."
        : "Rota em PREPARING. Motoboy reservado; aguardando liberação da loja. Nada foi enviado.") + out);
    // Back to the queue for the next route; the release banner takes the focus (operations.tsx).
    cancel(); setActiveTab("orders");
    return true;
  }
  /**
   * Despacho automático: the route for the courier first in line, built by the panel itself. It still
   * waits for the store to release the pickup. Refusals are quiet: the board is read again and the
   * next try waits.
   */
  async function autoAssign(ids: string[], chosen: string) {
    const command: Command = { type: "assign", ids, courierId: chosen };
    if (operationsReducer(state, command) === state) return false;
    const name = state.couriers.find(c => c.id === chosen)?.name ?? "o motoboy";
    const references = ids.map(id => state.orders.find(o => o.id === id)?.reference ?? "?");
    if (!(await run(command, true))) return false;
    setNotice(autoRouteNotice(name, references));
    return true;
  }
  /**
   * Despacho automático: orders that ride along with a route still at the store (not released) join it,
   * in the route's new sequence. Refusals are quiet (the route changed meanwhile).
   */
  async function autoGrow(routeId: string, ids: string[], added: string[]) {
    const route = state.routes.find(r => r.id === routeId);
    if (!route || route.pickupReleasedAt !== null) return false;
    const command: Command = { type: "assign", ids, courierId: route.courierId, editingId: routeId };
    if (operationsReducer(state, command) === state) return false;
    const name = state.couriers.find(c => c.id === route.courierId)?.name ?? "o motoboy";
    const references = added.map(id => state.orders.find(o => o.id === id)?.reference ?? "?");
    if (!(await run(command, true))) return false;
    setNotice(autoGrowNotice(route.reference, name, references));
    return true;
  }
  /** A suggested route, as the store has it on the map. A route being built by hand keeps its other orders. */
  async function assignSuggested(ids: string[], chosen: string) {
    const command: Command = { type: "assign", ids, courierId: chosen };
    if (operationsReducer(state, command) === state) {
      setNotice("Não foi possível atribuir essa rota. Confira os pedidos e a disponibilidade.");
      return false;
    }
    const name = state.couriers.find(c => c.id === chosen)?.name ?? "o motoboy";
    if (!(await run(command))) return false;
    setSelected(current => current.filter(id => !ids.includes(id)));
    setNotice(`Rota atribuída a ${name}. Falta liberar a retirada.`);
    return true;
  }
  function acceptAutomatic(proposal:AssignmentProposal,groups:PlannedGroup[],parameters:PlanningParameters) {
    const command:Command={type:"batch-assign",proposal,groups,parameters,now:Date.now()};
    if(operationsReducer(state,command)===state) {
      setNotice("A operação mudou. Nenhuma rota foi atribuída; recalcule as propostas.");return false;
    }
    dispatch(command);
    const assignedIds=new Set(groups.flatMap(g=>g.ids));
    setSelected(ids=>ids.filter(id=>!assignedIds.has(id)));setCourierId("");setActiveTab("orders");
    const remaining=state.orders.filter(o=>o.delivery==="WAITING").length-groups.reduce((n,g)=>n+g.ids.length,0);
    setNotice(`${groups.length} rota(s) demonstrativas em preparação. ${remaining} pedidos seguem aguardando. Motoboys reservados; a loja libera e só eles iniciam. Nenhum tracking ou notificação.`);
    return true;
  }
  function edit(id: string) {
    const route = state.routes.find(r => r.id === id && r.status === "PREPARING");
    if (!route) return;
    setSelected([...route.orderIds]); setEditingId(id); setCourierId(route.courierId);
    showArea("builder");
    setNotice(`Editando ${route.reference}. Mudar os pedidos exige nova liberação; só reordenar preserva a retirada liberada.`);
  }
  /** [alone]: saved by the automatic mode for printed orders, without the form. */
  async function add(order: NewOrder, alone = false) {
    const command: Command = { type: "add", order, now: Date.now() };
    if (operationsReducer(state, command) === state) return false;
    lastReply.current = null;
    if (!(await run(command))) return false;
    if (alone) {
      const repeated = (lastReply.current as { created?: unknown } | null)?.created === false;
      setNotice(repeated ? `Esse pedido da impressora já estava no painel (código ${order.origin?.externalId}). Nada foi alterado.`
        : `Pedido${order.reference ? ` #${order.reference}` : ""} da impressora cadastrado sozinho: ${order.customer}, ${order.address}. Aguardando despacho.`);
      return true;
    }
    setActiveTab("orders");
    // The same printed order again (a reprint) answers the one already saved, unchanged.
    if (order.origin && (lastReply.current as { created?: unknown } | null)?.created === false) {
      setNotice(`Esse pedido já estava no painel (código ${order.origin.externalId}). Nada foi alterado.`);
      return true;
    }
    setNotice(live ? "Pedido cadastrado. Aguardando despacho."
      : "Pedido fictício cadastrado. Aguardando despacho; disponível somente nesta sessão da página.");
    return true;
  }
  function openNewOrder() {
    const form = newDialog.current?.querySelector("form");
    if (form) {
      (form.elements.namedItem("orderedAt") as HTMLInputElement).value = localDateTime(Date.now());
      (form.elements.namedItem("promisedMinutes") as HTMLInputElement).value = String(state.defaultPromiseMinutes);
    }
    newDialog.current?.showModal();
    newDialog.current?.querySelector<HTMLInputElement>('input[name="phone"]')?.focus();
  }
  async function release(id: string) {
    const route = state.routes.find(r => r.id === id);
    if (!route) return;
    const command: Command = { type: "release", routeId: id, expectedOrderIds: [...route.orderIds], now: Date.now() };
    if (operationsReducer(state, command) === state) {
      setNotice("A rota mudou ou não pode ser liberada. Confira sua montagem atual."); return;
    }
    if (!(await run(command))) return;
    setNotice(live ? `Todos os ${route.orderIds.length} pedidos de ${route.reference} liberados juntos. Só o motoboy inicia a rota.`
      : `Todos os ${route.orderIds.length} pedidos de ${route.reference} liberados juntos. PREPARING; início exclusivo pelo motoboy, sem tracking ou notificações.`);
  }
  async function saveDeadline(command: Command) {
    if (operationsReducer(state, command) === state) return false;
    // Real data: only the store's default (order promises are edited with the order).
    if (live) {
      if (command.type !== "default-promise" || !(await run(command))) return false;
      setNotice(`Prazo padrão: ${command.minutes} min. Vale para os próximos pedidos; os já cadastrados mantêm o prazo deles.`);
      return true;
    }
    dispatch(command);
    setNotice(command.type === "default-promise" ? "Prazo padrão atualizado só para novos pedidos nesta demonstração."
      : "Prazo prometido atualizado. Sequência preservada; isto não prevê a chegada.");
    return true;
  }
  async function revokeRelease(id: string) {
    const command: Command = { type: "revoke-release", routeId: id };
    if (operationsReducer(state, command) === state) {
      setNotice("Não foi possível cancelar a liberação. A rota precisa estar em preparação e já liberada."); return;
    }
    if (!(await run(command))) return;
    setNotice("Liberação cancelada. Aguardando liberação; início do motoboy bloqueado. Pedidos, sequência e reserva preservados.");
  }
  function courierCommand(command: Command) {
    if (operationsReducer(state, command) === state) {
      setNotice("Ação bloqueada. Confira a liberação, a próxima entrega e o motoboy atribuído."); return false;
    }
    dispatch(command);
    setNotice(command.type === "start"
      ? "Início manual simulado pelo motoboy após recolher os pedidos. ON_ROUTE; sequência bloqueada. Tracking e notificações não foram ativados."
      : command.type === "delivery-failure" ? "Falha registrada na demonstração. A ocorrência está na Central; siga as demais entregas."
        : command.type === "delivery-complete" ? "Entrega concluída na demonstração. Confira a próxima parada ou confirme o retorno."
        : command.type === "finish" ? "Entregas concluídas na simulação. Motoboy retornando, ainda fora da fila."
        : "Retorno confirmado na simulação. Motoboy no final da fila de disponíveis.");
    if (command.type === "start" && command.routeId === editingId) cancel();
    return true;
  }
  async function issueCommand(command: Command) {
    const next = operationsReducer(state,command);
    if(next===state){setNotice("A ocorrência ou a rota mudou. Confira o estado atual na Central.");return false;}
    if(!(await run(command)))return false;
    if(command.type==="issue-decide") {
      if (live) { setNotice(`${RESOLUTIONS[command.decision]}.`); return true; }
      const issue=next.issues.find(i=>i.id===command.issueId)!;
      setNotice(`${RESOLUTIONS[issue.resolution!]}. Visão do motoboy atualizada na demonstração.`);
      return issue.resolution===command.decision;
    }
    if(command.type==="alert-dismiss")setNotice("Aviso fechado. Decisões e histórico permanecem na Central.");
    if(command.type==="issue-timeout-config")setNotice("Tempo de resposta atualizado para novas ocorrências demonstrativas.");
    if(command.type==="delivery-cancel")setNotice("Entrega cancelada pela loja. Pedido visível como cancelado; sequência original preservada.");
    return true;
  }
  async function reviewShift(shiftId: string, approve: boolean) {
    const courier = state.couriers.find(c => c.id === shiftId && c.shift === "PENDING");
    if (!courier) return;
    if (!(await run({ type: "review-shift", shiftId, approve }))) return;
    setNotice(approve ? `Turno de ${courier.name} aprovado. Entra na fila quando chegar na loja.`
      : `Turno de ${courier.name} recusado.`);
  }
  /** Real data: the courier is at the counter (no GPS arrival): enters the line now. */
  async function markArrived(shiftId: string) {
    const courier = state.couriers.find(c => c.id === shiftId && c.arriving);
    if (!courier || !(await run({ type: "mark-arrived", shiftId }))) return;
    setNotice(`${courier.name} entrou no fim da fila.`);
  }
  /** Real data: the courier is back at the counter but the phone's location did not say so: back in line now. */
  async function markRouteArrived(courierId: string) {
    const courier = state.couriers.find(c => c.id === courierId);
    const route = state.routes.find(r => r.courierId === courierId && r.status === "RETURNING");
    if (!courier || !route || !(await run({ type: "mark-route-arrived", routeId: route.id }))) return;
    setNotice(`${courier.name} voltou para a fila.`);
  }
  /** Real data: the courier's phone died and he left with the slips: the route goes on the street ("Saiu"). */
  async function storeStartRoute(routeId: string) {
    const route = state.routes.find(r => r.id === routeId && r.status === "PREPARING");
    const courier = route && state.couriers.find(c => c.id === route.courierId);
    if (!route || !(await run({ type: "store-start-route", routeId }))) return;
    if (editingId === routeId) cancel();
    setNotice(`${route.reference} na rua: saída marcada pela loja${courier ? ` para ${courier.name}` : ""}. Marque cada entrega em "Mais ações".`);
  }
  /** Real data: the courier, without the phone, told the store this stop was delivered. */
  async function storeDeliver(routeId: string, orderId: string) {
    const order = state.orders.find(o => o.id === orderId);
    if (!order || !(await run({ type: "store-deliver", routeId, orderId }))) return;
    setNotice(`Pedido #${order.reference} marcado como entregue pela loja.`);
  }
  /** Real data: "Faltou item" resolved by the store. True when it was saved. */
  async function resolveMissing(report: MissingItemsReport, resolution: MissingResolution, refundCents?: number) {
    if (!(await run({ type: "missing-resolve", reportId: report.id, resolution, refundCents }))) return false;
    const order = report.reference ? `#${report.reference}` : report.customer;
    setNotice(resolution === "SEND"
      ? `Novo pedido para ${report.customer} com ${itemsLine(report.items)} em Aguardando despacho. Não cobrar do cliente.`
      : resolution === "REFUND" ? `Reembolso de ${refundMoney(refundCents ?? 0)} registrado no pedido ${order}. Faça o reembolso ao cliente.`
      : `Ocorrência do pedido ${order} encerrada.`);
    return true;
  }
  // Real data only: undo a route before pickup, drop a waiting order, send a returned one back to the queue.
  /** [held]: with the automatic dispatch on, the orders stay out of it until the store acts. */
  async function cancelRoute(routeId: string, held = false) {
    const route = state.routes.find(r => r.id === routeId && r.status === "PREPARING");
    if (!route || !(await run({ type: "cancel-route", routeId }))) return;
    if (editingId === routeId) cancel();
    setNotice(held ? `${route.reference} cancelada. Os pedidos ficam fora do despacho automático até você montar a rota ou devolver.`
      : `${route.reference} cancelada. Os pedidos voltaram a aguardar despacho e o motoboy voltou para a fila.`);
  }
  /** Real data: orders of a cancelled route go back to the automatic dispatch. */
  async function returnToAuto(orderIds: string[]) {
    if (!orderIds.length || !(await run({ type: "return-to-auto", orderIds }))) return;
    const [first] = orderIds.map(id => state.orders.find(o => o.id === id)?.reference ?? "?");
    setNotice(orderIds.length === 1 ? `Pedido #${first} voltou para o despacho automático.`
      : `${orderIds.length} pedidos voltaram para o despacho automático.`);
  }
  async function cancelOrder(orderId: string) {
    const order = state.orders.find(o => o.id === orderId);
    if (!order || !(await run({ type: "cancel-order", orderId }))) return;
    setSelected(selected.filter(id => id !== orderId));
    setNotice(`Pedido #${order.reference} cancelado.`);
  }
  /** Real data: fixes an order waiting for dispatch, or one that came back to the store. */
  async function editOrder(orderId: string, order: NewOrder, keepLocation: boolean) {
    const current = state.orders.find(o => o.id === orderId);
    if (!current || !(await run({ type: "edit-order", orderId, order, keepLocation }))) return false;
    setNotice(`Pedido #${order.reference || current.reference} atualizado.${current.delivery === "RETURN_TO_STORE"
      ? " Para sair de novo, devolva à fila." : ""}`);
    return true;
  }
  async function requeue(orderId: string) {
    const order = state.orders.find(o => o.id === orderId);
    if (!order || !(await run({ type: "requeue", orderId }))) return;
    setNotice(`Pedido #${order.reference} voltou para a fila de despacho.`);
  }
  function viewedAlerts(ids: string[]) {
    void run({type:"alert-view",issueIds:ids,actorId:DEMO_STORE_ACTOR,now:Date.now(),commandId:`ui:view:${uiCommand.current++}`});
  }
  function dismissAlerts(ids: string[]) {
    void issueCommand({type:"alert-dismiss",issueIds:ids,actorId:DEMO_STORE_ACTOR,now:Date.now(),commandId:`ui:dismiss:${uiCommand.current++}`});
  }
  function tabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    setActiveTab(tabs[next].id); tabRefs.current[next]?.focus();
  }
  return { state, selected, setSelected, editingId, courierId, setCourierId, activeTab, setActiveTab,
    notice, noticeCount: feedback.count, courierRouteId, setCourierRouteId, deadlineTarget, setDeadlineTarget,
    newDialog, courierDialog, deadlineDialog, issueDialog, tabRefs, pending,
    assign, assignSuggested, notify: setNotice, autoAssign, autoGrow, acceptAutomatic, edit, add, openNewOrder, cancel, release, revokeRelease, saveDeadline, courierCommand, issueCommand,
    reviewShift, markArrived, markRouteArrived, storeStartRoute, storeDeliver, cancelRoute, returnToAuto, cancelOrder, editOrder, requeue,
    resolveMissing, viewedAlerts, dismissAlerts, tabKey };
}
