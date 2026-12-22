"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { WorkspaceStatus } from "@/components/workspace-status";
import { SignOut } from "@/features/auth/sign-out";
import { useWorkspace } from "@/hooks/use-workspace";
import { AlertToggles } from "./alert-toggles";
import { Attention } from "./attention";
import { FeedbackInbox } from "./feedback-inbox";
import { StoreDialog, type StoreAction } from "./store-dialog";
import { StoreList } from "./store-list";
import { StoreQueue } from "./store-queue";
import { StoreSheet } from "./store-sheet";
import { money, totals, whole } from "./stores";
import { useOverview } from "./use-overview";
import "./admin.css";
import "./admin-sheet.css";

/** What was just done, and how to take it back when one tap can. */
export type Notice = { text: string; undo?: () => void };
const NOTICE_MS = 8_000;

/** "/administracao": who approves the stores and watches over them. The database refuses anyone else. */
export function AdminPage() {
  const { state, retry } = useWorkspace("admin");
  const ready = state.status === "ready";
  const { overview, error, refresh } = useOverview(ready);
  const [openStore, setOpenStore] = useState<string | null>(null);
  const [action, setAction] = useState<StoreAction | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!ready) return <WorkspaceStatus message={state.status === "error" ? state.message : undefined} retry={retry} />;
  if (!overview) return <WorkspaceStatus message={error || undefined} retry={() => void refresh()} />;

  const { stores, today, now } = overview;
  const sum = totals(stores);
  const store = stores.find(item => item.id === openStore);
  const acting = action && stores.find(item => item.id === action.storeId);
  const done = async (next: Notice, focusId: string) => {
    setNotice(next);
    await refresh();
    // The button that was used may be gone with its item: the keyboard goes on from the title nearby.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.getElementById(openStore ? "adm-sheet-title" : focusId)?.focus();
    });
  };
  const message = <p className="adm-notice" role="status">{notice?.text}
    {notice?.undo && <button type="button" onClick={() => { notice.undo?.(); setNotice(null); }}>Desfazer</button>}</p>;

  return <main className="adm">
    <header className="adm-top">
      <Brand href="/administracao" />
      <h1>Administração das lojas</h1>
      <nav aria-label="Conta">
        {state.restaurant?.status === "ACTIVE" && <Link href="/dashboard">Painel da {state.restaurant.name}</Link>}
        <SignOut />
      </nav>
    </header>
    <div className="adm-body">
      <AlertToggles />
      {error && <p className="notice error" role="alert">{error} Mostrando a última leitura.</p>}
      <dl className="adm-totals">
        <div><dt>Lojas funcionando</dt><dd>{sum.active}</dd></div>
        <div><dt>Entregas hoje</dt><dd>{whole(sum.today)}</dd></div>
        <div><dt>Entregas em 30 dias</dt><dd>{whole(sum.last30)}</dd></div>
        <div><dt>Mensalidades por mês</dt><dd>{money(sum.feesCents)}</dd></div>
        <div><dt>Custo estimado em 30 dias</dt><dd>{money(sum.costCents)}</dd></div>
      </dl>
      <div className="adm-columns">
        <StoreQueue stores={stores} onAction={setAction} />
        <Attention overview={overview} onOpen={setOpenStore} />
      </div>
      <FeedbackInbox feedback={overview.feedback} onDone={next => void done(next, "adm-inbox")} />
      <StoreList stores={stores} today={today} now={now} onOpen={setOpenStore} />
    </div>
    {!store && message}
    {store && <StoreSheet key={store.id} store={store} today={today} now={now} onAction={setAction} notice={message}
      onClose={() => setOpenStore(null)} onSaved={() => void refresh()} />}
    {action && acting && <StoreDialog key={`${action.kind}-${acting.id}`} kind={action.kind} store={acting} today={today}
      onClose={() => setAction(null)} onDone={text => void done({ text }, "adm-queue")} onRefused={() => void refresh()} />}
  </main>;
}
