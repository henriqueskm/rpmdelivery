"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FormField } from "@/components/form-field";
import { getSupabase } from "@/lib/supabase/client";

type RouteSettings = { maxStops: number; maxDetourMinutes: number; neighborMeters: number; canEdit: boolean };

const parse = (value: unknown): RouteSettings | null => {
  const v = value as Record<string, unknown> | null;
  return v && Number.isInteger(v.maxStops) && Number.isInteger(v.maxDetourMinutes) && Number.isInteger(v.neighborMeters)
    ? { maxStops: v.maxStops as number, maxDetourMinutes: v.maxDetourMinutes as number,
      neighborMeters: v.neighborMeters as number, canEdit: v.canEdit === true } : null;
};
/** "2", "1,5", "0.8" km → meters; null outside 0–10 km. */
export function kmToMeters(text: string): number | null {
  if (!/^\d{1,2}([.,]\d{1,2})?$/.test(text.trim())) return null;
  const meters = Math.round(Number(text.trim().replace(",", ".")) * 1000);
  return meters <= 10_000 ? meters : null;
}
const kmText = (meters: number) => (meters / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

type AutoDispatch = { on: boolean; holdMinutes: number; canEdit: boolean };
const parseAuto = (value: unknown): AutoDispatch | null => {
  const v = value as Record<string, unknown> | null;
  return v && typeof v.autoDispatch === "boolean" && Number.isInteger(v.autoDispatchHoldMinutes)
    ? { on: v.autoDispatch, holdMinutes: v.autoDispatchHoldMinutes as number, canEdit: v.canEdit === true } : null;
};

/**
 * "Despacho automático" on Dados da loja: the panel builds the route by itself for the courier first
 * in line, after the wait to group orders. Off by default; owner or manager.
 */
export function AutoDispatchCard({ restaurantId }: { restaurantId: string }) {
  const [settings, setSettings] = useState<AutoDispatch | null>(null);
  const [on, setOn] = useState(false), [hold, setHold] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    let active = true;
    void getSupabase().rpc("get_route_settings", { p_restaurant_id: restaurantId }).then(({ data, error }) => {
      if (!active) return;
      const loaded = error ? null : parseAuto(data);
      if (!loaded) { setMessage({ text: "Não foi possível carregar o despacho automático.", error: true }); return; }
      setSettings(loaded); setOn(loaded.on); setHold(String(loaded.holdMinutes));
    });
    return () => { active = false; };
  }, [restaurantId]);

  const holdValue = /^\d{1,2}$/.test(hold) ? Number(hold) : NaN;
  const valid = holdValue >= 0 && holdValue <= 30;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings?.canEdit || !valid || saving.current) return;
    saving.current = true; setPending(true); setMessage(null);
    const { data, error } = await getSupabase().rpc("set_auto_dispatch", {
      p_restaurant_id: restaurantId, p_on: on, p_hold_minutes: holdValue,
    });
    saving.current = false; setPending(false);
    const saved = error ? null : parseAuto(data);
    if (!saved) { setMessage({ text: "Não foi possível salvar. Tente de novo.", error: true }); return; }
    setSettings(saved);
    setMessage({ text: saved.on ? "Despacho automático ligado. O painel aberto passa a montar as rotas em até 1 minuto."
      : "Despacho automático desligado. As rotas voltam a ser montadas só por você.", error: false });
  }

  if (!settings) return message
    ? <p className="notice error invite-section" role="alert">{message.text}</p> : null;
  return <form className="invite-card store-form" onSubmit={save} aria-label="Despacho automático" aria-busy={pending}>
    <h2>Despacho automático</h2>
    <p>Com o painel aberto, a rota do primeiro motoboy da fila (já na loja) é montada sozinha, como no “Sugerir rotas”.
      Ela continua esperando você liberar a retirada. Um pedido novo que vai junto entra numa rota ainda não liberada,
      sem atrasar os outros. Pedidos sem endereço no mapa ficam para você montar.</p>
    {!settings.canEdit && <p className="notice" role="note">Somente o dono ou um gerente da loja liga ou desliga.</p>}
    <fieldset disabled={pending || !settings.canEdit} onInput={() => setMessage(null)}>
      <label className="store-check">
        <input type="checkbox" name="autoDispatch" checked={on} onChange={event => setOn(event.target.checked)} />
        Montar as rotas sozinho
      </label>
      <FormField label="Esperar para juntar pedidos (minutos)" id="auto-dispatch-hold" name="hold" inputMode="numeric" maxLength={2}
        value={hold} onChange={event => setHold(event.target.value.replace(/\D/g, ""))} aria-invalid={!valid}
        hint="Contados do pedido mais antigo esperando. Não espera quando um pedido está a 10 min do prazo ou a rota já enche. De 0 a 30." />
      <button className="button primary" type="submit" disabled={!valid}>{pending ? "Salvando…" : "Salvar"}</button>
    </fieldset>
    {message && <p className={`notice ${message.error ? "error" : ""} invite-message`} role={message.error ? "alert" : "status"}>{message.text}</p>}
  </form>;
}

type DeliveryCode = { on: boolean; canEdit: boolean };
const parseCode = (value: unknown): DeliveryCode | null => {
  const v = value as Record<string, unknown> | null;
  return v && typeof v.deliveryCodeRequired === "boolean" ? { on: v.deliveryCodeRequired, canEdit: v.canEdit === true } : null;
};

/**
 * "Código na entrega" on Dados da loja: outside iFood, the courier asks the customer for the last 4 digits
 * of their phone to finish the delivery, so the store can stop handing over the paper slip. Off by default.
 */
export function DeliveryCodeCard({ restaurantId }: { restaurantId: string }) {
  const [settings, setSettings] = useState<DeliveryCode | null>(null);
  const [on, setOn] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    let active = true;
    void getSupabase().rpc("get_route_settings", { p_restaurant_id: restaurantId }).then(({ data, error }) => {
      if (!active) return;
      const loaded = error ? null : parseCode(data);
      if (!loaded) { setMessage({ text: "Não foi possível carregar o código na entrega.", error: true }); return; }
      setSettings(loaded); setOn(loaded.on);
    });
    return () => { active = false; };
  }, [restaurantId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings?.canEdit || saving.current) return;
    saving.current = true; setPending(true); setMessage(null);
    const { data, error } = await getSupabase().rpc("set_delivery_code_required", { p_restaurant_id: restaurantId, p_on: on });
    saving.current = false; setPending(false);
    const saved = error ? null : parseCode(data);
    if (!saved) { setMessage({ text: "Não foi possível salvar. Tente de novo.", error: true }); return; }
    setSettings(saved);
    setMessage({ text: saved.on ? "Código na entrega ligado. Vale também para as entregas que já estão na rua."
      : "Código na entrega desligado. O motoboy volta a concluir só deslizando “Entregue”.", error: false });
  }

  if (!settings) return message
    ? <p className="notice error invite-section" role="alert">{message.text}</p> : null;
  return <form className="invite-card store-form" onSubmit={save} aria-label="Código na entrega" aria-busy={pending}>
    <h2>Código na entrega</h2>
    <p>Para concluir a entrega, o motoboy pede ao cliente os 4 últimos números do telefone dele. Assim a loja não precisa
      mais entregar a notinha, e o motoboy não vê o telefone do cliente. Vale para pedidos com o celular do cliente que não
      são do iFood (o iFood já tem o código dele). A página de acompanhamento avisa o cliente.</p>
    <p>Depois de 10 códigos errados, o motoboy não consegue mais tentar: ele avisa que não conseguiu entregar ou liga
      para a loja, e a loja ainda pode marcar “Entregue” no painel.</p>
    <p className="notice" role="note">O motoboy precisa do app 1.0.17 ou mais novo. Num app antigo, a entrega com código só
      pode ser marcada pela loja no painel.</p>
    {!settings.canEdit && <p className="notice" role="note">Somente o dono ou um gerente da loja liga ou desliga.</p>}
    <fieldset disabled={pending || !settings.canEdit} onInput={() => setMessage(null)}>
      <label className="store-check">
        <input type="checkbox" name="deliveryCode" checked={on} onChange={event => setOn(event.target.checked)} />
        Pedir código na entrega
      </label>
      <button className="button primary" type="submit">{pending ? "Salvando…" : "Salvar"}</button>
    </fieldset>
    {message && <p className={`notice ${message.error ? "error" : ""} invite-message`} role={message.error ? "alert" : "status"}>{message.text}</p>}
  </form>;
}

/** "Montagem automática" limits on Dados da loja: what "Sugerir rotas" in the panel follows. */
export function RouteSettingsCard({ restaurantId }: { restaurantId: string }) {
  const [settings, setSettings] = useState<RouteSettings | null>(null);
  const [stops, setStops] = useState(""), [detour, setDetour] = useState(""), [neighbor, setNeighbor] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    let active = true;
    void getSupabase().rpc("get_route_settings", { p_restaurant_id: restaurantId }).then(({ data, error }) => {
      if (!active) return;
      const loaded = error ? null : parse(data);
      if (!loaded) { setMessage({ text: "Não foi possível carregar os limites da montagem.", error: true }); return; }
      setSettings(loaded); setStops(String(loaded.maxStops)); setDetour(String(loaded.maxDetourMinutes)); setNeighbor(kmText(loaded.neighborMeters));
    });
    return () => { active = false; };
  }, [restaurantId]);

  const stopsValue = /^\d$/.test(stops) ? Number(stops) : NaN;
  const detourValue = /^\d{1,2}$/.test(detour) ? Number(detour) : NaN;
  const neighborValue = kmToMeters(neighbor);
  const valid = stopsValue >= 1 && stopsValue <= 8 && detourValue >= 0 && detourValue <= 60 && neighborValue !== null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings?.canEdit || !valid || saving.current) return;
    saving.current = true; setPending(true); setMessage(null);
    const { data, error } = await getSupabase().rpc("set_route_settings", {
      p_restaurant_id: restaurantId, p_max_stops: stopsValue, p_max_detour_minutes: detourValue, p_neighbor_meters: neighborValue!,
    });
    saving.current = false; setPending(false);
    const saved = error ? null : parse(data);
    if (!saved) { setMessage({ text: "Não foi possível salvar os limites. Tente de novo.", error: true }); return; }
    setSettings(saved);
    setMessage({ text: "Limites salvos. Valem na próxima vez que a loja pedir sugestões.", error: false });
  }

  if (!settings) return message
    ? <p className="notice error invite-section" role="alert">{message.text}</p> : null;
  return <form className="invite-card store-form" onSubmit={save} aria-label="Montagem automática" aria-busy={pending}>
    <h2>Montagem automática</h2>
    <p>O que o botão “Sugerir rotas” do painel segue. Pedidos do mesmo endereço sempre vão juntos, e nenhum pedido entra se fizer outro atrasar.</p>
    {!settings.canEdit && <p className="notice" role="note">Somente o dono ou um gerente da loja altera estes limites.</p>}
    <fieldset disabled={pending || !settings.canEdit} onInput={() => setMessage(null)}>
      <FormField label="Entregas por rota" id="route-max-stops" name="maxStops" inputMode="numeric" maxLength={1}
        value={stops} onChange={event => setStops(event.target.value.replace(/\D/g, ""))} aria-invalid={!(stopsValue >= 1 && stopsValue <= 8)}
        hint="De 1 a 8." />
      <FormField label="Desvio máximo para ir no caminho (minutos)" id="route-max-detour" name="maxDetour" inputMode="numeric" maxLength={2}
        value={detour} onChange={event => setDetour(event.target.value.replace(/\D/g, ""))} aria-invalid={!(detourValue >= 0 && detourValue <= 60)}
        hint="Quanto o motoboy pode rodar a mais para levar um pedido junto. De 0 a 60." />
      <FormField label="Bairros vizinhos até (km)" id="route-neighbor" name="neighbor" inputMode="decimal" maxLength={5}
        value={neighbor} onChange={event => setNeighbor(event.target.value)} aria-invalid={neighborValue === null}
        hint="Distância entre as entregas para dois bairros contarem como vizinhos. De 0 a 10 km." />
      <button className="button primary" type="submit" disabled={!valid}>{pending ? "Salvando…" : "Salvar limites"}</button>
    </fieldset>
    {message && <p className={`notice ${message.error ? "error" : ""} invite-message`} role={message.error ? "alert" : "status"}>{message.text}</p>}
  </form>;
}
