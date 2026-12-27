"use client";

import { useEffect } from "react";
import { WorkspaceStatus } from "@/components/workspace-status";
import { useWorkspace } from "@/hooks/use-workspace";
import { SignOut } from "@/features/auth/sign-out";
import { Operations } from "@/features/operations/operations";
import { useShell } from "@/features/shell/shell-context";

export function Dashboard() {
  const { state, retry, recheck } = useWorkspace("dashboard");
  const { returns } = useShell();
  // Back from another page, where the store's name may have changed.
  useEffect(() => { if (returns) void recheck(); }, [returns, recheck]);
  if (state.status !== "ready" || !state.restaurant)
    return (
      <WorkspaceStatus
        message={state.status === "error" ? state.message : undefined}
        retry={retry}
      />
    );
  return (
    <Operations
      courierManagementHref="/motoboys"
      storeHref="/loja"
      reportsHref="/relatorios"
      integrationsHref="/integracoes"
      adminHref={state.admin ? "/administracao" : undefined}
      key={state.restaurant.id}
      restaurantId={state.restaurant.id}
      restaurantName={state.restaurant.name}
      email={state.user.email}
      accountAction={<SignOut className="ops-primary" label="Sair da conta" />}
    />
  );
}
