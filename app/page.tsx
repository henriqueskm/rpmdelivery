import type { Metadata } from "next";
import { LandingPage } from "@/features/site/landing-page";

export const metadata: Metadata = {
  title: "RpmDelivery · Entregas com motoboy próprio",
  description:
    "Sistema de entregas com motoboy próprio para restaurantes: pedidos de todos os canais num painel, rotas montadas, app do motoboy e acompanhamento do cliente.",
};

export default function Home() {
  return <LandingPage />;
}
