import type { Metadata } from "next";
import { WaitingStore } from "@/features/onboarding/waiting-store";

export const metadata: Metadata = { title: "Sua loja | RpmDelivery", robots: { index: false } };

export default function WaitingPage() { return <WaitingStore />; }
