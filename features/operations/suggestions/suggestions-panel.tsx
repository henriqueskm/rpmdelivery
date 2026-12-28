import Link from "next/link";
import { useEffect, useRef } from "react";
import type { SuggestedStop } from "../../route-planning/grouping";
import { lateText, metersText, minutes, reasonText, splitText } from "../live/route-suggestions-text";
import { plural, type DemoState } from "../model";
import { Empty } from "../ui";
import type { SuggestedRoute } from "./suggested-routes";
import type { Suggested } from "./suggestions-data";
import { usePhone } from "./use-phone";
import type { Suggestions } from "./use-suggestions";

type Orders = Map<string, DemoState["orders"][number]>;
/** The order under the mouse, here or on the map: its line and its pin stand out together. */
type Linked = { lit?: string; onLight: (id: string | null) => void };

/**
 * "Sugestões de rota", beside the map: each route with who takes it, how long and how far, and the open one
 * with why every order is in it. Assigning goes to the next route; nothing is saved before that.
 */
export function SuggestionsPanel({ suggestions, state, lit, nextBack, pending, onLight, onAssign, onAdjust, onLimits }: Linked & {
  suggestions: Suggestions; state: DemoState; pending: boolean;
  /** Nobody free: "Diego volta em ~4 min." */
  nextBack: string | null;
  onAssign: () => void;
  /** Takes the open route to the Montagem, to be changed by hand. */
  onAdjust: () => void;
  /** Off to change the limits: these suggestions no longer count. */
  onLimits: () => void;
}) {
  const { data, plan, route, line, couriers, help } = suggestions;
  const phone = usePhone();
  const scroll = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (help) scroll.current?.scrollTo({ top: 0 }); }, [help]);
  const openId = route?.id;
  useEffect(() => {
    if (openId) document.getElementById(`ops-suggested-${openId}`)?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [openId]);

  const orders: Orders = new Map(state.orders.map(order => [order.id, order]));
  const unplaced = state.orders.filter(order => order.delivery === "WAITING" && !order.location);
  const courierOf = (item: SuggestedRoute) => line.find(courier => courier.id === couriers.get(item.id));
  const light = { lit, onLight };
  const list = (item: SuggestedRoute) => <Stops route={item} orders={orders} onRemove={suggestions.remove} {...light} />;
  return <>
    <div className="ops-panel-heading ops-suggested-heading">
      <h2 ref={title} tabIndex={-1}>Sugestões de rota</h2>
      {data && <button type="button" className="ops-suggested-help-button" aria-expanded={help} aria-controls="ops-suggested-rules"
        aria-label="Como as rotas são montadas" title="Como as rotas são montadas" onClick={suggestions.toggleHelp}><span>?</span></button>}
    </div>
    <div ref={scroll} className="ops-panel-scroll ops-suggested" tabIndex={0} aria-label="Rotas sugeridas">
      {suggestions.status === "loading" && <p className="ops-suggested-line" role="status">Calculando tempos pelas ruas…</p>}
      {suggestions.status === "no-store" && <p className="ops-suggested-warning" role="status">
        Para sugerir rotas, a loja precisa do endereço confirmado no mapa. Ajuste em Dados da loja.</p>}
      {data && plan && <>
        {help && <Rules data={data} onLimits={onLimits} />}
        {data.streets === "none" && <p className="ops-suggested-warning" role="note">
          Sem os tempos das ruas agora: tempos estimados pela distância. Confira antes de atribuir.</p>}
        {suggestions.arrived > 0 && <p className="ops-suggested-line" role="status">
          {plural(suggestions.arrived, "pedido novo chegou", "pedidos novos chegaram")}
          <button type="button" onClick={suggestions.refresh}>Atualizar</button></p>}
        {plan.routes.length > line.length && <p className="ops-suggested-line">
          {plural(plan.routes.length, "rota", "rotas")} {line.length ? `para ${plural(line.length, "motoboy livre", "motoboys livres")}`
            : `esperando um motoboy ficar livre${nextBack ? `. ${nextBack}` : ""}`}</p>}

        {phone && plan.routes.length > 0 && <div className="ops-suggested-chips" role="group" aria-label="Escolher a rota">
          {plan.routes.map(item => <button key={item.id} id={`ops-suggested-${item.id}`} type="button" aria-pressed={item === route}
            onClick={() => suggestions.open(item.id)}>
            <b>Rota {item.number}{item.lateCount > 0 && <i aria-label={lateCountText(item)}>!</i>}</b>
            <span>{item.stops.length} ped. · {minutes(item.durationSeconds)} min</span></button>)}
        </div>}
        {phone && route && <>
          <p className="ops-suggested-summary"><strong dir="auto">{courierOf(route)?.name ?? "Sem motoboy livre"}</strong> · {sizeText(route)}
            {route.lateCount > 0 && <> · <em>{lateCountText(route)}</em></>}</p>
          {list(route)}
          <button type="button" className="ops-link-button ops-suggested-adjust" onClick={onAdjust}>Ajustar na montagem</button>
        </>}
        {!phone && plan.routes.map(item => <article key={item.id} className={`ops-suggested-route ${item === route ? "is-open" : ""}`} aria-label={`Rota ${item.number}`}>
          <button type="button" id={`ops-suggested-${item.id}`} className="ops-suggested-top" aria-expanded={item === route} onClick={() => suggestions.open(item.id)}>
            <span><b>Rota {item.number}</b> <span dir="auto">{courierOf(item)?.name ?? "Sem motoboy livre"}</span></span>
            <strong>{minutes(item.durationSeconds)} min</strong>
            <small>{sizeText(item)}</small>
            {item.lateCount > 0 && <em>{lateCountText(item)}</em>}
          </button>
          {item === route && list(item)}
        </article>)}

        {!plan.routes.length && <Empty title={plan.removed.length || unplaced.length ? "Nenhuma rota sugerida" : "Tudo atribuído"}>
          {plan.removed.length || unplaced.length ? "Os pedidos abaixo continuam aguardando." : "Nenhum pedido aguardando despacho."}</Empty>}
        {!plan.routes.length && plan.removed.length > 0 && <p className="ops-suggested-line">
          <button type="button" onClick={suggestions.refresh}>Sugerir de novo</button></p>}
        {plan.removed.length > 0 && <TakenOut ids={plan.removed} orders={orders} route={route} onAdd={suggestions.add} {...light} />}
        {unplaced.length > 0 && <p className="ops-suggested-warning">
          {plural(unplaced.length, "pedido ficou de fora", "pedidos ficaram de fora")} por não ter o endereço confirmado no
          mapa: {unplaced.map(order => `#${order.reference}`).join(", ")}. Edite o pedido escolhendo o endereço na busca, ou monte a rota manualmente.</p>}
      </>}
    </div>
    {route && <div className="ops-suggested-foot">
      <div>
        <label htmlFor="ops-suggested-courier" className={phone ? "ops-visually-hidden" : undefined}>Motoboy da rota {route.number}</label>
        {!phone && <button type="button" className="ops-link-button" onClick={onAdjust}>Ajustar na montagem</button>}
      </div>
      <select id="ops-suggested-courier" value={courierOf(route)?.id ?? ""} disabled={!line.length} onChange={event => suggestions.choose(event.target.value)}>
        {!courierOf(route) && <option value="">{line.length ? "Escolha o motoboy" : "Nenhum livre agora"}</option>}
        {line.map((courier, index) => <option key={courier.id} value={courier.id}>{courier.name}{index === 0 ? " · 1º da fila" : ""}</option>)}
      </select>
      <button type="button" className="ops-primary" disabled={!courierOf(route) || pending} onClick={onAssign}>Atribuir rota</button>
    </div>}
  </>;
}

const sizeText = (route: SuggestedRoute) => `${plural(route.stops.length, "entrega", "entregas")} · ${metersText(route.distanceMeters)}`;
const lateCountText = (route: SuggestedRoute) => route.lateCount === 1 ? "1 pode atrasar" : `${route.lateCount} podem atrasar`;

function Rules({ data: { limits, streets }, onLimits }: { data: Suggested; onLimits: () => void }) {
  return <div id="ops-suggested-rules" className="ops-suggested-rules" role="note">
    <ul>
      <li>Cada rota começa pelo pedido mais urgente.</li>
      <li>Junta primeiro quem é do mesmo endereço, depois da mesma rua, do mesmo bairro e de bairro vizinho
        (até {metersText(limits.neighborMeters)}). Por último, quem fica no caminho (até {Math.round(limits.maxDetourSeconds / 60)} min a mais).</li>
      <li>Não junta se for atrasar outro pedido. Vão até {plural(limits.maxStops, "entrega", "entregas")} por rota.</li>
      <li>Minutos e km já contam a volta para a loja, sem trânsito.{streets === "partial" && " Alguns tempos ainda são estimados pela distância."}</li>
    </ul>
    {limits.canEdit && <Link href="/loja" scroll={false} onClick={onLimits}>Ajustar limites em Dados da loja</Link>}
  </div>;
}

function OrderName({ order }: { order: DemoState["orders"][number] }) {
  return <><b>#{order.reference}</b> <span dir="auto">{order.customer}</span>
    {order.neighborhood && <span className="ops-suggested-place" dir="auto"> · {order.neighborhood}</span>}</>;
}

function Stops({ route, orders, lit, onLight, onRemove }: Linked & { route: SuggestedRoute; orders: Orders; onRemove: (id: string) => void }) {
  const why = (stop: SuggestedStop) => <>
    <span className={`ops-suggested-why ${stop.reason ? "" : "is-base"}`}>{reasonText(stop)}</span>
    {stop.lateSeconds > 0 && <span className="ops-suggested-why is-late">{lateText(stop.lateSeconds)}</span>}
  </>;
  return <>
    {route.split && <p className="ops-suggested-split">{splitText(route.split)}</p>}
    <ol className="ops-suggested-stops" aria-label={`Entregas da rota ${route.number}`}>
      {route.stops.map((stop, index) => {
        const order = orders.get(stop.id);
        return order && <li key={stop.id} data-lit={lit === stop.id || undefined}
          onPointerEnter={() => onLight(stop.id)} onPointerLeave={() => onLight(null)}>
          <span className="ops-stop-number">{index + 1}</span>
          <div><p><OrderName order={order} /></p>{why(stop)}</div>
          <button type="button" aria-label={`Tirar #${order.reference} da rota ${route.number}`} title="Tirar da rota"
            onClick={() => { onLight(null); onRemove(stop.id); }}>×</button>
        </li>;
      })}
    </ol>
  </>;
}

function TakenOut({ ids, orders, route, lit, onLight, onAdd }: Linked & {
  ids: string[]; orders: Orders; route?: SuggestedRoute; onAdd: (id: string) => void;
}) {
  return <section aria-labelledby="ops-suggested-out">
    <h3 id="ops-suggested-out">Tirados das rotas</h3>
    <ul className="ops-suggested-out">{ids.map(id => {
      const order = orders.get(id);
      return order && <li key={id} data-lit={lit === id || undefined} onPointerEnter={() => onLight(id)} onPointerLeave={() => onLight(null)}>
        <p><OrderName order={order} /></p>
        {route && <button type="button" onClick={() => { onLight(null); onAdd(id); }} aria-label={`Pôr #${order.reference} na rota ${route.number}`}>Pôr na rota {route.number}</button>}
      </li>;
    })}</ul>
  </section>;
}
