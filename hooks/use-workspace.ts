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

/** How often an open page asks again: the approval opens the panel by itself, a suspension closes it. */
const RECHECK_MS: Partial<Record<Destination, number>> = { waiting: 15_000, dashboard: 300_000 };

export function useWorkspace(destination: Destination) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  // Conta já carregada nesta tela. Ao voltar à aba o Supabase renova a sessão e avisa SIGNED_IN
  // de novo, para a mesma conta: isso não é login novo e não pode remontar a tela.
  const loadedUserId = useRef<string | null>(null);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const client = getSupabase();
        const { data, error } = await client.auth.getUser();
        if (!active) return;
        if (!data.user) {
          if (
            !error ||
            error.name === "AuthSessionMissingError" ||
            error.status === 401 ||
            error.status === 403
          ) {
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
        const access = await loadAccess(data.user.id);
        if (!active) return;
        const target = elsewhere(destination, access);
        if (target) {
          router.replace(target);
          return;
        }
        loadedUserId.current = data.user.id;
        setState({ status: "ready", user: data.user, restaurant: access.store, admin: access.admin });
      } catch (cause) {
        if (active)
          setState({
            status: "error",
            message:
              cause instanceof Error
                ? cause.message
                : "Não foi possível carregar sua conta.",
          });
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
          router.replace("/login");
        }
        // Só recarrega se entrou outra conta (ou se nada carregou ainda).
        if (event === "SIGNED_IN" && session?.user.id !== loadedUserId.current) retry();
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
