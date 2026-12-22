"use client";
import Link from "next/link";
import { useRef, type MouseEvent, type ReactNode } from "react";
import { Brand } from "@/components/brand";
import { FeedbackDialog } from "@/features/feedback/feedback-dialog";
import type { PrinterStatus } from "./live/use-printer-inbox";
import type { IfoodStatus } from "@/lib/ifood/sync";
import type { PanelLayout } from "./map/use-panel-layout";

/**
 * The store's side menu, where "Sair" used to be: who is signed in, the other pages of the store and
 * "Sair" (asked first). Operational buttons (pendências, rotas, som) stay on the top line.
 * A native modal dialog: focus stays inside, Escape and a tap outside close it.
 */
const PRINTER_STATUS: Record<PrinterStatus, string> = {
  off: "Desligado. Ligue no computador onde o programa RPM Impressora está instalado.",
  waiting: "Procurando o programa RPM Impressora neste computador…",
  connected: "Ligado. Os pedidos impressos aparecem em Pedidos para conferir.",
  unreachable: "O programa RPM Impressora não está aberto neste computador. Abra o RPM Impressora; ele pode ficar minimizado.",
};

/** "Recebendo pedidos do iFood · última leitura às 14:32". Shown only for a store linked to iFood. */
function ifoodText(status: Exclude<IfoodStatus, "off">, lastAt: number | null) {
  if (status === "waiting") return "Conectando ao iFood…";
  if (status === "error") return "Sem resposta do iFood agora. O painel tenta de novo sozinho; confira os pedidos no gestor do iFood.";
  const time = lastAt ? new Date(lastAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : null;
  return `Recebendo os pedidos de entrega própria do iFood${time ? ` · última leitura às ${time}` : ""}.`;
}

export function StoreMenu({ restaurantName, email, storeHref, reportsHref, integrationsHref, adminHref, feedbackStoreId, courierManagementHref, onPay, onDayClose, signOut, printer, ifood, layout }: {
  restaurantName: string;
  email?: string;
  storeHref?: string;
  /** The "Relatórios" page. */
  reportsHref?: string;
  /** The "Integrações" page (iFood, Cardápio Web, Saipos, Suitable, Anota AI). */
  integrationsHref?: string;
  /** The platform's own panel, only for who administers it. */
  adminHref?: string;
  /** Real data: "Relatar erro ou sugestão" is sent in this store's name. */
  feedbackStoreId?: string;
  courierManagementHref?: string;
  /** Opens "Pagamentos dos motoboys" (only once the board is loaded). */
  onPay?: () => void;
  /** Opens "Fechar o dia" (only once the board is loaded). */
  onDayClose?: () => void;
  /** The control that really signs out, shown in the confirmation. */
  signOut: ReactNode;
  /** Real data: orders read from the printer on this computer (a per-computer choice). */
  printer?: { enabled: boolean; status: PrinterStatus; onToggle: (enabled: boolean) => void;
    /** Automatic mode: saved alone when the receipt and the map agree. */
    auto: boolean; onAuto: (auto: boolean) => void };
  /** Real data: orders brought from iFood (only stores linked by the platform). */
  ifood?: { status: IfoodStatus; lastAt: number | null };
  /** Real data: columns or the map over the whole screen (a per-computer choice). */
  layout?: { value: PanelLayout; onChange: (layout: PanelLayout) => void };
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const feedback = useRef<HTMLDialogElement>(null);
  const close = () => drawer.current?.close();
  // A click on the dialog itself (not on its content) is a click on the backdrop.
  const outside = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) event.currentTarget.close(); };
  return <>
    {/* The name starts with the visible text (WCAG 2.5.3): "Cozinha da Vila, abrir menu". */}
    <button type="button" className="ops-menu-button" aria-haspopup="dialog" aria-label={`${restaurantName}, abrir menu`}
      onClick={() => drawer.current?.showModal()}>
      <span className="ops-menu-store">{restaurantName}</span>
      <span className="ops-menu-icon" aria-hidden="true">☰</span>
    </button>
    <dialog ref={drawer} className="ops-drawer" aria-label="Menu da loja" onClick={outside}>
      <div className="ops-drawer-panel">
        <div className="ops-drawer-head">
          <Brand href="/dashboard" />
          <button type="button" className="ops-drawer-close" onClick={close} aria-label="Fechar menu">×</button>
        </div>
        <div className="ops-drawer-who">
          <strong>{restaurantName}</strong>
          {email && <small>{email}</small>}
        </div>
        <nav aria-label="Páginas da loja">
          <ul>
            <li><Link href="/dashboard" aria-current="page" onClick={close}>Central de despacho</Link></li>
            {courierManagementHref && <li><Link href={courierManagementHref}>Motoboys e convites</Link></li>}
            {onPay && <li><button type="button" onClick={() => { close(); onPay(); }}>Pagamentos dos motoboys</button></li>}
            {onDayClose && <li><button type="button" onClick={() => { close(); onDayClose(); }}>Fechar o dia</button></li>}
            {reportsHref && <li><Link href={reportsHref}>Relatórios</Link></li>}
            {integrationsHref && <li><Link href={integrationsHref}>Integrações</Link></li>}
            {storeHref && <li><Link href={storeHref}>Dados da loja</Link></li>}
            {feedbackStoreId && <li><button type="button" onClick={() => feedback.current?.showModal()}>Relatar erro ou sugestão</button></li>}
            {adminHref && <li><Link href={adminHref}>Administração das lojas</Link></li>}
          </ul>
        </nav>
        {layout && <fieldset className="ops-drawer-layout">
          <legend>Layout do painel neste computador</legend>
          {([["columns", "Colunas"], ["map", "Mapa inteiro"]] as const).map(([value, label]) => <label key={value}>
            <input type="radio" name="panel-layout" checked={layout.value === value} onChange={() => { layout.onChange(value); close(); }} />
            {label}
          </label>)}
        </fieldset>}
        {printer && <div className="ops-drawer-printer">
          <label>
            <input type="checkbox" checked={printer.enabled} aria-describedby="ops-printer-status"
              onChange={event => printer.onToggle(event.currentTarget.checked)} />
            Pedidos da impressora neste computador
          </label>
          <span id="ops-printer-status" className="ops-drawer-printer-status" role="status">{PRINTER_STATUS[printer.status]}</span>
          {printer.enabled && <>
            <label className="ops-drawer-printer-auto">
              <input type="checkbox" checked={printer.auto} aria-describedby="ops-printer-auto-help"
                onChange={event => printer.onAuto(event.currentTarget.checked)} />
              Cadastrar sozinho
            </label>
            <span id="ops-printer-auto-help" className="ops-drawer-printer-status">
              O pedido vai direto para Aguardando despacho quando o mapa acha a mesma rua e número do cupom, perto da loja,
              com bairro e celular. Senão, ele espera você conferir.
            </span>
            {ifood && ifood.status !== "off" && <span className="ops-drawer-printer-status">
              Cupons do iFood não entram pela impressora: o pedido já chega direto do iFood.
            </span>}
          </>}
        </div>}
        {ifood && ifood.status !== "off" && <div className="ops-drawer-printer">
          <strong>Pedidos do iFood</strong>
          <span className="ops-drawer-printer-status" role="status">{ifoodText(ifood.status, ifood.lastAt)}</span>
        </div>}
        <div className="ops-drawer-foot">
          <button type="button" onClick={() => confirm.current?.showModal()}>Sair</button>
        </div>
      </div>
      <dialog ref={confirm} className="ops-dialog ops-signout-dialog" aria-labelledby="ops-signout-title" onClick={outside}>
        <h2 id="ops-signout-title">Sair da conta?</h2>
        <p>O painel para de atualizar neste aparelho. Pedidos, rotas e motoboys continuam como estão.</p>
        <div className="ops-signout-actions">
          <button type="button" onClick={() => confirm.current?.close()}>Cancelar</button>
          {signOut}
        </div>
      </dialog>
      {feedbackStoreId && <FeedbackDialog dialog={feedback} restaurantId={feedbackStoreId} />}
    </dialog>
  </>;
}
