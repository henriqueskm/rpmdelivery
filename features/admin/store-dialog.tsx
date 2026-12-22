"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { markPaid, reviewStore, setBilling } from "@/services/admin";
import { addDays, money, parseFee, shortDay, type AdminStore } from "./stores";

export type StoreAction = { kind: "approve" | "refuse" | "suspend" | "reactivate" | "paid" | "billing"; storeId: string };

const TRIALS = [7, 15, 30];
type Charge = "trial" | "fee" | "free";

const inProgress = (count: number) => count === 0 ? "" : count === 1
  ? " Há 1 rota em andamento agora: ela continua até o fim." : ` Há ${count} rotas em andamento agora: elas continuam até o fim.`;

function copy(kind: StoreAction["kind"], store: AdminStore) {
  switch (kind) {
    case "approve": return { title: `Aprovar ${store.name}?`, text: "O painel da loja é liberado na hora. No fim do teste você recebe um lembrete aqui; a loja não é bloqueada sozinha.", button: "Aprovar", done: `${store.name} aprovada.` };
    case "refuse": return { title: `Recusar ${store.name}?`, text: "A loja continua sem acesso. Você pode aprovar depois, na lista de recusadas.", button: "Recusar", done: `${store.name} recusada.` };
    case "suspend": return { title: `Suspender ${store.name}?`, text: `O painel da loja fecha e não entra pedido nem rota nova. Nada é apagado.${inProgress(store.openRoutes)}`, button: "Suspender", done: `${store.name} suspensa.` };
    case "reactivate": return { title: `Reativar ${store.name}?`, text: "A loja volta a usar o painel na hora, com tudo o que tinha.", button: "Reativar", done: `${store.name} reativada.` };
    case "paid": return { title: "Marcar a mensalidade como paga?", text: `${store.name}: ${money(store.feeCents ?? 0)}, vencimento ${shortDay(store.dueOn ?? "")}. O próximo vencimento passa para o mês seguinte.`, button: "Marcar como paga", done: `Mensalidade de ${store.name} marcada como paga.` };
    case "billing": return { title: `Cobrança de ${store.name}`, text: "Isto é só o seu controle: a loja não vê e nada é cobrado sozinho.", button: "Salvar", done: `Cobrança de ${store.name} salva.` };
  }
}

/** One confirmation (or small form) for each thing the platform does to a store. */
export function StoreDialog({ kind, store, today, onClose, onDone, onRefused }: {
  kind: StoreAction["kind"]; store: AdminStore; today: string; onClose: () => void; onDone: (notice: string) => void; onRefused: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [charge, setCharge] = useState<Charge>(kind === "approve" ? "trial" : store.feeCents !== null ? "fee" : store.trialEndsOn ? "trial" : "free");
  const [trialDays, setTrialDays] = useState(15);
  const [trialEnd, setTrialEnd] = useState(store.trialEndsOn ?? addDays(today, 15));
  const [fee, setFee] = useState(store.feeCents ? (store.feeCents / 100).toFixed(2).replace(".", ",") : "");
  const [due, setDue] = useState(store.dueOn ?? addDays(today, 30));
  const [reason, setReason] = useState("");
  const text = copy(kind, store);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  function run() {
    switch (kind) {
      case "approve": return reviewStore(store.id, "APPROVE", { trialDays: charge === "trial" ? trialDays : undefined });
      case "refuse": return reviewStore(store.id, "REFUSE", { reason });
      case "suspend": return reviewStore(store.id, "SUSPEND", { reason });
      case "reactivate": return reviewStore(store.id, "REACTIVATE");
      case "paid": return markPaid(store.id, store.dueOn ?? today);
      case "billing": {
        if (charge === "free") return setBilling(store.id, null);
        if (charge === "trial") {
          if (!trialEnd) throw new Error("Escolha o último dia do teste.");
          return setBilling(store.id, { trialEndsOn: trialEnd });
        }
        const feeCents = parseFee(fee);
        if (!feeCents) throw new Error("Informe o valor da mensalidade. Ex.: 199,00.");
        if (!due) throw new Error("Escolha o próximo vencimento.");
        return setBilling(store.id, { feeCents, dueOn: due });
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setError("");
    try { await run(); onDone(text.done); dialog.current?.close(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar."); setPending(false); onRefused(); }
  }

  const choice = (value: Charge, label: string) => <label className="adm-choice">
    <input type="radio" name="adm-charge" checked={charge === value} onChange={() => setCharge(value)} /><span>{label}</span></label>;

  return <dialog ref={dialog} className="adm-dialog" aria-labelledby="adm-dialog-title" onClose={onClose}>
    <form onSubmit={submit} noValidate aria-busy={pending}>
      <h2 id="adm-dialog-title">{text.title}</h2>
      <p>{text.text}</p>
      <fieldset disabled={pending}>
        {kind === "approve" && <>
          {choice("trial", "Começar com teste grátis")}
          {charge === "trial" && <div className="adm-days" role="radiogroup" aria-label="Dias de teste">
            {TRIALS.map(days => <label key={days}><input type="radio" name="adm-days" checked={trialDays === days} onChange={() => setTrialDays(days)} />{days} dias</label>)}
          </div>}
          {choice("free", "Liberar sem prazo")}
        </>}
        {kind === "billing" && <>
          {choice("trial", "Em teste grátis")}
          {charge === "trial" && <label className="adm-field">Último dia do teste<input type="date" value={trialEnd} min={today} onChange={event => setTrialEnd(event.target.value)} /></label>}
          {choice("fee", "Com mensalidade")}
          {charge === "fee" && <div className="adm-pair">
            <label className="adm-field">Valor por mês (R$)<input inputMode="decimal" placeholder="199,00" value={fee} onChange={event => setFee(event.target.value)} /></label>
            <label className="adm-field">Próximo vencimento<input type="date" value={due} onChange={event => setDue(event.target.value)} /></label>
          </div>}
          {choice("free", "Sem cobrança")}
        </>}
        {(kind === "refuse" || kind === "suspend") && <label className="adm-field">Motivo, só você vê (opcional)
          <textarea rows={2} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>}
      </fieldset>
      {error && <p className="bad" role="alert">{error}</p>}
      <div className="adm-actions">
        <button type="button" className="adm-button" onClick={() => dialog.current?.close()}>Cancelar</button>
        <button type="submit" disabled={pending} className={`adm-button ${kind === "refuse" || kind === "suspend" ? "danger" : "go"}`}>{pending ? "Salvando…" : text.button}</button>
      </div>
    </form>
  </dialog>;
}
