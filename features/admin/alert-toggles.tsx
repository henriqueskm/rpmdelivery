"use client";
import { useAdminPush, type AlertState } from "./use-admin-push";

const REASON: Partial<Record<AlertState, string>> = {
  unavailable: "Este navegador não recebe avisos.",
  install: "No iPhone, adicione esta página à Tela de Início para receber avisos.",
  denied: "Os avisos estão bloqueados para este site. Libere nas permissões do navegador.",
  failed: "Não foi possível salvar os avisos. Tente de novo.",
};

/** Which notifications this browser wants. */
export function AlertToggles() {
  const { state, choice, save } = useAdminPush();
  const off = state !== "ready" && state !== "failed";
  return <fieldset className="adm-alerts" disabled={off}>
    <legend>Avisar neste aparelho</legend>
    <label><input type="checkbox" checked={choice.signups} onChange={event => void save({ ...choice, signups: event.target.checked })} />Loja nova esperando</label>
    <label><input type="checkbox" checked={choice.reports} onChange={event => void save({ ...choice, reports: event.target.checked })} />Mensagem recebida</label>
    {REASON[state] && <span role="status">{REASON[state]}</span>}
  </fieldset>;
}
