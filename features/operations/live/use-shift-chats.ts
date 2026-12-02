"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import {
  CHAT_RETRY_MS, chatLines, chatRefusal, newClientId, parseChatMessage, parseChatView, parseCustomerChatView, settleOutgoing,
  type ChatView, type CustomerChatView, type Outgoing,
} from "./chat";

export type ChatScreen = null | { kind: "list" } | { kind: "chat"; shiftId: string } | { kind: "customer"; deliveryId: string };

/**
 * The store's side of the chat. The open conversation is read again with every board read (every
 * 5 s, and at once on the live signal); opening it marks the courier's messages as seen. A message
 * that gets no answer (no internet) keeps its clock and is sent again every 10 s and as soon as the
 * browser is back online, with the same client id; one the server refuses says why.
 */
export function useShiftChats(enabled: boolean, receivedAt: number) {
  const [screen, setScreen] = useState<ChatScreen>(null);
  const [view, setView] = useState<ChatView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [outbox, setOutbox] = useState<Record<string, Outgoing[]>>({});
  const latestOutbox = useRef(outbox);
  const sending = useRef(new Set<string>());
  const marked = useRef("");
  const shiftId = screen?.kind === "chat" ? screen.shiftId : null;

  useEffect(() => { latestOutbox.current = outbox; }, [outbox]);

  // A courier ↔ customer conversation, read only, again after every board read.
  const deliveryId = screen?.kind === "customer" ? screen.deliveryId : null;
  const [customer, setCustomer] = useState<CustomerChatView | null>(null);
  useEffect(() => {
    if (!enabled || !deliveryId) return;
    let active = true;
    void getSupabase().rpc("get_delivery_chat", { p_delivery_id: deliveryId }).then(({ data, error }) => {
      if (!active) return;
      const fresh = error ? null : parseCustomerChatView(data);
      setLoadFailed(!fresh);
      if (fresh) setCustomer(fresh);
    });
    return () => { active = false; };
  }, [enabled, deliveryId, receivedAt]);

  // Read the open conversation, again after every board read.
  useEffect(() => {
    if (!enabled || !shiftId) return;
    let active = true;
    void getSupabase().rpc("get_shift_chat", { p_shift_id: shiftId }).then(({ data, error }) => {
      if (!active) return;
      const fresh = error ? null : parseChatView(data);
      if (!fresh) { setLoadFailed(true); return; }
      setLoadFailed(false);
      setView(fresh);
      setOutbox(current => current[shiftId]?.length
        ? { ...current, [shiftId]: settleOutgoing(current[shiftId], fresh) } : current);
    });
    return () => { active = false; };
  }, [enabled, shiftId, receivedAt]);

  // Open and on screen: what the courier sent is seen (the courier's app shows two ticks).
  const lastIncoming = view?.messages.filter(message => message.from === "COURIER").at(-1)?.id ?? "";
  useEffect(() => {
    if (!enabled || !view || view.unread === 0 || document.visibilityState === "hidden") return;
    const key = `${view.shiftId}:${lastIncoming}`;
    if (marked.current === key) return;
    marked.current = key;
    // The request only goes out once its result is asked for.
    void getSupabase().rpc("mark_shift_chat_read", { p_shift_id: view.shiftId }).then(() => undefined);
  }, [enabled, view, lastIncoming]);

  const deliver = useCallback(async (target: string, message: Outgoing) => {
    if (sending.current.has(message.clientId)) return;
    sending.current.add(message.clientId);
    try {
      const { data, error } = await getSupabase().rpc("send_shift_message",
        { p_shift_id: target, p_body: message.body, p_client_id: message.clientId });
      if (error) {
        const refusal = chatRefusal(error.code);
        // No answer: it keeps the clock and goes again later.
        if (refusal) setOutbox(current => ({ ...current, [target]: (current[target] ?? []).map(item =>
          item.clientId === message.clientId ? { ...item, failed: refusal } : item) }));
        return;
      }
      // An odd answer keeps the clock: the next read of the conversation settles it.
      const saved = parseChatMessage(data);
      if (!saved) return;
      setView(current => current && current.shiftId === target && !current.messages.some(m => m.clientId === saved.clientId)
        ? { ...current, messages: [...current.messages, saved] } : current);
      setOutbox(current => ({ ...current, [target]: (current[target] ?? []).filter(item => item.clientId !== message.clientId) }));
    } catch {
      // Same as no answer.
    } finally {
      sending.current.delete(message.clientId);
    }
  }, []);

  // Messages waiting for the internet go again every 10 s, and when the browser is back online.
  useEffect(() => {
    if (!enabled) return;
    const again = () => {
      for (const [target, waiting] of Object.entries(latestOutbox.current))
        for (const message of waiting) if (!message.failed) void deliver(target, message);
    };
    const timer = window.setInterval(again, CHAT_RETRY_MS);
    window.addEventListener("online", again);
    return () => { window.clearInterval(timer); window.removeEventListener("online", again); };
  }, [enabled, deliver]);

  const send = useCallback((text: string) => {
    const body = text.trim();
    if (!shiftId || !body) return;
    const message: Outgoing = { clientId: newClientId(), body, createdAt: Date.now() };
    setOutbox(current => ({ ...current, [shiftId]: [...(current[shiftId] ?? []), message] }));
    void deliver(shiftId, message);
  }, [shiftId, deliver]);

  const retry = useCallback((clientId: string) => {
    if (!shiftId) return;
    const message = latestOutbox.current[shiftId]?.find(item => item.clientId === clientId);
    if (!message) return;
    const again = { ...message, failed: undefined };
    setOutbox(current => ({ ...current, [shiftId]: (current[shiftId] ?? []).map(item => item.clientId === clientId ? again : item) }));
    void deliver(shiftId, again);
  }, [shiftId, deliver]);

  const discard = useCallback((clientId: string) => {
    if (!shiftId) return;
    setOutbox(current => ({ ...current, [shiftId]: (current[shiftId] ?? []).filter(item => item.clientId !== clientId) }));
  }, [shiftId]);

  const open = useCallback((target: string) => {
    setView(current => current?.shiftId === target ? current : null);
    setLoadFailed(false);
    setScreen({ kind: "chat", shiftId: target });
  }, []);
  const openList = useCallback(() => setScreen({ kind: "list" }), []);
  const openCustomer = useCallback((target: string) => {
    setCustomer(current => current?.deliveryId === target ? current : null);
    setLoadFailed(false);
    setScreen({ kind: "customer", deliveryId: target });
  }, []);
  const close = useCallback(() => setScreen(null), []);

  const shown = view && view.shiftId === shiftId ? view : null;
  const lines = useMemo(() => chatLines(shown, shiftId ? outbox[shiftId] ?? [] : [], "STORE"), [shown, shiftId, outbox]);
  const waiting = Object.values(outbox).reduce((sum, list) => sum + list.filter(item => !item.failed).length, 0);
  const customerShown = customer && customer.deliveryId === deliveryId ? customer : null;
  return { screen, view: shown, customer: customerShown, loadFailed, lines, waiting, open, openList, openCustomer, close, send, retry, discard };
}

export type ShiftChats = ReturnType<typeof useShiftChats>;
