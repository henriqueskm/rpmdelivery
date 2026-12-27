"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";
import { loadAccess, type Access, type StoreAccess } from "@/services/access";
import type { User } from "@supabase/supabase-js";
import { readInvite } from "@/lib/invitations/context";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; user: User; restaurant: StoreAccess | null; admin: boolean };

/** dashboard: the store's pages. waiting: /aguardando. admin: /administracao. */
export type Destination = "onboarding" | "dashboard" | "waiting" | "admin";

/** Where this account belongs, when it is not the page it opened. */
function elsewhere(destination: Destination, { admin, store }: Access) {
  if (destination === "admin") return admin ? null : "/onboarding";
  if (!store) {
    if (admin) return "/administracao";
    return destination === "onboarding" ? null : "/onboarding";
  }
  const home: Destination = store.status === "ACTIVE" ? "dashboard" : "waiting";
  if (destination === home) return null;
  return home === "dashboard" ? "/dashboard" : "/aguardando";
}

/**
 * The account this tab already checked, so the next page of the store opens at once instead of waiting
 * for the same two answers. Memory of the tab only: a reload starts from nothing, and leaving the
 * account clears it. Every page still checks again in the background, and what each account may read is
 * decided by the database, never by this.
 */
let checked: { user: User; access: Access } | null = null;

function startingState(destination: Destination): State {
  // Only when it is where this account belongs: anything else waits for a fresh answer.
  if (!checked || elsewhere(destination, checked.access)) return { status: "loading" };
  return { status: "ready", user: checked.user, restaurant: checked.access.store, admin: checked.access.admin };
}

/** How often an open page asks again: the approval opens the panel by itself, a suspension closes it. */
const RECHECK_MS: Partial<Record<Destination, number>> = { waiting: 15_000, dashboard: 300_000 };

export function useWorkspace(destination: Destination) {
  const router = useRouter();
  const [state, setState] = useState<State>(() => startingState(destination));
  const [attempt, setAttempt] = useState(0);
  // Conta já carregada nesta tela. Ao voltar à aba o Supabase renova a sessão e avisa SIGNED_IN
  // de novo, para a mesma conta: isso não é login novo e não pode remontar a tela.
  const loadedUserId = useRef<string | null>(state.status === "ready" ? state.user.id : null);
  // A check under way, and whose (unknown until the device's session is read).
  const asking = useRef<{ userId?: string } | null>(null);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      const mine: { userId?: string } = {};
      asking.current = mine;
      try {
        const client = getSupabase();
        // The two answers are asked for together; the session on this device says whose access to ask.
        const session = (await client.auth.getSession()).data.session;
        mine.userId = session?.user.id;
        const asked = session && loadAccess(session.user.id);
        // Someone else entered on this device meanwhile: nothing of the last account stays on screen.
        if (active && checked && checked.user.id !== session?.user.id) { checked = null; setState({ status: "loading" }); }
        asked?.catch(() => { /* Reported below, after the account itself. */ });
        const { data, error } = await client.auth.getUser();
        if (!active) return;
        if (!data.user) {
          if (
            !error ||
            error.name === "AuthSessionMissingError" ||
            error.status === 401 ||
            error.status === 403
          ) {
            checked = null;
            router.replace("/login");
            return;
          }
          throw new Error(
            "Não foi possível verificar seu acesso. Confira sua conexão.",
          );
        }
        if (destination === "onboarding" && readInvite()) {
          router.replace("/convite");
          return;
        }
        const access = await (asked && session.user.id === data.user.id ? asked : loadAccess(data.user.id));
        if (!active) return;
        checked = { user: data.user, access };
        const target = elsewhere(destination, access);
        if (target) {
          router.replace(target);
          return;
        }
        loadedUserId.current = data.user.id;
        const next: State = { status: "ready", user: data.user, restaurant: access.store, admin: access.admin };
        // The same answer again changes nothing: the page keeps what it loaded and what was typed.
        setState(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
      } catch (cause) {
        // A page already open from the last check stays: without connection now, the next check tries again.
        if (active)
          setState(current => current.status === "ready" ? current : {
            status: "error",
            message:
              cause instanceof Error
                ? cause.message
                : "Não foi possível carregar sua conta.",
          });
      } finally {
        if (asking.current === mine) asking.current = null;
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [attempt, destination, router]);

  useEffect(() => {
    try {
      const { data } = getSupabase().auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT") {
          loadedUserId.current = null;
          checked = null;
          router.replace("/login");
        }
        if (event !== "SIGNED_IN") return;
        // Opening a page also says SIGNED_IN: the check already under way is for this same account.
        const pending = asking.current;
        if (pending && (!pending.userId || pending.userId === session?.user.id)) return;
        // Só recarrega se entrou outra conta (ou se nada carregou ainda).
        if (session?.user.id !== loadedUserId.current) retry();
      });
      return () => data.subscription.unsubscribe();
    } catch {
      /* A configuração ausente é apresentada pelo carregamento acima. */
    }
  }, [router, retry]);

  const userId = state.status === "ready" ? state.user.id : null;
  /** Asks again without leaving the screen: the store's name, or where this account belongs, may have changed. */
  const recheck = useCallback(async () => {
    if (!userId) return;
    try {
      const access = await loadAccess(userId);
      // The next page opens from this: without it, it would show the old name for an instant.
      if (checked?.user.id === userId) checked = { user: checked.user, access };
      const target = elsewhere(destination, access);
      if (target) { router.replace(target); return; }
      setState(current => current.status === "ready" && current.user.id === userId
        ? { ...current, restaurant: access.store, admin: access.admin } : current);
    } catch { /* Sem conexão agora: tenta na próxima. */ }
  }, [userId, destination, router]);
  useEffect(() => {
    const every = RECHECK_MS[destination];
    if (!userId || !every) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void recheck();
    }, every);
    return () => clearInterval(timer);
  }, [userId, destination, recheck]);

  return { state, retry, recheck };
}
