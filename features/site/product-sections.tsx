import Image from "next/image";
import { clientFeatures, courierExtras, courierScreens, storeFeatures, type Feature } from "./content";
import { CheckGlyph } from "./site-icons";

/** The three sides of the system: store panel, courier app and the customer's tracking page. */
export function ProductSections() {
  return (
    <>
      <section className="site-band site-store" id="loja">
        <div className="site-wrap site-split">
          <div>
            <span className="site-tag">Para a loja</span>
            <h2>Um painel que mostra o que fazer agora</h2>
            <p className="site-lead">
              Pedidos, rotas e motoboys na mesma tela. O que está atrasado fica em vermelho, o que está esperando
              liberação fica no topo.
            </p>
            <FeatureList items={storeFeatures} />
          </div>
          <div className="site-duo">
            <div className="site-shot">
              <Image src="/site/montagem-automatica.webp" width={1200} height={1024} sizes="(max-width: 900px) 70vw, 520px"
                alt="Montagem automática: duas rotas propostas com número de entregas, tempo, distância e aviso de atraso previsto." />
            </div>
            <div className="site-phone">
              <Image src="/site/painel-celular.webp" width={700} height={1340} sizes="200px"
                alt="Painel da loja aberto no celular, com abas Pedidos, Montagem e Motoboys." />
            </div>
          </div>
        </div>
      </section>

      <section className="site-band site-courier" id="motoboy">
        <div className="site-wrap">
          <span className="site-tag">Para o motoboy</span>
          <h2>Um app feito para usar com a moto parada, em poucos toques</h2>
          <p className="site-lead">
            O motoboy faz o próprio cadastro, entra na fila da loja e recebe a rota no celular. Tudo o que ele precisa
            para entregar está numa tela só.
          </p>
          <div className="site-phones">
            {courierScreens.map(screen => (
              <figure key={screen.src}>
                <div className="site-phone"><Image src={screen.src} width={390} height={844} sizes="280px" alt={screen.alt} /></div>
                <figcaption><strong>{screen.title}</strong>{screen.text}</figcaption>
              </figure>
            ))}
          </div>
          <ul className="site-chips">{courierExtras.map(extra => <li key={extra}>{extra}</li>)}</ul>
        </div>
      </section>

      <section className="site-band" id="cliente">
        <div className="site-wrap site-split site-split-reverse">
          <div className="site-phone site-client-phone">
            <Image src="/site/rastreio.webp" width={700} height={778} sizes="320px"
              alt="Página de acompanhamento do cliente: Seu pedido está a caminho, com as etapas e o aviso de uma entrega antes da sua." />
          </div>
          <div>
            <span className="site-tag">Para o cliente</span>
            <h2>O cliente sabe onde está o pedido, e para de ligar</h2>
            <p className="site-lead">
              Quando a rota sai, o cliente recebe um link. Ele abre no navegador, sem conta e sem baixar aplicativo.
            </p>
            <FeatureList items={clientFeatures} />
            <p className="site-bubble">Já estou na rua! Faço 1 entrega antes da sua e depois vou até você.</p>
          </div>
        </div>
      </section>
    </>
  );
}

function FeatureList({ items }: { items: Feature[] }) {
  return (
    <ul className="site-features">
      {items.map(item => (
        <li key={item.title}>
          <CheckGlyph />
          <div><strong>{item.title}</strong><span>{item.text}</span></div>
        </li>
      ))}
    </ul>
  );
}
