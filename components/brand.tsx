import Link from "next/link";

/**
 * The RpmDelivery logo, a link. On the store's pages it leads back to the dispatch panel
 * (href="/dashboard"); elsewhere to the start page, which is the sign-in.
 */
export function Brand({ light = false, href = "/" }: { light?: boolean; href?: string }) {
  return (
    <Link
      href={href}
      className={`brand ${light ? "brand-light" : ""}`}
      aria-label={href === "/dashboard" ? "RpmDelivery — voltar ao painel" : "RpmDelivery — início"}
    >
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <path d="M7 10h12l-4 6h10L14 26l3-8H7l4-5H7Z" fill="currentColor" />
        </svg>
      </span>
      <span>
        Rpm<span className="brand-delivery">Delivery</span>
      </span>
    </Link>
  );
}
