import { shortTime } from "@/lib/integrations/store-integrations";

/**
 * iFood, as it works today: the RpmDelivery team links the store (in the platform's settings, never
 * the store itself), and the panel reads iFood every 30 s. This card only shows it.
 */
export function IfoodCard({ ifood }: { ifood: { lastReadAt: string | null } | null }) {
  const last = shortTime(ifood?.lastReadAt ?? null);
  return <section className="invite-card integration-card" aria-labelledby="integration-ifood">
    <div className="integration-head">
      <h2 id="integration-ifood">iFood</h2>
      <span className="integration-badge" data-tone={ifood ? "on" : "off"}>{ifood ? "Ligado" : "Desligado"}</span>
    </div>
    <p>Os pedidos de entrega própria que a loja aceita no iFood entram sozinhos, e o motoboy, a saída e a chegada voltam para o iFood.</p>
    <p className="integration-detail" role="status">{ifood
      ? `Ligado pela equipe do RpmDelivery.${last ? ` Última leitura às ${last}.` : ""} O painel lê o iFood a cada 30 segundos enquanto está aberto.`
      : "Quem liga o iFood é a equipe do RpmDelivery. Fale com o suporte para ligar esta loja."}</p>
  </section>;
}
