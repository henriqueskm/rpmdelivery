"use client";
import { useState } from "react";
import { AskFirst } from "@/components/ask-first";
import { formatInviteCode, inviteLink, normalizeInviteCode } from "@/lib/invitations/context";
import type { Invite } from "@/services/invitations";
import { InviteQr } from "./qr-code";

export type InviteState = "Ativo" | "Revogado" | "Expirado" | "Esgotado" | "Código antigo";
export function inviteState(invite: Invite, now: number): InviteState {
  if (!normalizeInviteCode(invite.code)) return "Código antigo";
  if (!invite.active) return "Revogado";
  if (!invite.expiresAt || new Date(invite.expiresAt).getTime() <= now) return "Expirado";
  return invite.maxUses !== null && invite.usedCount >= invite.maxUses ? "Esgotado" : "Ativo";
}

const uses = (invite: Invite) => `${invite.usedCount} de ${invite.maxUses ?? "—"} usos`;
const until = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** An invitation that still works: its link one click away, the QR code and the code to type when asked for. */
export function ActiveInvite({ invite, busy, revoke }: { invite: Invite; busy: boolean; revoke: () => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  // null: not asked yet; false: asked and given up, so the focus goes back to "Revogar".
  const [asking, setAsking] = useState<boolean | null>(null);
  const valid = invite.expiresAt ? ` até ${until(invite.expiresAt)}` : "";
  const link = typeof window !== "undefined" ? inviteLink(window.location.origin, invite.code) : "";
  async function copy() {
    try { await navigator.clipboard.writeText(link); setMessage("Link copiado. Cole no WhatsApp da pessoa convidada."); }
    catch { setMessage("Não foi possível copiar. Use o código ou o QR Code."); }
  }
  return <article className="invite-line" aria-label={`Convite ativo${valid}`}>
    <p className="invite-line-text"><strong>Ativo</strong>{uses(invite)}{valid && ` ·${valid}`}</p>
    {asking ? <AskFirst label="Revogar convite" question="Revogar este convite?" yes="Sim, revogar" pending={busy}
      onYes={revoke} onCancel={() => setAsking(false)}>O link para de funcionar.</AskFirst> : <div className="invite-line-actions">
      <button type="button" className="button primary" onClick={copy}>Copiar link</button>
      <button type="button" className="button invite-secondary" onClick={() => setOpen(v => !v)} aria-expanded={open}>{open ? "Ocultar convite" : "Exibir convite"}</button>
      <button type="button" className="text-button" aria-label={`Revogar convite${valid}`} autoFocus={asking === false} disabled={busy}
        onClick={() => setAsking(true)}>Revogar</button>
    </div>}
    {message && <p className="invite-line-message" role="status">{message}</p>}
    {open && <section className="invite-share" aria-label="Compartilhar convite">
      {link && <InviteQr value={link} />}
      <code className="invite-code">{formatInviteCode(invite.code)}</code>
      <p>A câmera do celular abre este convite. Compartilhe só com os motoboys da loja.</p>
    </section>}
  </article>;
}

/** Invitations nobody can use anymore: kept for reference, out of the way. */
export function EndedInvites({ invites, now }: { invites: Invite[]; now: number }) {
  if (!invites.length) return null;
  return <details className="invite-ended">
    <summary>{invites.length === 1 ? "1 convite encerrado" : `${invites.length} convites encerrados`}</summary>
    <ul>{invites.map(invite => <li key={invite.id}>
      <span><strong>{inviteState(invite, now)}</strong>{uses(invite)}</span>
    </li>)}</ul>
  </details>;
}
