"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { Dashboard } from "@/features/dashboard/dashboard";
import { PANEL_PATH, ShellContext } from "./shell-context";
import "./store-shell.css";

const TITLES: Record<string, string> = {
  "/motoboys": "Motoboys e convites", "/relatorios": "Relatórios", "/integracoes": "Integrações", "/loja": "Dados da loja",
  "/administracao": "Administração das lojas",
};
/** The platform's own panel: it has its own top line and takes the whole window. */
const WHOLE_WINDOW = "/administracao";

/**
 * The store's pages. Once the dispatch panel was opened it never leaves the screen: the other pages open
 * over it, beside the side menu, so its map is not loaded again (Mapbox charges per map) and new orders,
 * sounds and "Despacho automático" go on. A page opened straight from its address stands alone.
 *
 * Menu and page share one native modal dialog: focus stays inside, Escape and a click outside go back.
 * With something typed on the page, every way out asks first.
 */
export function StoreShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const onPanel = path === PANEL_PATH;
  const [panelOpened, setPanelOpened] = useState(onPanel);
  const [menuOpen, setMenuOpen] = useState(false);
  const [returns, setReturns] = useState(0);
  const [lastPath, setLastPath] = useState(path);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  if (path !== lastPath) {
    setLastPath(path);
    setMenuOpen(false);
    if (onPanel && panelOpened) setReturns(count => count + 1);
    if (onPanel) setPanelOpened(true);
  }

  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLElement>(null);
  /** The last field written in and not sent yet: leaving would lose it. */
  const typed = useRef<HTMLElement | null>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const waiting = useRef<(() => void) | null>(null);
  const open = panelOpened && (menuOpen || !onPanel);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  useEffect(() => {
    typed.current = null;
    if (!onPanel) page.current?.focus({ preventScroll: true });
  }, [path, onPanel]);

  const openMenu = useCallback(() => setMenuOpen(true), []);
  const leavePage = useCallback((go: () => void) => {
    if (!typed.current) { go(); return; }
    waiting.current = go;
    if (!confirm.current?.open) confirm.current?.showModal();
  }, []);
  const backToPanel = useCallback((then?: () => void) => leavePage(() => {
    setMenuOpen(false);
    // Now, not after the render: a dialog opened next gives the focus back to the menu button.
    dialog.current?.close();
    if (!onPanel) router.replace(PANEL_PATH, { scroll: false });
    then?.();
  }), [leavePage, onPanel, router]);
  const shell = useMemo(() => ({ slot, path, openMenu, backToPanel, leavePage, returns }), [slot, path, openMenu, backToPanel, leavePage, returns]);

  if (!panelOpened) return children;

  function leave(event: SyntheticEvent<HTMLDialogElement> | MouseEvent<HTMLDialogElement>) {
    // Only the shell's own dialog: a page's dialog inside it closes by itself.
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    backToPanel();
  }
  /** Escapes in a row close the dialog without asking: what was typed comes back, or the address follows. */
  function closedByBrowser(element: HTMLDialogElement) {
    if (typed.current) {
      // Shown again, the shell would cover a question already open: that one is asked anew, on top.
      confirm.current?.close();
      element.showModal();
      typed.current.focus();
    }
    backToPanel();
  }
  function noteTyping(event: SyntheticEvent<HTMLElement>) {
    const field = event.target as HTMLElement;
    if (field.matches("textarea, input:not([type=checkbox], [type=radio])")) typed.current = field;
  }
  function loseTyped() {
    typed.current = null;
    confirm.current?.close();
    waiting.current?.();
  }
  const title = TITLES[path] ?? "Página da loja";
  return <ShellContext value={shell}>
    <Dashboard />
    <dialog ref={dialog} className="store-shell" data-page={onPanel ? undefined : path === WHOLE_WINDOW ? "whole" : "beside"}
      aria-label={onPanel ? "Menu da loja" : title} onCancel={leave} onClick={leave}
      onClose={event => { if (event.target === event.currentTarget && open) closedByBrowser(event.currentTarget); }}>
      <aside ref={setSlot} className="shell-menu" />
      {!onPanel && <section ref={page} tabIndex={-1} className="shell-page" aria-label={title}
        onInput={noteTyping} onSubmit={() => { typed.current = null; }}>
        <div className="shell-page-bar">
          <Link href={PANEL_PATH} replace scroll={false} onNavigate={event => { event.preventDefault(); backToPanel(); }}><BackIcon />Voltar à operação</Link>
        </div>
        {children}
      </section>}
      <dialog ref={confirm} className="shell-confirm" aria-labelledby="shell-confirm-title">
        <h2 id="shell-confirm-title">Sair sem salvar?</h2>
        <p>O que você digitou nesta página se perde.</p>
        <div>
          <button type="button" onClick={() => confirm.current?.close()}>Continuar aqui</button>
          <button type="button" className="shell-confirm-leave" onClick={loseTyped}>Sair sem salvar</button>
        </div>
      </dialog>
    </dialog>
  </ShellContext>;
}

function BackIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>;
}
