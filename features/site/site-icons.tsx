import type { StepIcon } from "./content";

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

const stepPaths: Record<StepIcon, React.ReactNode> = {
  order: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2Z" /><path d="M9 8h6M9 12h6" /></>,
  route: <><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="6" r="2.5" /><path d="M8.5 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" /></>,
  moto: <><circle cx="5.5" cy="17" r="3" /><circle cx="18.5" cy="17" r="3" /><path d="M8.5 17h7l-3-7h-4M15 6h2.5l1 11" /></>,
  phone: <><rect x="6" y="2.5" width="12" height="19" rx="2.5" /><path d="M12 8.5c-1.7 0-3 1.3-3 3 0 2.2 3 4.5 3 4.5s3-2.3 3-4.5c0-1.7-1.3-3-3-3Z" /></>,
};

export function StepGlyph({ icon }: { icon: StepIcon }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}>{stepPaths[icon]}</svg>;
}

export function CheckGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}>
      <circle cx="12" cy="12" r="10" />
      <path d="m7.5 12.3 3 3 6-6.3" strokeWidth={2} />
    </svg>
  );
}

export function PrinterGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}>
      <path d="M7 8V3h10v5" /><rect x="3" y="8" width="18" height="9" rx="2" /><path d="M7 14h10v7H7z" />
    </svg>
  );
}
