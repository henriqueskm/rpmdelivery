"use client";
import { useEffect, useState } from "react";
import { confirmationIn, returnNotice, type ReturnNotice } from "@/lib/integrations/cardapio-web";
import { confirmCardapioWebConnection } from "@/services/cardapio-web";

// Kept while the page is open: the card switches from Conectar to the connected details when the
// link appears, and the message must survive that switch.
let shown: ReturnNotice | null = null;

/**
 * Back from Cardápio Web (or from the CW App Store's Instalar): read once from the address, which is
 * then cleaned, so a reload does not repeat it. ?cardapio-web=confirmar links the store now, with
 * the signed-in user, and reloads the page's links. The card opens to show what came of it.
 */
export function useCardapioWebReturn(reload: () => void, callAttention: () => void): ReturnNotice | null {
  const [notice, setNotice] = useState<ReturnNotice | null>(shown);
  useEffect(() => {
    const search = window.location.search;
    if (!new URLSearchParams(search).get("cardapio-web")) return;
    const url = new URL(window.location.href);
    for (const key of ["cardapio-web", "motivo", "conexao"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    const show = (value: ReturnNotice | null) => { shown = value; setNotice(value); };
    const confirm = confirmationIn(search);
    if (!confirm) { show(returnNotice(search)); return; }
    show({ tone: "ok", text: "Terminando a conexão com o Cardápio Web…" });
    confirmCardapioWebConnection(confirm).then(
      () => { show(returnNotice("?cardapio-web=ligado")); reload(); },
      cause => show({ tone: "error", text: cause instanceof Error ? cause.message : "Não foi possível terminar a conexão." }));
  }, [reload]);
  useEffect(() => { if (notice) callAttention(); }, [notice, callAttention]);
  return notice;
}

export function ReturnMessage({ notice }: { notice: ReturnNotice | null }) {
  if (!notice) return null;
  return <p className={notice.tone === "error" ? "notice error" : "notice"} role={notice.tone === "error" ? "alert" : "status"}>{notice.text}</p>;
}
