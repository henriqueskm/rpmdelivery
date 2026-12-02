"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import {
  CHAT_READ_MS, CHAT_RETRY_MS, chatLines, chatRefusal, parseChatMessage, parseTrackingChat, settleOutgoing,
  type Outgoing, type TrackingChat,
} from "@/lib/tracking/chat";

/**
 * The customer's side of the chat. While it is open (and the tab visible) the conversation is read
 * every 5 s; opening it marks the courier's messages as seen. A message that gets no answer (no
 * internet) keeps its clock and is sent again every 10 s and as soon as the phone is back online,
 * with the same client id; one the server refuses says why.
 */
export function useTrackingChat(token: string, isOpen: boolean) {
  const [chat, setChat] = useState<TrackingChat | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const latestOutbox = useRef(outbox);
  const sending = useRef(new Set<string>());
  const marked = useRef("");

  useEffect(() => { latestOutbox.current = outbox; }, [outbox]);

  // Read while open: at once, then every 5 s; a hidden tab waits until it is visible again.
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    let timer: number | undefined;
    async function read() {
      timer = undefined;
      if (document.visibilityState !== "hidden") {
        try {
          const { data, error } = await getSupabase().rpc("get_tracking_chat", { p_token: token }).retry(false);
          if (!active) return;
          const fresh = error ? null : parseTrackingChat(data);
          setLoadFailed(!fresh);
          if (fresh) {
            setChat(fresh);
            setOutbox(current => current.length ? settleOutgoing(current, fresh) : current);
          }
        } catch {
          if (active) setLoadFailed(true);
        }
      }
      if (active) timer = window.setTimeout(read, CHAT_READ_MS);
    }
    const visible = () => { if (document.visibilityState === "visible" && timer !== undefined) { window.clearTimeout(timer); void read(); } };
    void read();
    document.addEventListener("visibilitychange", visible);
    return () => { active = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", visible); };
  }, [token, isOpen]);

  // Open and on screen: what the courier sent is seen (the courier's app shows two ticks).
  const lastIncoming = chat?.messages.filter(message => message.from === "COURIER").at(-1)?.id ?? "";
  useEffect(() => {
    if (!isOpen || !chat || chat.unread === 0 || document.visibilityState === "hidden") return;
    if (marked.current === lastIncoming) return;
    marked.current = lastIncoming;
    // The request only goes out once its result is asked for.
    void getSupabase().rpc("mark_tracking_chat_read", { p_token: token }).then(() => undefined);
  }, [token, isOpen, chat, lastIncoming]);

  const deliver = useCallback(async (message: Outgoing) => {
    if (sending.current.has(message.clientId)) return;
    sending.current.add(message.clientId);
    try {
      const { data, error } = await getSupabase().rpc("send_tracking_message",
        { p_token: token, p_body: message.body, p_client_id: message.clientId }).retry(false);
      if (error) {
        const refusal = chatRefusal(error.code, error.message);
        // No answer: it keeps the clock and goes again later.
        if (refusal) setOutbox(current => current.map(item =>
          item.clientId === message.clientId ? { ...item, failed: refusal } : item));
        return;
      }
      // An odd answer keeps the clock: the next read of the conversation settles it.
      const saved = parseChatMessage(data);
      if (!saved) return;
      setChat(current => current && !current.messages.some(m => m.clientId === saved.clientId)
        ? { ...current, messages: [...current.messages, saved] } : current);
      setOutbox(current => current.filter(item => item.clientId !== message.clientId));
    } catch {
      // Same as no answer.
    } finally {
      sending.current.delete(message.clientId);
    }
  }, [token]);

  // Messages waiting for the internet go again every 10 s, and when the phone is back online.
  useEffect(() => {
    const again = () => { for (const message of latestOutbox.current) if (!message.failed) void deliver(message); };
    const timer = window.setInterval(again, CHAT_RETRY_MS);
    window.addEventListener("online", again);
    return () => { window.clearInterval(timer); window.removeEventListener("online", again); };
  }, [deliver]);

  const send = useCallback((text: string) => {
    const body = text.trim();
    if (!body) return;
    const message: Outgoing = { clientId: crypto.randomUUID(), body, createdAt: Date.now() };
    setOutbox(current => [...current, message]);
    void deliver(message);
  }, [deliver]);

  const retry = useCallback((clientId: string) => {
    const message = latestOutbox.current.find(item => item.clientId === clientId);
    if (!message) return;
    const again = { ...message, failed: undefined };
    setOutbox(current => current.map(item => item.clientId === clientId ? again : item));
    void deliver(again);
  }, [deliver]);

  const discard = useCallback((clientId: string) => {
    setOutbox(current => current.filter(item => item.clientId !== clientId));
  }, []);

  const lines = useMemo(() => chatLines(chat, outbox), [chat, outbox]);
  return { chat, loadFailed, lines, send, retry, discard };
}

export type TrackingChatState = ReturnType<typeof useTrackingChat>;
