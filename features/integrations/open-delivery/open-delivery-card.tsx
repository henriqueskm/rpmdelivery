"use client";
import { useState, type FormEvent } from "react";
import { FormField } from "@/components/form-field";
import { generateOpenDeliveryCredentials, type OpenDeliveryCredentials } from "@/services/open-delivery";
import type { ProviderCardProps } from "../providers/types";
import "./open-delivery.css";

/** Saipos and Suitable link the same way (Open Delivery Logístico); only the system's words change. */
export type OpenDeliverySystem = {
  provider: "SAIPOS" | "SUITABLE";
  name: string;
  /** How, in the system, the store adds RpmDelivery as its delivery company (one step per line). */
  steps: string[];
  /** The system's button that saves the courier and checks the credentials. */
  save: string;
};

function CopyRow({ label, value, id }: { label: string; value: string; id: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="od-credential">
    <span id={`${id}-label`}>{label}</span>
    <code aria-labelledby={`${id}-label`}>{value}</code>
    <button type="button" className="text-button" onClick={() => {
      void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
    }}>{copied ? "Copiado" : "Copiar"}</button>
  </div>;
}

/**
 * Credentials waiting for "Pronto, já colei", kept in memory outside the card. Going to the other
 * system's tab and back can sign the session in again, which reloads the page's data and remounts
 * the card; this keeps them on screen until the store confirms. Never stored: a real reload clears it.
 */
const unconfirmed = new Map<string, OpenDeliveryCredentials>();

function useCredentials(restaurantId: string, provider: OpenDeliverySystem["provider"]) {
  const key = `${restaurantId}:${provider}`;
  const [credentials, set] = useState<OpenDeliveryCredentials | null>(() => unconfirmed.get(key) ?? null);
  const keep = (next: OpenDeliveryCredentials) => { unconfirmed.set(key, next); set(next); };
  const forget = () => { unconfirmed.delete(key); set(null); };
  return { credentials, keep, forget };
}

/** The credentials, shown once, until the store says it pasted them. */
function Credentials({ system, credentials, done }: { system: OpenDeliverySystem; credentials: OpenDeliveryCredentials; done: () => void }) {
  return <div className="od-credentials" role="group" aria-label={`Credenciais para a ${system.name}`}>
    <p className="notice" role="status">Copie agora: o Client Secret não aparece de novo. Se perder, gere outras.</p>
    <CopyRow id={`${system.provider}-client-id`} label="Client ID" value={credentials.clientId} />
    <CopyRow id={`${system.provider}-client-secret`} label="Client Secret" value={credentials.clientSecret} />
    <p>Na {system.name}, cole o Client ID e o Client Secret no cadastro do entregador RpmDelivery e clique em “{system.save}”.</p>
    <details>
      <summary>Endereço do RpmDelivery (se a {system.name} pedir)</summary>
      <CopyRow id={`${system.provider}-base-url`} label="URL base" value={credentials.baseUrl} />
    </details>
    <div className="invite-actions">
      <button type="button" className="button primary" onClick={done}>Pronto, já colei</button>
    </div>
  </div>;
}

/** Not linked: the Merchant ID from the system, then the credentials to paste there. */
export function OpenDeliveryConnect({ system, restaurantId, reload }: ProviderCardProps & { system: OpenDeliverySystem }) {
  const [merchantId, setMerchantId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { credentials, keep, forget } = useCredentials(restaurantId, system.provider);
  const valid = /^[A-Za-z0-9._:-]{1,120}$/.test(merchantId.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true); setError(null);
    try { keep(await generateOpenDeliveryCredentials(restaurantId, system.provider, merchantId)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível gerar as credenciais."); }
    finally { setPending(false); }
  }

  if (credentials) return <Credentials system={system} credentials={credentials} done={() => { forget(); reload(); }} />;
  return <form className="od-connect" onSubmit={submit} aria-busy={pending} aria-label={`Ligar a ${system.name}`}>
    <ol className="od-steps">
      {system.steps.map(step => <li key={step}>{step}</li>)}
      <li>Copie o Merchant ID que a {system.name} mostra e cole abaixo.</li>
      <li>Gere as credenciais aqui, cole lá e clique em “{system.save}”.</li>
    </ol>
    <FormField label="Merchant ID" id={`${system.provider}-merchant-id`} name="merchantId" autoComplete="off" spellCheck={false}
      value={merchantId} onChange={event => { setMerchantId(event.target.value); setError(null); }} maxLength={120} disabled={pending}
      aria-invalid={merchantId !== "" && !valid} />
    <div className="invite-actions">
      <button className="button primary" type="submit" disabled={!valid || pending}>{pending ? "Gerando…" : "Gerar credenciais"}</button>
    </div>
    {error && <p className="notice error invite-message" role="alert">{error}</p>}
  </form>;
}

/** Linked: the Merchant ID and new credentials (the old ones stop working). */
export function OpenDeliveryDetails({ system, restaurantId, link, canManage, reload }: ProviderCardProps & { system: OpenDeliverySystem }) {
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { credentials, keep, forget } = useCredentials(restaurantId, system.provider);
  const merchantId = link?.externalAccountId ?? "";

  async function regenerate() {
    setPending(true); setError(null);
    try { keep(await generateOpenDeliveryCredentials(restaurantId, system.provider, merchantId)); setAsking(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível gerar as credenciais."); }
    finally { setPending(false); }
  }

  if (credentials) return <Credentials system={system} credentials={credentials} done={() => { forget(); reload(); }} />;
  return <div className="od-details">
    <p className="integration-detail">Merchant ID: <code>{merchantId}</code></p>
    {canManage && !asking && <button type="button" className="text-button" onClick={() => setAsking(true)}>Gerar novas credenciais</button>}
    {canManage && asking && <div className="integration-confirm" role="group" aria-label="Gerar novas credenciais">
      <p>As credenciais atuais param de valer na hora. Os pedidos só voltam a entrar depois que você colar as novas na {system.name}.</p>
      <div className="invite-actions">
        <button type="button" className="button invite-secondary" disabled={pending} onClick={() => setAsking(false)}>Cancelar</button>
        <button type="button" className="button primary" disabled={pending || !merchantId} onClick={() => void regenerate()}>
          {pending ? "Gerando…" : "Gerar novas"}</button>
      </div>
    </div>}
    {error && <p className="notice error invite-message" role="alert">{error}</p>}
  </div>;
}
