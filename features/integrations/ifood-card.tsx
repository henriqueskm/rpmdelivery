import { shortTime } from "@/lib/integrations/store-integrations";
import { ServiceCard } from "./service-card";

/**
 * iFood, as it works today: the RpmDelivery team links the store (in the platform's settings, never
 * the store itself), and the panel reads iFood every 30 s. This card only shows it.
 */
export function IfoodCard({ ifood }: { ifood: { lastReadAt: string | null } | null }) {
  const last = shortTime(ifood?.lastReadAt ?? null);
  return <ServiceCard id="integration-ifood" name="iFood" mark="iF" state={{
    label: ifood ? "Ligado" : "Desligado", tone: ifood ? "on" : "off", detail: ifood && last ? `Última leitura às ${last}.` : null,
  }}>
    <p>Os pedidos de entrega própria que a loja aceita no iFood entram sozinhos. O motoboy, a saída e a chegada voltam para o iFood.</p>
    <p>{ifood ? "Ligado pela equipe do RpmDelivery. O painel lê o iFood a cada 30 segundos enquanto está aberto."
      : "Quem liga o iFood é a equipe do RpmDelivery. Fale com o suporte para ligar esta loja."}</p>
  </ServiceCard>;
}
