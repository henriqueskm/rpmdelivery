"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import dynamic from "next/dynamic";
import { Brand } from "@/components/brand";
import { optimizationScenarios, automaticScenarios, issueScenarios, type Scenario } from "./fixtures";
import { AlertsToolbar } from "./alerts-toolbar";
import { NewIssueBanner } from "./new-issue-banner";
import { IssueCenter } from "./issue-center";
import { MissingItemsBanner, type MissingActions } from "./missing-items-card";
import { openReports, type MissingItemsReport } from "./live/missing-items";
import { IssueDemoControls } from "./issue-demo-controls";
import { useIssueAlerts } from "./use-issue-alerts";
import { pendingIssues } from "./issue-presentation";
import { BuilderPanel } from "./builder-panel";
import { CouriersPanel } from "./couriers-panel";
import { OrdersPanel } from "./orders-panel";
import { EditOrderDialog, NewOrderDialog } from "./dialogs";
import { CourierDialog } from "./courier-dialog";
import { DeadlineDialog } from "./deadline-dialog";
import { tabs, useOperationsController, type LiveSource } from "./use-operations-controller";
import { useOperationsBoard } from "./live/use-operations-board";
import { CourierPay, type CourierPayHandle } from "./live/courier-pay";
import { DayCloseCenter } from "@/features/day-close/day-close-center";
import type { DayCloseHandle } from "@/features/day-close/day-close-dialog";
import { CourierCardDialog } from "./live/courier-card-dialog";
import { SuggestionsPanel } from "./suggestions/suggestions-panel";
import { useSuggestions } from "./suggestions/use-suggestions";
import { freeCourierNotice } from "./live/free-courier";
import { autoDispatchNotice } from "./live/auto-dispatch";
import { useAutoDispatch } from "./live/use-auto-dispatch";
import { clockTime } from "./deadlines";
import { usePrinterInbox } from "./live/use-printer-inbox";
import { useIfoodSync } from "./live/use-ifood-sync";
import { useIntegrationsSync } from "./live/use-integrations-sync";
import { useWhatsAppAlert } from "./live/use-whatsapp-alert";
import { integrationOrdersKey } from "@/lib/integrations/store-integrations";
import { sortPrinted } from "./live/printed-ifood";
import { useAutoPrinted } from "./live/use-auto-printed";
import { printedSummary, printedToIncoming, type IncomingOrder } from "./live/printed-order";
import { useShell } from "@/features/shell/shell-context";
import { StoreMenu } from "./store-menu";
import { RouteTracker, routesToRelease, type RouteActions } from "./route-tracker";
import { ConfirmDialog, type Confirmation } from "./live/confirm-dialog";
import { ChatDialog } from "./live/chat-dialog";
import { useShiftChats } from "./live/use-shift-chats";
import { conversations, customerConversations, totalUnread } from "./live/chat";
import { useOperationsClock } from "./use-operations-clock";
import { Icon } from "./ui";
import { courierReturns, nextBack } from "./courier-return";
import { EditingBar, SelectionBar, TappedOrder } from "./map/map-cards";
import { MapFilters } from "./map/map-filters";
import { PanelHeaderSkeleton, PanelPageSkeleton, PanelSkeleton, usePanelSkeletonClass } from "./panel-skeleton";
import { MapWorkspace } from "./map/map-workspace";
import { routeText, tripText } from "./map/street-legs";
import Link from "next/link";
import { useMapLayout } from "./map/use-map-layout";
import { useStreetLegs } from "./map/use-street-legs";
import { usePanelLayout } from "./map/use-panel-layout";
import { availableCouriers, courierLabel, plural } from "./model";
// These files override one another by order, so they must leave the build as one chunk: importing one
// of them from a lazy dialog splits it, and the browser may then insert the pieces in another order.
import "./operations.css";
import "./operations-deadlines.css";
import "./automatic.css";
import "./issues.css";
import "./chat.css";
import "./operations-layout.css";
import "./orders-list.css";
import "./map/map.css";
import "./map/map-layout.css";
import "./suggestions/suggestions.css";

/** The demo has no board to refresh (and never asks iFood). */
const noRefresh = () => {};
const AutomaticDialog = dynamic(() => import("./automatic-dialog").then(m=>m.AutomaticDialog), {
  loading: () => <p role="status">Abrindo montagem automática…</p>,
});
const OptimizationDialog = dynamic(() => import("./optimization-dialog").then(m=>m.OptimizationDialog), {
  loading: () => <p role="status">Abrindo sugestão…</p>,
});

export function Operations({
  restaurantName,
  email,
  accountAction,
  courierManagementHref,
  storeHref,
  reportsHref,
  integrationsHref,
  adminHref,
  preview = false,
  initialScenario = "demo",
  restaurantId,
}: {
  /** With a store id the panel runs on the store's real data. */
  restaurantId?: string;
  restaurantName: string;
  email?: string;
  accountAction?: ReactNode;
  courierManagementHref?: string;
  /** Real data: the owner's "Dados da loja" page. */
  storeHref?: string;
  /** Real data: the "Relatórios" page. */
  reportsHref?: string;
  /** Real data: the "Integrações" page. */
  integrationsHref?: string;
  /** The platform's own panel, only for who administers it. */
  adminHref?: string;
  preview?: boolean;
  initialScenario?: Scenario;
}) {
  const now = useOperationsClock();
  const [scenario, setScenario] = useState<Scenario>(initialScenario);
  const scenarioRef = useRef<HTMLSelectElement>(null);
  function changeScenario(next: Scenario) {
    setScenario(next);
    if (preview) {
      const url = new URL(window.location.href);
      url.searchParams.set("scenario", next);
      window.history.replaceState(null, "", url);
      window.requestAnimationFrame(() => scenarioRef.current?.focus());
    }
  }
  if (!now) return restaurantId ? <PanelPageSkeleton />
    : <main className="operations"><p role="status">Carregando demonstração operacional…</p></main>;
  if (restaurantId) return (
    <LiveOperations
      restaurantId={restaurantId}
      now={now}
      restaurantName={restaurantName}
      email={email}
      accountAction={accountAction}
      courierManagementHref={courierManagementHref}
      storeHref={storeHref}
      reportsHref={reportsHref}
      integrationsHref={integrationsHref}
      adminHref={adminHref}
      scenarioRef={scenarioRef}
    />
  );
  return (
    <OperationsWorkspace
      key={scenario}
      now={now}
      restaurantName={restaurantName}
      email={email}
      accountAction={accountAction}
      courierManagementHref={courierManagementHref}
      storeHref={storeHref}
      reportsHref={reportsHref}
      integrationsHref={integrationsHref}
      adminHref={adminHref}
      preview={preview}
      scenario={scenario}
      onScenario={changeScenario}
      scenarioRef={scenarioRef}
    />
  );
}

function LiveOperations({ restaurantId, ...props }: {
  restaurantId: string;
  now: number;
  restaurantName: string;
  email?: string;
  accountAction?: ReactNode;
  courierManagementHref?: string;
  /** Real data: the owner's "Dados da loja" page. */
  storeHref?: string;
  /** Real data: the "Relatórios" page. */
  reportsHref?: string;
  /** Real data: the "Integrações" page. */
  integrationsHref?: string;
  /** The platform's own panel, only for who administers it. */
  adminHref?: string;
  scenarioRef: RefObject<HTMLSelectElement | null>;
}) {
  const { state, refresh, retry } = useOperationsBoard(restaurantId);
  const board = state.status === "ready" ? state.board : undefined;
  const receivedAt = state.status === "ready" ? state.receivedAt : 0;
  const live = useMemo(() => board && { restaurantId, board, receivedAt, refresh }, [board, receivedAt, restaurantId, refresh]);
  const loadingClass = usePanelSkeletonClass();
  const loading = state.status === "loading";
  // Before the first board arrives the store still sees who is signed in and can leave.
  const shell = (content: ReactNode) => (
    <main className={loading ? loadingClass : "operations"}>
      <header className="ops-header">
        <Brand href="/dashboard" />
        {loading && <PanelHeaderSkeleton />}
        <div className="ops-account">
          {props.storeHref
            ? <StoreMenu restaurantName={props.restaurantName} email={props.email} storeHref={props.storeHref} reportsHref={props.reportsHref}
                integrationsHref={props.integrationsHref} adminHref={props.adminHref} feedbackStoreId={restaurantId}
                courierManagementHref={props.courierManagementHref} signOut={props.accountAction} />
            : <><div>
                <strong>{props.restaurantName}</strong>
                {props.email && <small>{props.email}</small>}
              </div>
              {props.accountAction}</>}
        </div>
      </header>
      {content}
    </main>
  );
  if (state.status === "error") return shell(
    <div className="ops-load-error" role="alert">
      <strong>Não foi possível carregar a operação.</strong>
      <span>Confira a conexão e tente de novo.</span>
      <button className="ops-primary" onClick={retry}>Tentar novamente</button>
    </div>
  );
  if (!live) return shell(<PanelSkeleton />);
  return (
    <OperationsWorkspace {...props} preview={false} scenario="empty" onScenario={() => {}}
      live={live} offline={state.status === "ready" && state.offline} />
  );
}

function OperationsWorkspace({
  now,
  restaurantName,
  email,
  accountAction,
  courierManagementHref,
  storeHref,
  reportsHref,
  integrationsHref,
  adminHref,
  preview,
  scenario,
  onScenario,
  scenarioRef,
  live,
  offline = false,
}: {
  live?: LiveSource;
  offline?: boolean;
  now: number;
  restaurantName: string;
  email?: string;
  accountAction?: ReactNode;
  courierManagementHref?: string;
  /** Real data: the owner's "Dados da loja" page. */
  storeHref?: string;
  /** Real data: the "Relatórios" page. */
  reportsHref?: string;
  /** Real data: the "Integrações" page. */
  integrationsHref?: string;
  /** The platform's own panel, only for who administers it. */
  adminHref?: string;
  preview: boolean;
  scenario: Scenario;
  onScenario: (scenario: Scenario) => void;
  scenarioRef: RefObject<HTMLSelectElement | null>;
}) {
  const {
    state, selected, setSelected, editingId, courierId, setCourierId, activeTab, setActiveTab,
    notice, noticeCount, courierRouteId, setCourierRouteId, deadlineTarget, setDeadlineTarget,
    newDialog, courierDialog, deadlineDialog, issueDialog, tabRefs, pending: saving,
    assign, assignSuggested, notify, autoAssign, autoGrow, acceptAutomatic, edit, add, openNewOrder, cancel, release, revokeRelease, saveDeadline, courierCommand, issueCommand,
    reviewShift, markArrived, markRouteArrived, storeStartRoute, storeDeliver, cancelRoute, returnToAuto, cancelOrder, editOrder, requeue,
    resolveMissing, viewedAlerts, dismissAlerts, tabKey,
  } = useOperationsController(scenario, now, live);
  const { returns: panelReturns } = useShell();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  /** Real data: the waiting order being edited. */
  const editDialog = useRef<HTMLDialogElement>(null);
  const [editingOrder, setEditingOrder] = useState<string>();
  const openEditOrder = (id: string) => { setEditingOrder(id); editDialog.current?.showModal(); };
  const askCancelOrder = (id: string) => {
    const order = state.orders.find(o => o.id === id);
    if (order) setConfirmation({ title: `Cancelar o pedido #${order.reference}?`,
      body: `${order.customer} sai ${order.delivery === "RETURN_TO_STORE" ? "dos pedidos que voltaram para a loja" : "da fila de despacho"}. O cliente não é avisado pelo sistema.`,
      action: "Cancelar pedido", run: () => void cancelOrder(id) });
  };
  // The courier's phone died: the store does the app's steps (it stays charging at the store).
  const askStoreStart = (id: string) => {
    const route = state.routes.find(r => r.id === id);
    const name = state.couriers.find(c => c.id === route?.courierId)?.name ?? "o motoboy";
    if (route) setConfirmation({ title: `Marcar a saída de ${name}?`,
      body: `Use quando o celular do motoboy está sem bateria. A rota ${route.reference} vai para a rua como se ele tivesse `
        + `iniciado no app${route.pickupReleasedAt === null ? ", e a retirada é liberada junto" : ""}. `
        + "Os clientes são avisados. Depois marque aqui cada entrega e a chegada na loja.",
      action: "Marcar saída", run: () => void storeStartRoute(id) });
  };
  const askStoreDeliver = (routeId: string, orderId: string) => {
    const order = state.orders.find(o => o.id === orderId);
    if (order) setConfirmation({ title: `Marcar o pedido #${order.reference} como entregue?`,
      body: `Use quando o motoboy está sem celular e confirmou com a loja que entregou para ${order.customer}. `
        + "O cliente é avisado e a entrega conta para o motoboy no fechamento do dia.",
      action: "Marcar entregue", run: () => void storeDeliver(routeId, orderId) });
  };
  const [suggesting, setSuggesting] = useState(false);
  const [automatic,setAutomatic]=useState(false);
  const automaticTrigger=useRef<HTMLButtonElement>(null);
  const [highlightedRoute,setHighlightedRoute]=useState<string>();
  /** Real data: "Faltou item" from the couriers, for the store to resolve in the Central. */
  const missingReports = live?.board.missingItems;
  const openMissing = useMemo(() => openReports(missingReports), [missingReports]);
  const alerts=useIssueAlerts(state,viewedAlerts,{otherOpen:openMissing.length>0,onByDefault:!!live});
  /** Real data: the conversations with the couriers of the day ("Conversas"). */
  const chat = useShiftChats(!!live, live?.receivedAt ?? 0);
  const boardChats = live?.board.chats;
  const chatList = useMemo(() => conversations(state.couriers, boardChats), [state.couriers, boardChats]);
  const chatUnread = totalUnread(boardChats);
  const boardCustomerChats = live?.board.customerChats;
  const customerChatList = useMemo(() => customerConversations(boardCustomerChats), [boardCustomerChats]);
  const chatUnreadBy = useMemo(() => Object.fromEntries((boardChats ?? []).map(c => [c.shiftId, c.unread])), [boardChats]);
  // A new courier message rings like a new issue (when the store turned the sound on).
  const heardUnread = useRef(chatUnread);
  const ping = alerts.ping;
  useEffect(() => {
    if (chatUnread > heardUnread.current) ping();
    heardUnread.current = chatUnread;
  }, [chatUnread, ping]);
  const pending=pendingIssues(state);
  const [dismissedMissing, setDismissedMissing] = useState<string[]>([]);
  const missingBanner = openMissing.filter(report => !dismissedMissing.includes(report.id));
  // A new one rings like a new issue (when the store turned the sound on).
  const heardMissing = useRef(openMissing.length);
  useEffect(() => {
    if (openMissing.length > heardMissing.current) ping();
    heardMissing.current = openMissing.length;
  }, [openMissing.length, ping]);
  const missingActions: MissingActions = {
    resolve: resolveMissing,
    chat: (report: MissingItemsReport) => {
      const shiftId = state.routes.find(route => route.id === report.routeId)?.courierId;
      if (!shiftId) return;
      issueDialog.current?.close();
      chat.open(shiftId);
    },
  };
  const pendingShifts=state.couriers.filter(c=>courierLabel(state,c)==="Turno pendente").length;
  /** "Acompanhar rotas": every route, and every action on one, lives on this screen. */
  const trackerDialog = useRef<HTMLDialogElement>(null);
  const [trackerOpen, setTrackerOpen] = useState(false);
  /** Real data: the courier card opened from a name in the couriers column. */
  const [openCourier, setOpenCourier] = useState<{ id: string; name: string } | null>(null);
  /** Real data: "Sugerir rotas", on the map in both layouts. */
  const suggestions = useSuggestions({ restaurantId: live?.restaurantId, state, now, notify, assign: assignSuggested });
  const onSuggestions = suggestions.isOpen;
  /** "Agora não" on the free-courier notice: courier → orders waiting at that moment. */
  const [dismissedFree, setDismissedFree] = useState<Record<string, number>>({});
  /** Real data, store's choice: the route for the courier first in line is built by the panel itself. */
  const autoBlocked = saving || selected.length > 0 || !!editingId || onSuggestions;
  const auto = useAutoDispatch({ restaurantId: live?.restaurantId ?? null, state, now, blocked: autoBlocked, assign: autoAssign, grow: autoGrow, returns: panelReturns });
  const autoNotice = autoDispatchNotice(auto.status, auto.building, autoBlocked, clockTime);
  const askCancelRoute = (id: string) => {
    const route = state.routes.find(r => r.id === id);
    if (route) setConfirmation({ title: `Cancelar a rota ${route.reference}?`,
      body: (auto.on ? "Os pedidos ficam fora do despacho automático até você montar a rota ou devolver. O motoboy volta para a fila."
        : "Os pedidos voltam a aguardar despacho e o motoboy volta para a fila.") + " Uma retirada já liberada é desfeita.",
      action: "Cancelar rota", run: () => void cancelRoute(id, auto.on) });
  };
  // With the automatic dispatch on, only what it leaves to the store (orders it took out of a route) asks for a hand.
  const freeNotice = live && !editingId && (!auto.on || auto.status.kind === "idle") ? freeCourierNotice(availableCouriers(state)[0],
    state.orders.filter(order => order.delivery === "WAITING" && order.location).length, dismissedFree) : null;
  const toRelease = routesToRelease(state);
  /** Real data: orders read from the printer on this computer, checked one at a time in the new-order form. */
  const printer = usePrinterInbox(!!live);
  /** Real data: new iFood orders come in on their own (stores the platform linked to iFood). */
  const ifood = useIfoodSync(live?.restaurantId ?? null, live?.refresh ?? noRefresh, panelReturns);
  /** Real data: Cardápio Web, Saipos/Suitable and Anota AI send the progress back; what needs the store. */
  const integrationsKey = integrationOrdersKey(live ? state.orders : []);
  const integrations = useIntegrationsSync(live?.restaurantId ?? null, integrationsKey, panelReturns);
  /** Real data: the store's own WhatsApp dropped and the customers stopped getting the messages. */
  const whatsApp = useWhatsAppAlert(live?.restaurantId ?? null, panelReturns);
  // An iFood order the panel already gets from iFood is not saved again from its printed receipt.
  const ifoodNumbers = state.orders.filter(order => order.origin?.source === "IFOOD").map(order => order.reference).join("\n");
  const ifoodActive = ifood.status === "connected" || ifood.status === "waiting";
  const sortedPrinted = useMemo(() => sortPrinted(live ? printer.orders : [], ifoodActive,
    ifoodNumbers ? ifoodNumbers.split("\n") : [], now), [live, printer.orders, ifoodActive, ifoodNumbers, now]);
  const printed = sortedPrinted.offer;
  const duplicateIds = sortedPrinted.duplicates.map(item => item.id).join(",");
  const takePrinted = printer.take;
  useEffect(() => {
    if (duplicateIds) for (const id of duplicateIds.split(",")) void takePrinted(id);
  }, [duplicateIds, takePrinted]);
  // Automatic mode: what checks out is saved alone; the banner keeps only what the store must check.
  const autoOn = !!live && printer.auto;
  const printedAuto = useAutoPrinted({ active: autoOn, orders: printed, busy: saving,
    defaultPromiseMinutes: state.defaultPromiseMinutes, store: state.restaurantLocation,
    save: async (id, order) => {
      if (!(await add(order, true))) return false;
      void printer.take(id);
      return true;
    } });
  const toCheck = autoOn ? printed.filter(order => printedAuto.reviews[order.id]) : printed;
  const [incoming, setIncoming] = useState<IncomingOrder | null>(null);
  function openPrinted(id: string) {
    const item = printed.find(order => order.id === id);
    if (!item) return;
    setIncoming(printedToIncoming(item, autoOn ? printedAuto.reviews[id] : undefined));
    newDialog.current?.showModal();
  }
  /** Real data, store's choice on this computer: columns, or the map over the whole screen. */
  const [panelLayout, setPanelLayout] = usePanelLayout();
  const onMap = !!live && panelLayout === "map";
  /** The map fills the screen: that layout, or the suggestions over the columns (which stay below, as they are). */
  const mapScreen = onMap || onSuggestions;
  const [mapUsed, setMapUsed] = useState(onMap);
  if (mapScreen && !mapUsed) setMapUsed(true);
  const map = useMapLayout({ active: mapScreen, state, selected, editingId, onSelect: setSelected, standIn: suggestions });
  // The ways along the streets, asked once per trip: the routes not finished yet and the one being built.
  // Without a map on screen they still say when each courier is back.
  const routeOnMap = onSuggestions ? suggestions.stops : selected;
  const chosenStops = routeOnMap.map(id => state.orders.find(order => order.id === id)?.location);
  const legs = useStreetLegs({ restaurantId: live?.restaurantId, store: state.restaurantLocation, building: chosenStops, routes: map.routes });
  const chosenEstimate = live ? tripText(state.restaurantLocation, chosenStops, legs) : null;
  const estimates = Object.fromEntries(!live ? [] : map.routes.flatMap(route => {
    const text = routeText(route, state.restaurantLocation, legs);
    return text ? [[route.id, text]] : [];
  }));
  const returns = live ? courierReturns(state, map.routes, state.restaurantLocation, legs, now) : undefined;
  const nextCourierBack = returns ? nextBack(state, returns) : null;
  const openSuggestions = () => { map.open("builder"); suggestions.start(); };
  /** The suggested route goes to the Montagem, to be changed by hand. */
  function adjustSuggested() {
    const { route, stops, couriers } = suggestions;
    if (!route) return;
    setSelected(stops); setCourierId(couriers.get(route.id) ?? "");
    map.open(null);
    openBuilder();
  }
  async function assignSuggestedRoute() {
    if (!(await suggestions.assignOpen())) return;
    map.show("routes");
    // The next suggestion is open in its place: the keyboard goes there.
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => (document.querySelector<HTMLElement>(
      ".ops-suggested-top[aria-expanded=true], .ops-suggested-chips [aria-pressed=true]")
      ?? document.querySelector<HTMLElement>(".ops-suggested-heading h2"))?.focus()));
  }
  const openBuilder = () => { setActiveTab("builder"); if (onMap) map.open("builder"); };
  /** Opens "Acompanhar rotas", on a given route when there is one (scrolled to and focused). */
  function followRoute(id?:string) {
    if (onMap) { if (id) map.focus(id); else map.open("routes"); return; }
    setHighlightedRoute(id);setTrackerOpen(true);
    const tracker=trackerDialog.current;
    if(tracker&&!tracker.open)tracker.showModal();
    if(id)window.requestAnimationFrame(()=>{
      const target=document.getElementById(`ops-route-${id}`);
      target?.scrollIntoView({block:"start",behavior:"instant"});
      target?.focus({preventScroll:true});
    });
  }
  /** A new route waits for its release: the banner's button takes the focus, one key away from releasing. */
  function focusRelease() {
    window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>
      document.querySelector<HTMLButtonElement>(".ops-release-alert-open")?.focus()));
  }
  function openIssues(){issueDialog.current?.showModal();}
  const payMenu = useRef<CourierPayHandle>(null);
  const dayCloseMenu = useRef<DayCloseHandle>(null);
  const automaticTriggerCompact = useRef<HTMLButtonElement>(null);
  async function assignRoute() {
    if (!(await assign(auto.on))) return;
    if (onMap) { if (map.view.drawer === "builder") map.open(null); map.show("routes"); }
    focusRelease();
  }
  /** An order waiting for a route: its card over the map, or the Pedidos column. */
  function showWaitingOrder(id: string) {
    if (onMap) { map.show("waiting"); map.setTapped(id); return; }
    setActiveTab("orders");
    window.requestAnimationFrame(() => document.getElementById("ops-panel-orders")?.scrollIntoView({ block: "start" }));
  }
  const routeActions: RouteActions = {
    onIssues: openIssues, onCommand: issueCommand, onDeadline: live ? undefined : setDeadlineTarget,
    onRelease: release, onRevokeRelease: revokeRelease, onCancelRoute: live ? askCancelRoute : undefined,
    onEdit: id => { edit(id); if (onMap) map.open("builder"); },
    onStoreStart: live ? askStoreStart : undefined, onStoreDeliver: live ? askStoreDeliver : undefined,
    onMarkReturned: live ? markRouteArrived : undefined,
    onCourierView: live ? undefined : (id) => { setCourierRouteId(id); courierDialog.current?.showModal(); },
    onChat: live ? chat.open : undefined, restaurantName: live ? restaurantName : undefined, estimates,
  };
  // The three panels are the same in both layouts: columns, or side tabs over the map.
  const ordersPanel = (
    <OrdersPanel
      state={state}
      now={now}
      onDeadline={live ? undefined : setDeadlineTarget}
      onCancelOrder={live ? askCancelOrder : undefined}
      onEditOrder={live ? openEditOrder : undefined}
      onRequeue={live ? (id) => void requeue(id) : undefined}
      onReturnToAuto={live && auto.on ? (ids) => void returnToAuto(ids) : undefined}
      restaurantName={live ? restaurantName : undefined}
      onDefaultPromise={live ? () => setDeadlineTarget("default") : undefined}
      pending={saving}
      selected={selected}
      editingId={editingId}
      onSelect={onMap ? map.select : setSelected}
      onPeek={live ? map.setPeek : undefined}
    />
  );
  const builderPanel = (
    <BuilderPanel
      state={state}
      selected={selected}
      editingId={editingId}
      courierId={courierId}
      onSuggest={live ? undefined : () => setSuggesting(true)}
      headingAction={live
        ? <button className="ops-automatic-trigger" disabled={!!editingId}
            title={editingId ? "Conclua ou cancele a edição da rota atual antes de pedir sugestões." : undefined}
            onClick={openSuggestions}>Sugerir rotas</button>
        : <button ref={automaticTrigger} className="ops-automatic-trigger" disabled={!!editingId}
            title={editingId?"Conclua ou cancele a edição da rota atual antes de usar a montagem automática.":undefined}
            onClick={()=>setAutomatic(true)}>Montagem automática</button>}
      live={!!live}
      mapBehind={onMap}
      legs={legs}
      estimate={chosenEstimate}
      nextBack={nextCourierBack}
      peek={map.peek}
      pending={saving}
      onCourier={setCourierId}
      onSelect={onMap ? map.select : setSelected}
      onAssign={() => void assignRoute()}
      onCancel={cancel}
    />
  );
  const couriersPanel = (
    <CouriersPanel state={state} now={now} routes={map.routes} returns={returns} estimates={estimates} managementHref={courierManagementHref}
      onReviewShift={live ? reviewShift : undefined} onMarkArrived={live ? markArrived : undefined} onMarkRouteArrived={live ? markRouteArrived : undefined} pending={saving}
      onPay={live ? () => payMenu.current?.open() : undefined}
      onDayClose={live ? () => dayCloseMenu.current?.open() : undefined}
      onOpenCourier={live ? (id, name) => setOpenCourier({ id, name }) : undefined}
      chat={live ? { unread: chatUnread, onOpen: chat.openList } : undefined} />
  );
  const suggestionsPanel = <SuggestionsPanel suggestions={suggestions} state={state} pending={saving} nextBack={nextCourierBack}
    lit={map.hover?.id} onLight={id => map.setPeek(id ? [id] : [])} onAssign={() => void assignSuggestedRoute()} onAdjust={adjustSuggested} onLimits={() => map.open(null)} />;
  const editingRoute = state.routes.find(route => route.id === editingId);
  const tappedOrder = map.orders.find(order => order.id === map.tapped);
  const tappedRole = tappedOrder && suggestions.guide?.role(tappedOrder.id);
  const layoutClass = `${mapScreen ? "is-map" : ""} ${onSuggestions ? "is-suggesting" : ""} ${onSuggestions && !onMap ? "is-bare" : ""}`;
  return (
    <main className={`operations ${layoutClass}`} data-drawer={(mapScreen && map.view.drawer) || undefined}>
      <header className="ops-header">
        {/* The real store goes back to its panel; the public demo to the start page. */}
        <Brand href={storeHref ? "/dashboard" : "/"} />
        <span className="ops-header-section">Central de despacho</span>
        {/* Desktop: the page's actions sit on the top line, reachable from every column. */}
        <div className="ops-header-actions">
          <button className="ops-primary ops-new-order" onClick={openNewOrder} aria-label="Novo pedido">
            <Icon name="plus" /> <span>Novo pedido</span>
          </button></div>
        {mapScreen && <MapFilters filters={map.view.filters} onToggle={map.toggleFilter} counts={{
          waiting: state.orders.filter(order => order.delivery === "WAITING").length, builder: routeOnMap.length, routes: map.routes.length }} />}
        <AlertsToolbar compact={mapScreen} count={pending.length + openMissing.length} onOpen={openIssues} onFollow={()=>followRoute()} toRelease={toRelease.length}
          enabled={alerts.enabled} activating={alerts.activating} onSound={alerts.toggleSound} message={alerts.message}
          chats={live ? { unread: chatUnread, onOpen: chat.openList } : undefined}/>
        <div className="ops-account">
          {/* Real store: everything about the account lives in the side menu, "Sair" included. */}
          {storeHref ? <>
            <StoreMenu restaurantName={restaurantName} email={email} storeHref={storeHref} reportsHref={reportsHref} integrationsHref={integrationsHref}
              adminHref={adminHref} feedbackStoreId={live?.restaurantId} courierManagementHref={courierManagementHref} signOut={accountAction}
              onPay={live ? () => payMenu.current?.open() : undefined}
              onDayClose={live ? () => dayCloseMenu.current?.open() : undefined}
              printer={live ? { enabled: printer.enabled, status: printer.status, onToggle: printer.setEnabled,
                auto: printer.auto, onAuto: printer.setAuto } : undefined}
              ifood={live ? { status: ifood.status, lastAt: ifood.lastAt } : undefined}
              layout={live ? { value: panelLayout, onChange: setPanelLayout } : undefined} />
          </> : <>
            <div>
              <strong>{restaurantName}</strong>
              {email && <small>{email}</small>}
            </div>
            {accountAction}
          </>}
          {preview && <span className="ops-preview-tag">PREVIEW</span>}
        </div>
        {/* The dialogs live here, outside any menu: the store menu and the Motoboys "⋯" both open them. */}
        {live && <CourierPay restaurantId={live.restaurantId} ref={payMenu} trigger={false} />}
        {live && <ChatDialog chat={chat} list={chatList} customers={customerChatList} />}
      </header>
      {mapUsed && <MapWorkspace layout={map} legs={legs} state={state} now={now} selected={routeOnMap} toRelease={toRelease.length}
        bare={!onMap} hidden={!mapScreen}
        suggestion={onSuggestions ? { title: "Sugestões de rota", panel: suggestionsPanel, guide: suggestions.guide, onPin: suggestions.pin } : undefined}
        pendingShifts={pendingShifts} routeActions={routeActions}
        panels={{ orders: ordersPanel, builder: builderPanel, couriers: couriersPanel }} />}
      <div className="ops-body">
        {/* The top line already says "Central de despacho": the page title stays for screen readers only. */}
        <h1 className="ops-visually-hidden">Central de operações</h1>
        {!onMap && <div className="ops-page-actions-compact">{live
          ? <button disabled={!!editingId} onClick={openSuggestions}>Sugerir rotas</button>
          : <button ref={automaticTriggerCompact} disabled={!!editingId}
              onClick={()=>setAutomatic(true)}>Montagem automática</button>}
          <button className="ops-primary" onClick={openNewOrder}><Icon name="plus" /> Novo pedido</button></div>}
        {live ? offline && (
          <div className="ops-demo-banner ops-offline-banner" role="status">
            <span><strong>Sem conexão.</strong> Mostrando os últimos dados; o painel tenta atualizar sozinho.</span>
          </div>
        ) : <div className="ops-demo-banner">
          <span>
            <strong>Demonstração com dados fictícios.</strong><span className="ops-demo-explanation"> Ações locais, sem
            persistência. Recarregar restaura o exemplo.</span>
          </span>
          {preview && (
            <label>
              Cenário
              <select
              ref={scenarioRef}
              value={scenario}
                onChange={(e) => onScenario(e.target.value as Scenario)}
              >
                <option value="demo">Operação de exemplo</option>
                <option value="worst">Textos longos</option>
                <option value="empty">Lista vazia</option>
                <option value="one">Um pedido</option>
                <option value="busy">Pico · 1.000 pedidos</option>
                {optimizationScenarios.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
                {automaticScenarios.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
                {issueScenarios.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          )}
        </div>}
        {/* iFood: an order that did not come in, or was cancelled with the courier already out. */}
        {live && ifood.alerts.length > 0 && (
          <div className="ops-demo-banner ops-offline-banner ops-ifood-banner" role="alert">
            <span>{ifood.alerts.map((text, index) => <span key={index} className="ops-ifood-alert">{text}</span>)}</span>
            <button type="button" onClick={ifood.dismiss}>Entendi</button>
          </div>
        )}
        {/* The other integrations: an order cancelled in its system with the courier already out. */}
        {live && integrations.alerts.length > 0 && (
          <div className="ops-demo-banner ops-offline-banner ops-ifood-banner" role="alert">
            <span>{integrations.alerts.map((text, index) => <span key={index} className="ops-ifood-alert">{text}</span>)}</span>
            <button type="button" onClick={integrations.dismiss}>Entendi</button>
          </div>
        )}
        {live && whatsApp.alert && (
          <div className="ops-demo-banner ops-offline-banner ops-ifood-banner" role="alert">
            <span>{whatsApp.alert}</span>
            {integrationsHref && <Link href={integrationsHref}>Conectar de novo</Link>}
            <button type="button" onClick={whatsApp.dismiss}>Entendi</button>
          </div>
        )}
        {/* A route waiting for its release holds a courier at the counter: impossible to miss, one click away. */}
        {toRelease.length>0&&<div className="ops-release-alert" role="region" aria-label="Retiradas para liberar">
          <span className="ops-release-alert-icon" aria-hidden="true">!</span>
          <p>
            <strong>{toRelease.length===1?"Rota esperando liberação":`${toRelease.length} rotas esperando liberação`}</strong>
            <span dir="auto">{toRelease.map(r=>`${r.reference} · ${state.couriers.find(c=>c.id===r.courierId)?.name??"motoboy"}`).join(" · ")}</span>
          </p>
          {onMap ? <>
            <button className="ops-link-button" onClick={() => map.focus(toRelease[0].id)}>Ver rota</button>
            <button className="ops-release-alert-open" disabled={saving} onClick={() => void release(toRelease[0].id)}>Liberar {toRelease[0].reference}</button>
          </> : <button className="ops-release-alert-open" onClick={()=>followRoute(toRelease[0].id)}>Abrir e liberar</button>}
        </div>}
        {/* A courier is free and orders are waiting: one click to the suggestions, never an automatic route. */}
        {/* Despacho automático on: the same notice says when the route will be built by itself. */}
        {autoNotice && !onSuggestions && <div className="ops-free-alert" role="region" aria-label="Despacho automático">
          <p>
            <strong dir="auto">{autoNotice.name} está livre</strong>
            <span role="status">{autoNotice.detail}</span>
          </p>
          <button className="ops-free-alert-open" onClick={openSuggestions}>Sugerir rotas</button>
        </div>}
        {freeNotice && !onSuggestions && !(onMap && selected.length > 0) && <div className="ops-free-alert" role="region" aria-label="Motoboy livre">
          <p>
            <strong dir="auto">{freeNotice.name} está livre</strong>
            <span>{freeNotice.waiting === 1 ? "1 pedido esperando com endereço no mapa" : `${freeNotice.waiting} pedidos esperando com endereço no mapa`}</span>
          </p>
          <button className="ops-free-alert-open" onClick={openSuggestions}>Sugerir rotas</button>
          <button className="ops-link-button" onClick={() =>
            setDismissedFree(previous => ({ ...previous, [freeNotice.courierId]: freeNotice.waiting }))}>Agora não</button>
        </div>}
        {/* An order read from a printed receipt: the store checks it (address on the map) before it is saved. */}
        {toCheck.length > 0 && <div className="ops-free-alert ops-printer-alert" role="region" aria-label="Pedidos da impressora">
          <span className="ops-printer-alert-icon" aria-hidden="true"><Icon name="printer" /></span>
          <p>
            <strong>{autoOn
              ? toCheck.length === 1 ? "Pedido da impressora para conferir" : `${toCheck.length} pedidos da impressora para conferir`
              : toCheck.length === 1 ? "Pedido chegou pela impressora" : `${toCheck.length} pedidos chegaram pela impressora`}</strong>
            <span dir="auto">{printedSummary(toCheck[0])}</span>
            {autoOn && <span>Não cadastrei sozinho: {printedAuto.reviews[toCheck[0].id]}.</span>}
          </p>
          <button className="ops-free-alert-open" onClick={() => openPrinted(toCheck[0].id)}>Conferir e cadastrar</button>
          <button className="ops-link-button" onClick={() => void printer.take(toCheck[0].id)}>Descartar</button>
        </div>}
        {preview&&scenario.startsWith("issues-")&&<IssueDemoControls state={state} onCommand={courierCommand}/>}
        <NewIssueBanner issues={alerts.alerts} state={state} now={now} onDismiss={ids=>{
          dismissAlerts(ids);window.requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(".ops-alert-count")?.focus());
        }} onOpen={openIssues} onFollow={followRoute}/>
        {alerts.alerts.length === 0 && <MissingItemsBanner reports={missingBanner}
          onOpen={() => { setDismissedMissing(ids => [...ids, ...missingBanner.map(report => report.id)]); openIssues(); }}
          onDismiss={ids => setDismissedMissing(current => [...current, ...ids])} />}
        {live && <DayCloseCenter live={live} state={state} now={now} ref={dayCloseMenu} ask={setConfirmation} ring={ping}
          quiet={alerts.alerts.length > 0 || missingBanner.length > 0} onShowOrder={showWaitingOrder} />}
        <div
          className={`ops-notice ${notice ? "has-notice" : ""}`}
          role="status"
          aria-live="polite"
        >
          {/* Over the map each notice leaves by itself (the key starts its time again). */}
          {(mapScreen ? notice && <span key={noticeCount}>{notice}</span> : notice) ||
            "Selecione pedidos para montar uma rota. A loja libera a retirada; só o motoboy inicia."}
        </div>
        {mapScreen && tappedOrder && <TappedOrder order={tappedOrder} why={tappedRole?.why} action={tappedRole?.action}
          selected={routeOnMap.includes(tappedOrder.id)} onClose={() => map.setTapped(null)}
          onToggle={() => { if (!onSuggestions) map.toggleOrder(tappedOrder.id); else { map.setTapped(null); suggestions.pin(tappedOrder.id); } }} />}
        {onMap ? <>
          {!tappedOrder && map.view.drawer !== "builder" && (editingRoute
            ? <EditingBar reference={editingRoute.reference} count={selected.length} onOpen={() => map.open("builder")} />
            : selected.length > 0 && !map.view.routeId && (map.view.drawer === null || map.view.drawer === "orders") &&
              <SelectionBar state={state} count={selected.length} estimate={chosenEstimate} courierId={courierId} pending={saving} nextBack={nextCourierBack}
                onCourier={setCourierId} onAssign={() => void assignRoute()} onClear={cancel} />)}
        </> : <>
        <nav
          className="ops-mobile-tabs"
          role="tablist"
          aria-label="Áreas da operação"
        >
          {tabs.map((tab, i) => (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              role="tab"
              id={`ops-tab-${tab.id}`}
              aria-controls={`ops-panel-${tab.id}`}
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onKeyDown={(e) => tabKey(e, i)}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
              {tab.id === "builder" && selected.length > 0 && (
                <span className="ops-tab-count">{selected.length}</span>
              )}
              {tab.id === "couriers" && pendingShifts > 0 && (<>
                {" "}
                <span className="ops-tab-count" aria-label={plural(pendingShifts, "turno pendente", "turnos pendentes")}>
                  {pendingShifts}
                </span>
              </>)}
            </button>
          ))}
        </nav>
        <div className="ops-workspace">
          <section
            id="ops-panel-orders"
            role="tabpanel"
            className={`ops-panel ${activeTab === "orders" ? "is-active" : ""}`}
            aria-labelledby="ops-tab-orders"
          >
            {ordersPanel}
          </section>
          <section
            id="ops-panel-builder"
            role="tabpanel"
            className={`ops-panel ${activeTab === "builder" ? "is-active" : ""}`}
            aria-labelledby="ops-tab-builder"
          >
            {builderPanel}
          </section>
          <section
            id="ops-panel-couriers"
            role="tabpanel"
            className={`ops-panel ${activeTab === "couriers" ? "is-active" : ""}`}
            aria-labelledby="ops-tab-couriers"
          >
            {couriersPanel}
          </section>
        </div>
        <footer className="ops-footer">
          <span>RpmDelivery · Operação em movimento.</span>
          <span>{live ? "Atualiza sozinho a cada 5 segundos" : "Protótipo de despacho • sem conexão operacional ao banco"}</span>
        </footer>
        </>}
      </div>
      <NewOrderDialog dialogRef={newDialog} now={now} defaultPromiseMinutes={state.defaultPromiseMinutes} live={!!live}
        onAdd={async order => { const saved = await add(order); if (saved && onMap) map.show("waiting"); return saved; }}
        restaurantId={live?.restaurantId} incoming={live ? incoming : null}
        onIncomingSaved={id => { setIncoming(null); void printer.take(id); }} />
      {live && <ConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />}
      {live && <CourierCardDialog shiftId={openCourier?.id ?? null} name={openCourier?.name ?? ""}
        onClose={() => setOpenCourier(null)}
        chat={openCourier ? { unread: chatUnreadBy[openCourier.id] ?? 0, onOpen: chat.open } : undefined} />}
      {live && <EditOrderDialog dialogRef={editDialog} order={state.orders.find(o => o.id === editingOrder)} now={now}
        defaultPromiseMinutes={state.defaultPromiseMinutes} onSave={editOrder} onClose={() => setEditingOrder(undefined)} />}
      {automatic&&<AutomaticDialog state={state} scenario={scenario} now={now} onAccept={acceptAutomatic}
        onClose={accepted=>{setAutomatic(false);if(accepted)focusRelease();
          // Phones show the copy above the tabs; desktops the one in the Montagem heading.
          else (automaticTriggerCompact.current?.offsetParent?automaticTriggerCompact:automaticTrigger).current?.focus();}}/>}
      {suggesting && <OptimizationDialog state={state} selected={selected} editingId={editingId} scenario={scenario}
        now={now} onApply={setSelected} onClose={()=>setSuggesting(false)} />}
      <DeadlineDialog dialogRef={deadlineDialog} state={state} target={deadlineTarget} onSave={saveDeadline}
        onClose={() => setDeadlineTarget(undefined)} live={!!live} />
      {!live && <CourierDialog
        now={now}
        dialogRef={courierDialog}
        state={state}
        routeId={courierRouteId}
        onCommand={courierCommand}
        onCompletedClose={followRoute}
      />}
      {/* The map layout has the routes in a side tab instead. */}
      {!onMap && <RouteTracker legs={legs} dialogRef={trackerDialog} state={state} now={now} open={trackerOpen}
        onClose={() => {setTrackerOpen(false);setHighlightedRoute(undefined);}} highlightedRoute={highlightedRoute} showMap={!!live} {...routeActions} />}
      <IssueCenter dialogRef={issueDialog} state={state} now={now} onCommand={issueCommand} onFollow={followRoute} live={!!live}
        missing={live ? { reports: missingReports ?? [], actions: missingActions } : undefined}/>
    </main>
  );
}
