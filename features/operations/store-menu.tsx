"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FeedbackDialog } from "@/features/feedback/feedback-dialog";
import { PANEL_PATH, useShell } from "@/features/shell/shell-context";
import { MenuComputer, type ComputerSettings } from "./menu-computer";
import { MenuIcon, type MenuIconName } from "./menu-icon";

/**
 * The store's side menu: the other pages of the store, what is chosen per computer and "Sair" (asked
 * first). Operational buttons (pendências, rotas, som) stay on the top line. Every item is an icon and its
 * name; explanations open on their "?". It is drawn inside the shell's dialog, which also holds the page
 * opened from it.
 */
export function StoreMenu({ restaurantName, email, storeHref, reportsHref, integrationsHref, adminHref, feedbackStoreId, courierManagementHref, onPay, onDayClose, signOut, layout, ...computer }: {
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
} & ComputerSettings) {
  const { slot, path, openMenu, backToPanel, leavePage } = useShell();
  const router = useRouter();
  const onPanel = path === PANEL_PATH;
  const confirm = useRef<HTMLDialogElement>(null);
  const feedback = useRef<HTMLDialogElement>(null);
  // A click on the dialog itself (not on its content) is a click on the backdrop.
  const outside = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) event.currentTarget.close(); };
  const page = (href: string | undefined, icon: MenuIconName, name: string) => href && <li>
    <Link href={href} scroll={false} replace={!onPanel} aria-current={path === href ? "page" : undefined}
      onNavigate={event => {
        if (onPanel && href !== PANEL_PATH) return;
        event.preventDefault();
        if (href === PANEL_PATH) backToPanel();
        else if (href !== path) leavePage(() => router.replace(href, { scroll: false }));
      }}>
      <MenuIcon name={icon} />{name}
    </Link>
  </li>;

  return <>
    {/* The name starts with the visible text (WCAG 2.5.3): "Cozinha da Vila, abrir menu". */}
    <button type="button" className="ops-menu-button" aria-haspopup="dialog" aria-label={`${restaurantName}, abrir menu`} onClick={openMenu}>
      <span className="ops-menu-store">{restaurantName}</span>
      <span className="ops-menu-icon" aria-hidden="true">☰</span>
    </button>
    {slot && createPortal(<>
      <div className="shell-menu-head">
        <div>
          <strong dir="auto">{restaurantName}</strong>
          {email && <span>{email}</span>}
        </div>
        <button type="button" className="shell-menu-close" onClick={() => backToPanel()} aria-label={onPanel ? "Fechar menu" : "Voltar à operação"}>×</button>
      </div>
      <nav aria-label="Páginas da loja">
        <ul>{page(PANEL_PATH, "dispatch", "Central de despacho")}</ul>
        <ul>
          {page(courierManagementHref, "couriers", "Motoboys e convites")}
          {onPay && <Action icon="pay" onClick={() => backToPanel(onPay)}>Pagamentos dos motoboys</Action>}
          {onDayClose && <Action icon="dayClose" onClick={() => backToPanel(onDayClose)}>Fechar o dia</Action>}
        </ul>
        <ul>
          {page(reportsHref, "reports", "Relatórios")}
          {page(integrationsHref, "integrations", "Integrações")}
          {page(storeHref, "store", "Dados da loja")}
        </ul>
        {(feedbackStoreId || adminHref) && <ul>
          {feedbackStoreId && <Action icon="feedback" onClick={() => feedback.current?.showModal()}>Relatar erro ou sugestão</Action>}
          {page(adminHref, "admin", "Administração das lojas")}
        </ul>}
      </nav>
      <MenuComputer {...computer} layout={layout && { ...layout, onChange: value => { layout.onChange(value); if (onPanel) backToPanel(); } }} />
      <div className="shell-menu-foot">
        <button type="button" onClick={() => confirm.current?.showModal()}><MenuIcon name="exit" />Sair</button>
      </div>
    </>, slot)}
    <dialog ref={confirm} className="ops-dialog ops-signout-dialog" aria-labelledby="ops-signout-title" onClick={outside}>
      <h2 id="ops-signout-title">Sair da conta?</h2>
      <p>O painel para de atualizar neste aparelho. Pedidos, rotas e motoboys continuam como estão.</p>
      <div className="ops-signout-actions">
        <button type="button" onClick={() => confirm.current?.close()}>Cancelar</button>
        {signOut}
      </div>
    </dialog>
    {feedbackStoreId && <FeedbackDialog dialog={feedback} restaurantId={feedbackStoreId} />}
  </>;
}

function Action({ icon, onClick, children }: { icon: MenuIconName; onClick: () => void; children: ReactNode }) {
  return <li><button type="button" onClick={onClick}><MenuIcon name={icon} />{children}</button></li>;
}
