"use client";

import { useEffect } from "react";
import { AuthShell } from "@/components/auth-shell";
import { WorkspaceStatus } from "@/components/workspace-status";
import { SignOut } from "@/features/auth/sign-out";
import { whatsapp } from "@/features/site/content";
import { useWorkspace } from "@/hooks/use-workspace";
import { pingAdminAlerts } from "@/services/admin";
import "./waiting-store.css";

const sentAt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * What the store sees until the platform approves it, and while it is suspended. The panel opens by
 * itself when the situation changes (useWorkspace asks again every 15 s).
 */
export function WaitingStore() {
  const { state, retry } = useWorkspace("waiting");
  const pending = state.status === "ready" && state.restaurant?.status === "PENDING";
  // The notice of the signup may not have gone out (no connection at that moment): asked again here.
  useEffect(() => { if (pending) pingAdminAlerts(); }, [pending]);
  if (state.status !== "ready" || !state.restaurant)
    return <WorkspaceStatus message={state.status === "error" ? state.message : undefined} retry={retry} card />;
  const { name, status, createdAt } = state.restaurant;
  return (
    <AuthShell>
      <div className="waiting-store">
        {status === "PENDING" ? <>
          <h1>Recebemos o cadastro da sua loja.</h1>
          <p className="form-description">A RPM confere cada loja antes de liberar o painel. Falta só a aprovação de <strong>{name}</strong>.</p>
          <ol>
            <li className="done"><span aria-hidden="true">✓</span><div>Cadastro enviado{createdAt && <small>{sentAt.format(new Date(createdAt))}</small>}</div></li>
            <li className="now" aria-current="step"><span aria-hidden="true">2</span><div>Em análise<small>Esta tela abre o painel sozinha quando a loja for aprovada.</small></div></li>
            <li><span aria-hidden="true">3</span><div>Painel liberado</div></li>
          </ol>
        </> : status === "SUSPENDED" ? <>
          <h1>O painel da sua loja está pausado.</h1>
          <p className="form-description">Os pedidos, motoboys e relatórios de <strong>{name}</strong> continuam guardados. Fale com a RPM para voltar a usar.</p>
        </> : <>
          <h1>O cadastro da sua loja não foi aprovado.</h1>
          <p className="form-description">Se foi um engano, fale com a RPM. O cadastro de <strong>{name}</strong> ainda pode ser liberado.</p>
        </>}
        <a className="button primary" href={whatsapp(`Olá! Quero falar sobre o painel da loja ${name}.`)} target="_blank" rel="noreferrer">
          Falar com a RPM no WhatsApp
        </a>
        <div className="signed-in">
          <span>Conectado como <strong>{state.user.email}</strong></span>
          <SignOut />
        </div>
      </div>
    </AuthShell>
  );
}
