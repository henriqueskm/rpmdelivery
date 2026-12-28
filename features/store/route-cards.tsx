"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { HelpTitle } from "@/components/help";
import { NumberInput, SettingRow } from "@/components/settings-list";
import { SavedSwitch } from "@/components/switch";
import { getSupabase } from "@/lib/supabase/client";
import { DayCloseSetting } from "@/features/day-close/day-close-setting";
import { kmText, kmToMeters, useRouteSettings, useSave, whole, type Outcome, type RouteSettings } from "./route-settings";

export type CardProps = { restaurantId: string; settings: RouteSettings; onSaved: (saved: RouteSettings) => void };

/** On Dados da loja: when the day closes, how the panel builds the routes, and what the courier asks for at the door. */
export function RouteCards({ restaurantId }: { restaurantId: string }) {
  const { load, onSaved, retry } = useRouteSettings(restaurantId);
  if (load.status === "loading") return null;
  if (load.status === "error")
    return <div className="notice error invite-section" role="alert">
      Não foi possível carregar os ajustes das rotas e da entrega.{" "}
      <button type="button" className="text-button" onClick={retry}>Tentar de novo</button>
    </div>;
  const props = { restaurantId, settings: load.settings, onSaved };
  return <>
    {load.settings.dayClose && <section aria-labelledby="store-day">
      <h2 id="store-day" className="group-title">Fim do dia</h2>
      <div className="setting-list"><DayCloseSetting {...props} close={load.settings.dayClose} /></div>
    </section>}
    <section aria-labelledby="store-routes">
      <HelpTitle id="store-routes" title="Montagem das rotas"
        help="Vale para o botão “Sugerir rotas” do painel e para o despacho automático. Pedidos do mesmo endereço sempre vão juntos, e nenhum pedido entra numa rota se fizer outro atrasar." />
      <div className="setting-list">
        {load.settings.autoDispatch && <AutoDispatch {...props} auto={load.settings.autoDispatch} />}
        <Limits {...props} />
      </div>
    </section>
    {load.settings.deliveryCode !== null && <section aria-labelledby="store-delivery">
      <h2 id="store-delivery" className="group-title">Na entrega</h2>
      <div className="setting-list"><DeliveryCode {...props} on={load.settings.deliveryCode} /></div>
    </section>}
  </>;
}

export function Result({ outcome }: { outcome: Outcome }) {
  return outcome && <p className="setting-message" data-error={outcome.error || undefined} role={outcome.error ? "alert" : "status"}>{outcome.text}</p>;
}

export function SaveBar({ children }: { children: ReactNode }) {
  return <div className="setting-save">{children}</div>;
}

/** The panel builds the route by itself for the courier first in line, after the wait to group orders. */
function AutoDispatch({ restaurantId, settings, auto, onSaved }: CardProps & { auto: { on: boolean; holdMinutes: number } }) {
  const [hold, setHold] = useState(String(auto.holdMinutes));
  const { pending, outcome, clear, save } = useSave(onSaved);
  const value = whole(hold, 2);
  const valid = value >= 0 && value <= 30;
  const changed = hold !== String(auto.holdMinutes);

  const send = (on: boolean, minutes: number) => save(
    () => getSupabase().rpc("set_auto_dispatch", { p_restaurant_id: restaurantId, p_on: on, p_hold_minutes: minutes }),
    saved => saved.autoDispatch?.on ? "Despacho automático ligado. O painel aberto passa a montar as rotas em até 1 minuto."
      : "Despacho automático desligado. As rotas voltam a ser montadas só por você.");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (valid && settings.canEdit) void send(auto.on, value).then(saved => { if (saved?.autoDispatch) setHold(String(saved.autoDispatch.holdMinutes)); });
  }
  return <form onSubmit={submit} aria-label="Despacho automático" aria-busy={pending}>
    <SettingRow name="Despacho automático" id="auto-dispatch"
      note="Só funciona com o painel aberto."
      help="A rota do primeiro motoboy da fila, já na loja, é montada sozinha, como no “Sugerir rotas”. Ela continua esperando você liberar a retirada. Um pedido novo que vai junto entra numa rota ainda não liberada, sem atrasar os outros. Pedidos sem endereço no mapa ficam para você montar.">
      <SavedSwitch id="auto-dispatch" checked={auto.on} disabled={!settings.canEdit} save={on => send(on, auto.holdMinutes)} />
    </SettingRow>
    {auto.on && <SettingRow sub name="Esperar para juntar pedidos" id="auto-dispatch-hold" error={!valid && "De 0 a 30 minutos."}
      help="Contados do pedido mais antigo esperando. Não espera quando um pedido está a 10 minutos do prazo ou quando a rota já enche.">
      <NumberInput id="auto-dispatch-hold" name="hold" unit="min" inputMode="numeric" maxLength={2} autoComplete="off" value={hold}
        disabled={pending || !settings.canEdit} invalid={!valid} onChange={event => { clear(); setHold(event.target.value.replace(/\D/g, "")); }} />
    </SettingRow>}
    {auto.on && changed && <SaveBar><button className="button primary" type="submit" disabled={!valid || pending}>{pending ? "Salvando…" : "Salvar espera"}</button></SaveBar>}
    <Result outcome={outcome} />
  </form>;
}

/** What "Sugerir rotas" in the panel follows. */
function Limits({ restaurantId, settings, onSaved }: CardProps) {
  const { limits } = settings;
  const saved = { stops: String(limits.maxStops), detour: String(limits.maxDetourMinutes), neighbor: kmText(limits.neighborMeters) };
  const [typed, setTyped] = useState(saved);
  const { pending, outcome, clear, save } = useSave(onSaved);
  const stops = whole(typed.stops, 1), detour = whole(typed.detour, 2), neighbor = kmToMeters(typed.neighbor);
  const stopsValid = stops >= 1 && stops <= 8, detourValid = detour >= 0 && detour <= 60;
  const valid = stopsValid && detourValid && neighbor !== null;
  const changed = typed.stops !== saved.stops || typed.detour !== saved.detour || typed.neighbor !== saved.neighbor;
  const type = (change: Partial<typeof typed>) => { clear(); setTyped(current => ({ ...current, ...change })); };
  const common = { autoComplete: "off", disabled: pending || !settings.canEdit };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings.canEdit || !valid) return;
    const done = await save(() => getSupabase().rpc("set_route_settings", {
      p_restaurant_id: restaurantId, p_max_stops: stops, p_max_detour_minutes: detour, p_neighbor_meters: neighbor,
    }), () => "Limites salvos. Valem na próxima rota sugerida.");
    if (done) setTyped({ stops: String(done.limits.maxStops), detour: String(done.limits.maxDetourMinutes), neighbor: kmText(done.limits.neighborMeters) });
  }
  return <form className="store-limits" onSubmit={submit} aria-label="Limites das rotas" aria-busy={pending}>
    <SettingRow name="Entregas por rota" id="route-max-stops" error={!stopsValid && "De 1 a 8 entregas."}>
      <NumberInput {...common} id="route-max-stops" name="maxStops" unit="máx." inputMode="numeric" maxLength={1} value={typed.stops}
        invalid={!stopsValid} onChange={event => type({ stops: event.target.value.replace(/\D/g, "") })} />
    </SettingRow>
    <SettingRow name="Desvio máximo no caminho" id="route-max-detour" error={!detourValid && "De 0 a 60 minutos."}
      help="Quanto o motoboy pode rodar a mais para levar um pedido junto.">
      <NumberInput {...common} id="route-max-detour" name="maxDetour" unit="min" inputMode="numeric" maxLength={2} value={typed.detour}
        invalid={!detourValid} onChange={event => type({ detour: event.target.value.replace(/\D/g, "") })} />
    </SettingRow>
    <SettingRow name="Bairros vizinhos até" id="route-neighbor" error={neighbor === null && "De 0 a 10 km."}
      help="Distância entre as entregas para dois bairros contarem como vizinhos.">
      <NumberInput {...common} id="route-neighbor" name="neighbor" unit="km" inputMode="decimal" maxLength={5} value={typed.neighbor}
        invalid={neighbor === null} onChange={event => type({ neighbor: event.target.value })} />
    </SettingRow>
    {changed && <SaveBar><button className="button primary" type="submit" disabled={!valid || pending}>{pending ? "Salvando…" : "Salvar limites"}</button></SaveBar>}
    <Result outcome={outcome} />
  </form>;
}

/**
 * Outside iFood, the courier asks the customer for the last 4 digits of their phone to finish the delivery,
 * so the store can stop handing over the paper slip. Off by default.
 */
function DeliveryCode({ restaurantId, settings, on, onSaved }: CardProps & { on: boolean }) {
  const { pending, outcome, save } = useSave(onSaved);
  return <div role="group" aria-label="Código na entrega" aria-busy={pending}>
    <SettingRow name="Pedir código na entrega" id="delivery-code"
      note="O motoboy precisa do app 1.0.17 ou mais novo. Num app antigo, só a loja marca a entrega, pelo painel."
      help="Para concluir, o motoboy pede ao cliente os 4 últimos números do telefone dele. Assim a loja não precisa mais entregar a notinha, e o motoboy não vê o telefone. Vale para pedidos com o celular do cliente que não são do iFood, que já tem o código dele. A página de acompanhamento avisa o cliente. Depois de 10 códigos errados o motoboy não tenta mais: ele avisa que não conseguiu entregar ou liga para a loja, que ainda pode marcar “Entregue” no painel.">
      <SavedSwitch id="delivery-code" checked={on} disabled={!settings.canEdit}
        save={next => save(() => getSupabase().rpc("set_delivery_code_required", { p_restaurant_id: restaurantId, p_on: next }),
          saved => saved.deliveryCode ? "Código na entrega ligado. Vale também para as entregas que já estão na rua."
            : "Código na entrega desligado. O motoboy volta a concluir só deslizando “Entregue”.")} />
    </SettingRow>
    <Result outcome={outcome} />
  </div>;
}
