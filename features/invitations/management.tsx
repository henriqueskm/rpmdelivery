"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Brand } from "@/components/brand";
import { HelpTitle } from "@/components/help";
import { NumberInput } from "@/components/settings-list";
import { CardsSkeleton, WorkspaceStatus } from "@/components/workspace-status";
import { useWorkspace } from "@/hooks/use-workspace";
import { getSupabase } from "@/lib/supabase/client";
import { loadManagement, invitationMessage, type Invite, type Management } from "@/services/invitations";
import { ActiveInvite, EndedInvites, inviteState } from "./invite-card";
import { useOperationsClock } from "@/features/operations/use-operations-clock";
import "./invitations.css";
import "./management.css";
type Group = "requests" | "invites";

export function CourierManagement() {
  const { state, retry } = useWorkspace("dashboard");
  const id = state.status === "ready" ? state.restaurant?.id : undefined;
  const userId = state.status === "ready" ? state.user.id : undefined;
  const [loaded, setLoaded] = useState<{ restaurantId: string; userId: string; data: Management } | null>(null);
  const data = loaded && loaded.restaurantId === id && loaded.userId === userId ? loaded.data : null;
  const [error, setError] = useState("");
  /** What came of the last command, shown in the group it was given in. */
  const [notice, setNotice] = useState<{ group: Group; text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const now = useOperationsClock();
  const refresh = useCallback(async () => {
    if (!id || !userId) return;
    try { setLoaded({ restaurantId: id, userId, data: await loadManagement(id) }); setError(""); }
    catch (cause) { setLoaded(null); setError(invitationMessage(cause)); }
  }, [id, userId]);
  useEffect(() => {
    if (!id || !userId) return;
    let active = true;
    loadManagement(id).then(result => { if (active) { setLoaded({ restaurantId: id, userId, data: result }); setError(""); } }, cause => { if (active) setError(invitationMessage(cause)); });
    return () => { active = false; };
  }, [id, userId]);
  async function command(group: Group, action: () => PromiseLike<{ error: unknown }>, message: string) {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setNotice(null);
    try {
      const result = await action();
      if (result.error) throw result.error;
      await refresh(); setNotice({ group, text: message, error: false });
    } catch (cause) { setNotice({ group, text: invitationMessage(cause), error: true }); await refresh(); }
    finally { submitting.current = false; setBusy(false); }
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id) return;
    const fields = new FormData(event.currentTarget);
    void command("invites", () => getSupabase().rpc("create_courier_invite", { p_restaurant_id: id, p_hours: Number(fields.get("hours")), p_max_uses: Number(fields.get("uses")) }).retry(false), "Convite criado. Copie o link ou mostre o QR Code.");
  }
  if (state.status !== "ready" || !state.restaurant) return <WorkspaceStatus message={state.status === "error" ? state.message : undefined} retry={retry} />;
  const restaurantId = state.restaurant.id;
  const revoke = (invite: Invite) => void command("invites", () => getSupabase().rpc("revoke_courier_invite", { p_restaurant_id: restaurantId, p_invite_id: invite.id }).retry(false),
    "Convite revogado. Vínculos já aprovados continuam válidos.");
  const review = (relationshipId: string, approve: boolean) => void command("requests", () => getSupabase().rpc("review_courier_membership", { p_restaurant_id: restaurantId, p_relationship_id: relationshipId, p_approve: approve }).retry(false),
    approve ? "Vínculo aprovado. O motoboy verá o status em Meus estabelecimentos." : "Solicitação rejeitada.");
  const active = data?.invites.filter(invite => inviteState(invite, now) === "Ativo") ?? [];
  const result = (group: Group) => notice?.group === group &&
    <p className="setting-message" data-error={notice.error || undefined} role={notice.error ? "alert" : "status"}>{notice.text}</p>;

  return <main className="invite-page store-screen">
    <header className="invite-header"><Brand href="/dashboard" /><nav><Link href="/dashboard">Voltar à operação</Link><span>{state.restaurant.name}</span></nav></header>
    <HelpTitle level="h1" title="Motoboys e convites" help="O motoboy entra na loja por um convite e espera a sua aprovação aqui. Aprovar não inicia turno nem rota." />
    {error && <div className="notice error" role="alert">{error} <button type="button" className="text-button" onClick={refresh}>Atualizar</button></div>}
    {!data && !error && <CardsSkeleton label="Carregando convites e solicitações…" />}
    {data && <>
      <section aria-label="Solicitações pendentes">
        <div className="invite-group-title">
          <h2 className="group-title">Solicitações{data.requests.length > 0 && <span className="invite-count">{data.requests.length}</span>}</h2>
          <button type="button" className="text-button" aria-label="Atualizar solicitações" onClick={refresh} disabled={busy}>Atualizar</button>
        </div>
        <div className="setting-list">
          {!data.requests.length && <p className="setting-empty">Nenhuma solicitação pendente.</p>}
          {data.requests.map(request => <article className="invite-request" key={request.id}>
            <div>
              <h3>{request.name}</h3>
              <p>{request.motorcycleModel ?? "Modelo não informado"} · {request.motorcycleColor ?? "Cor não informada"} · Placa {request.motorcyclePlate ?? "não informada"}</p>
            </div>
            <div className="invite-line-actions">
              <button type="button" className="button primary" disabled={busy} onClick={() => review(request.id, true)}>Aprovar</button>
              <button type="button" className="button invite-secondary" disabled={busy} onClick={() => review(request.id, false)}>Rejeitar</button>
            </div>
          </article>)}
          {result("requests")}
        </div>
        {data.requests.length > 0 && <p className="invite-check">Confira a pessoa e a moto antes de aprovar.</p>}
      </section>
      <section aria-label="Convites">
        <h2 className="group-title">Convites</h2>
        <div className="setting-list">
          <form className="invite-new" aria-label="Gerar convite" onSubmit={create} aria-busy={busy}><fieldset disabled={busy}>
            <div><label htmlFor="invite-hours">Validade</label><NumberInput unit="horas" id="invite-hours" name="hours" type="number" min={1} max={168} defaultValue={72} required /></div>
            <div><label htmlFor="invite-uses">Limite</label><NumberInput unit="usos" id="invite-uses" name="uses" type="number" min={1} max={100} defaultValue={20} required /></div>
            <button className={`button ${active.length ? "invite-secondary" : "primary"}`}>{busy ? "Aguarde…" : "Gerar convite"}</button>
          </fieldset></form>
          {active.map(invite => <ActiveInvite key={invite.id} invite={invite} busy={busy} revoke={() => revoke(invite)} />)}
          <EndedInvites invites={data.invites.filter(invite => !active.includes(invite))} now={now} />
          {result("invites")}
        </div>
      </section>
    </>}
  </main>;
}
