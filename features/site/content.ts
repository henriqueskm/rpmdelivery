// Text and links of the public site (rpmdelivery.com.br). Kept apart from the markup so copy changes stay small.
import type { SiteImageName } from "./site-image";

const whatsappNumber = "5511916178326";

/** The RPM's WhatsApp, with the message ready to send. */
export const whatsapp = (text: string) => `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(text)}`;

export const contact = {
  whatsappLabel: "(11) 91617-8326",
  whatsappHref: whatsapp("Olá! Quero conhecer o RpmDelivery."),
  email: "rpmdelivery.contato@gmail.com",
};

export const storePanelHref = "/dashboard";
/** The panel with example data, full screen (public/site/simulacao). */
export const simulationHref = "/simulacao";
export const courierLoginHref = "/login?perfil=motoboy";
export const courierAppHref = "https://github.com/henriqueskm/rpmdelivery/releases/latest/download/RpmDelivery-Motoboy.apk";

export const sections = [
  ["como-funciona", "Como funciona"],
  ["loja", "Para a loja"],
  ["motoboy", "Para o motoboy"],
  ["cliente", "Para o cliente"],
  ["integracoes", "Integrações"],
] as const;

export type StepIcon = "order" | "route" | "moto" | "phone";

export const steps: { icon: StepIcon; title: string; text: string }[] = [
  { icon: "order", title: "O pedido entra", text: "Vem do iFood, do cardápio digital, da impressora ou é lançado no balcão em segundos. Já aparece com o prazo de entrega." },
  { icon: "route", title: "A rota é montada", text: "O sistema sugere rotas juntando pedidos da mesma rua e do mesmo bairro, sem atrasar quem tem pressa. A loja confere e libera." },
  { icon: "moto", title: "O motoboy entrega", text: "Recebe a rota no app, abre a navegação com um toque, vê quanto cobrar e confirma cada entrega na porta." },
  { icon: "phone", title: "O cliente acompanha", text: "Recebe um link pelo WhatsApp e vê quando o pedido saiu, quantas entregas faltam e quando o motoboy chegou." },
];

export type Feature = { title: string; text: string };

export const storeFeatures: Feature[] = [
  { title: "Prazo de cada pedido à vista", text: "Uma barra mostra quanto tempo resta; perto do limite fica amarela, vencido fica vermelho." },
  { title: "Montagem automática de rotas", text: "Sugere rotas com tempo e distância estimados e avisa antes se algum pedido vai atrasar." },
  { title: "Fila justa de motoboys", text: "Quem chegou primeiro sai primeiro. A loja vê quem está livre, em rota ou voltando." },
  { title: "Fechamento do dia e relatórios", text: "Quanto cada motoboy recebe, relatório das entregas e mapa de calor dos pedidos." },
];

export const courierScreens: { image: SiteImageName; title: string; text: string; alt: string }[] = [
  { image: "app-rota", title: "A entrega da vez", text: "Endereço, observação, quanto cobrar e como. Desliza para confirmar.", alt: "Tela Minha rota com cliente, endereço, prazo, forma de pagamento e botão de deslizar." },
  { image: "app-resumo", title: "O dia na palma da mão", text: "Entregas feitas, valor da encosta e quanto ele tem a receber hoje.", alt: "Resumo de hoje aberto sobre a rota: R$ 58,00 a receber, 4 entregas, encosta e valor das entregas." },
  { image: "app-chat", title: "Conversa com a loja", text: "Respostas prontas como “Estou chegando”, sem precisar ligar.", alt: "Conversa entre o motoboy e a loja, com respostas rápidas como Estou chegando." },
];

export const courierExtras = [
  "Navegação no Google Maps com um toque",
  "Confirma a entrega mesmo sem internet",
  "Avisa a loja quando o GPS está desligado",
  "Aviso quando a rota é liberada",
];

export const clientFeatures: Feature[] = [
  { title: "Etapas claras", text: "Preparo, a caminho, chegando e entregue, com quantas entregas faltam antes da dele." },
  { title: "Mapa quando ele é o próximo", text: "Antes disso, aparece só a região aproximada do motoboy." },
  { title: "“O entregador chegou”", text: "Aviso na hora em que o motoboy está na porta, e conversa direta com ele." },
];

export const gains: Feature[] = [
  { title: "Menos telefone tocando", text: "O cliente acompanha pelo link e vê quando o motoboy chegou, em vez de ligar para perguntar." },
  { title: "Rotas prontas em segundos", text: "Num teste com 40 pedidos de uma vez, as sugestões de rota abriram em menos de 1 segundo." },
  { title: "Acerto do motoboy sem caderno", text: "Cada entrega fica registrada, e o fechamento do dia mostra quanto pagar a cada um." },
];

export type IntegrationStatus = "Disponível" | "Em homologação" | "Em breve";

export const integrations: { name: string; text: string; status: IntegrationStatus }[] = [
  { name: "iFood", text: "Pedidos de entrega própria, com código de entrega.", status: "Em homologação" },
  { name: "Saipos", text: "Quando a loja pede entregador, o pedido entra no RpmDelivery.", status: "Em homologação" },
  { name: "Cardápio Web", text: "Pedidos do cardápio e dos apps ligados a ele.", status: "Em homologação" },
  { name: "Anota AI", text: "Pedidos de entrega direto do Anota AI.", status: "Em breve" },
  { name: "Suitable", text: "Pelo padrão Open Delivery, como a Saipos.", status: "Em breve" },
  { name: "99Food", text: "Pedidos de entrega própria da 99Food.", status: "Em breve" },
  { name: "Balcão e telefone", text: "Pedido rápido lançado pela loja em poucos campos.", status: "Disponível" },
];
