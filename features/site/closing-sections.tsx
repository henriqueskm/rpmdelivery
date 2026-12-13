import Link from "next/link";
import { Brand } from "@/components/brand";
import { contact, courierAppHref, courierLoginHref, gains, integrations, storePanelHref } from "./content";
import { PrinterGlyph } from "./site-icons";

/** Benefits, integrations, contact and footer. */
export function ClosingSections() {
  return (
    <>
      <section className="site-band site-gains" id="vantagens">
        <div className="site-wrap">
          <h2>O que muda no dia a dia da loja</h2>
          <div className="site-gain-list">
            {gains.map(gain => <div key={gain.title}><strong>{gain.title}</strong><p>{gain.text}</p></div>)}
          </div>
        </div>
      </section>

      <section className="site-band" id="integracoes">
        <div className="site-wrap">
          <h2>Os pedidos entram sozinhos</h2>
          <p className="site-lead">
            Ligue o sistema onde a loja já recebe pedidos. O pedido entra em “Aguardando despacho”, e a saída e a
            entrega voltam para lá.
          </p>
          <ul className="site-integrations">
            {integrations.map(item => (
              <li key={item.name}>
                <strong>{item.name}</strong>
                <span>{item.text}</span>
                <em data-status={item.status === "Disponível" ? "ready" : "soon"}>{item.status}</em>
              </li>
            ))}
          </ul>
          <div className="site-printer">
            <PrinterGlyph />
            <p>
              <strong>Usa outro sistema?</strong> O programa RPM Impressora fica no computador da loja e lê o cupom que
              já é impresso. Funciona hoje com cupons do iFood, Cardápio Web, Anota AI e 99Food.
            </p>
          </div>
        </div>
      </section>

      <section className="site-band site-contact" id="contato">
        <div className="site-wrap">
          <h2>Quer ver o RpmDelivery funcionando na sua loja?</h2>
          <p>A gente mostra o painel, instala o programa da impressora e cadastra seus motoboys com você.</p>
          <div className="site-cta">
            <a className="site-btn site-primary" href={contact.whatsappHref} target="_blank" rel="noopener noreferrer">
              Falar no WhatsApp
            </a>
            <a className="site-btn site-ghost" href={`mailto:${contact.email}`}>Mandar e-mail</a>
          </div>
          <p className="site-contact-lines">
            WhatsApp {contact.whatsappLabel} · {contact.email}
          </p>
        </div>
      </section>

      <footer className="site-footer">
        <div className="site-wrap site-footer-row">
          <Brand light />
          <Link prefetch={false} href={storePanelHref}>Painel da loja</Link>
          <Link prefetch={false} href={courierLoginHref}>Sou motoboy</Link>
          <a href={courierAppHref}>Baixar o app do motoboy</a>
          <Link prefetch={false} href="/privacidade">Privacidade</Link>
          <span>Telas com dados de demonstração.</span>
        </div>
      </footer>
    </>
  );
}
