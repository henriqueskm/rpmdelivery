"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";
import { findRestaurant, type Restaurant } from "@/services/restaurant";
import type { User } from "@supabase/supabase-js";
import { readInvite } from "@/lib/invitations/context";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; user: User; restaurant: Restaurant | null };

export function useWorkspace(destination: "onboarding" | "dashboard") {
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
        const restaurant = await findRestaurant(data.user.id);
        if (!active) return;
        if (destination === "onboarding" && restaurant) {
          router.replace("/dashboard");
          return;
        }
        if (destination === "dashboard" && !restaurant) {
          router.replace("/onboarding");
          return;
        }
        loadedUserId.current = data.user.id;
        setState({ status: "ready", user: data.user, restaurant });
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

  return { state, retry };
}
