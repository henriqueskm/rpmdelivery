import { Brand } from "@/components/brand";
import "./skeleton.css";

/**
 * What a page shows until the account is checked: the outline of the page about to open. [card]: the
 * page is a single centered card (signup, waiting for approval), where an outline would look like another
 * page. With a [message], what went wrong and the way to try again.
 */
export function WorkspaceStatus({ message, retry, card = false }: {
  message?: string;
  retry: () => void;
  card?: boolean;
}) {
  if (!message && !card) return <PageSkeleton />;
  return (
    <main className="workspace-status">
      <Brand />
      <div>
        <span className="eyebrow">RpmDelivery</span>
        <h1>{message ? "Vamos tentar de novo?" : "Preparando seu espaço…"}</h1>
        {message ? (
          <>
            <p className="notice error" role="alert">
              {message}
            </p>
            <button className="button primary" onClick={retry}>
              Tentar novamente
            </button>
          </>
        ) : (
          <p role="status">
            <span className="spinner dark" aria-hidden="true" /> Verificando seu
            acesso e restaurante.
          </p>
        )}
      </div>
    </main>
  );
}

/** Title and a few cards: close enough to every store page. */
function PageSkeleton() {
  return (
    <main className="page-skeleton">
      <span className="skeleton skeleton-title" aria-hidden="true" />
      <CardsSkeleton label="Preparando seu espaço…" />
    </main>
  );
}

/** The outline of a page's groups while they load, under the title already in place. */
export function CardsSkeleton({ label }: { label: string }) {
  return (
    <div className="cards-skeleton">
      <p className="skeleton-status" role="status">{label}</p>
      <span className="skeleton skeleton-card" aria-hidden="true" />
      <span className="skeleton skeleton-card" aria-hidden="true" />
    </div>
  );
}
