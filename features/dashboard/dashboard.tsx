"use client";

import { WorkspaceStatus } from "@/components/workspace-status";
import { useWorkspace } from "@/hooks/use-workspace";
import { SignOut } from "@/features/auth/sign-out";
import { PanelPageSkeleton } from "@/features/operations/panel-skeleton";
import { Operations } from "@/features/operations/operations";

export function Dashboard() {
  const { state, retry } = useWorkspace("dashboard");
  if (state.status === "error") return <WorkspaceStatus message={state.message} retry={retry} />;
  if (state.status !== "ready" || !state.restaurant) return <PanelPageSkeleton />;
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
