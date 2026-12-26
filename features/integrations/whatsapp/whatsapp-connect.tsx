"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { FormField } from "@/components/form-field";
import { formatStorePhone, isStorePhone, shownPairCode, type WhatsAppNow } from "@/lib/whatsapp/store-whatsapp";
import { connectWhatsApp, readWhatsAppNow } from "@/services/store-whatsapp";

/** The code on screen changes every 20 seconds: always show the newest. */
export const WHATSAPP_CODE_POLL_MS = 3_000;

type Way = "qr" | "code";

/**
 * Links the store's number: a QR code to read with the store's phone or, when the panel is open on that
 * same phone, a code to type in it. Watches until WhatsApp confirms (onConnected) or the code runs out.
 */
export function WhatsAppConnect({ restaurantId, again, onConnected }: {
  restaurantId: string;
  /** The number was linked before and dropped. */
  again: boolean;
  onConnected: () => void;
}) {
  const [now, setNow] = useState<WhatsAppNow | null>(null);
  const [way, setWay] = useState<Way>("qr");
  const [phone, setPhone] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phoneValid = isStorePhone(phone);
  const waiting = now?.status === "CONNECTING";
  const expired = now?.status === "DISCONNECTED";

  const take = useCallback((answer: WhatsAppNow) => {
    setNow(answer);
    if (answer.status === "CONNECTED") onConnected();
  }, [onConnected]);

  useEffect(() => {
    if (!waiting) return;
    let active = true;
    let timer: number;
    const look = async () => {
      const answer = await readWhatsAppNow(restaurantId).catch(() => null);
      if (!active) return;
      if (answer) take(answer);
      timer = window.setTimeout(look, WHATSAPP_CODE_POLL_MS);
    };
    timer = window.setTimeout(look, WHATSAPP_CODE_POLL_MS);
    return () => { active = false; window.clearTimeout(timer); };
  }, [waiting, restaurantId, take]);

  async function start(chosen: Way) {
    setPending(true); setError(null); setWay(chosen);
    try { take(await connectWhatsApp(restaurantId, chosen === "code" ? phone : undefined)); }
    catch (cause) { setNow(null); setError(cause instanceof Error ? cause.message : "Não foi possível começar a ligação."); }
    finally { setPending(false); }
  }
  function submitPhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phoneValid && !pending) void start("code");
  }

  if (waiting) return <div className="whatsapp-connect">
    {way === "qr" ? <>
      <ol className="whatsapp-steps">
        <li>No celular da loja, abra o WhatsApp.</li>
        <li>Toque em <strong>Aparelhos conectados</strong> e em <strong>Conectar um aparelho</strong>.</li>
        <li>Aponte a câmera para este código.</li>
      </ol>
      <div className="whatsapp-qr">{now.qrCode
        // eslint-disable-next-line @next/next/no-img-element -- a data URL that changes every 20 seconds
        ? <img src={now.qrCode} alt="Código QR para conectar o WhatsApp da loja" width={240} height={240} />
        : <p role="status">Gerando o código…</p>}</div>
    </> : <>
      <ol className="whatsapp-steps">
        <li>No celular da loja, abra o WhatsApp.</li>
        <li>Toque em <strong>Aparelhos conectados</strong>, em <strong>Conectar um aparelho</strong> e em <strong>Conectar com número de telefone</strong>.</li>
        <li>Digite este código:</li>
      </ol>
      {now.pairCode ? <output className="whatsapp-code" aria-label="Código para digitar no WhatsApp">{shownPairCode(now.pairCode)}</output>
        : <p role="status">Gerando o código…</p>}
    </>}
    <p className="integration-detail" role="status">Esperando o celular confirmar. O código vale por cerca de 3 minutos.</p>
  </div>;

  return <div className="whatsapp-connect">
    {expired && <p className="notice" role="status">{now.reason === "code_timeout"
      ? "O código venceu antes de o celular confirmar. Gere outro."
      : "A ligação não foi concluída. Tente de novo."}</p>}
    <div className="invite-actions">
      <button type="button" className="button primary" disabled={pending} onClick={() => start("qr")}>
        {pending && way === "qr" ? "Gerando o código…" : again ? "Conectar de novo" : "Conectar por QR Code"}
      </button>
    </div>
    <details className="whatsapp-other-way">
      <summary>Estou no celular da loja: usar um código</summary>
      <form onSubmit={submitPhone} aria-label="Conectar com número de telefone">
        <FormField label="Número do WhatsApp da loja" id="whatsapp-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel-national"
          placeholder="(11) 91234-5678" value={phone} disabled={pending} aria-invalid={phone !== "" && !phoneValid}
          onChange={event => { setPhone(formatStorePhone(event.target.value)); setError(null); }} />
        <button type="submit" className="button invite-secondary" disabled={!phoneValid || pending}>
          {pending && way === "code" ? "Gerando o código…" : "Gerar o código"}
        </button>
      </form>
    </details>
    {error && <p className="notice error invite-message" role="alert">{error}</p>}
  </div>;
}
