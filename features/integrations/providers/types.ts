import type { ComponentType } from "react";
import type { IntegrationProvider, StoreIntegration } from "@/lib/integrations/store-integrations";

/** What a system's own pieces of the card receive. reload: read the links again after a change. */
export type ProviderCardProps = {
  restaurantId: string;
  link: StoreIntegration | null;
  canManage: boolean;
  reload: () => void;
  /** Opens the card: there is something on it the store must see now. */
  callAttention: () => void;
};

/**
 * One system on the Integrações page. Each integration owns its file in this folder and changes
 * only it: available turns true when its functions exist, Connect is how the store links it (shown to
 * an owner or manager while it is not connected), Details what it adds once connected. Pausing and
 * disconnecting are the page's own.
 */
export type ProviderDefinition = {
  provider: IntegrationProvider;
  name: string;
  /** Two letters for its square. */
  mark: string;
  /** One line: what comes in and what goes back. */
  summary: string;
  available: boolean;
  Connect?: ComponentType<ProviderCardProps>;
  Details?: ComponentType<ProviderCardProps>;
};
