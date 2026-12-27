import Link from "next/link";
import { Brand } from "@/components/brand";
import { sections, simulationHref, steps, storePanelHref } from "./content";
import { ClosingSections } from "./closing-sections";
import { ProductSections } from "./product-sections";
import { SiteImage } from "./site-image";
import { StepGlyph } from "./site-icons";
import "./site.css";

/** Public site at "/" (rpmdelivery.com.br): what the system does, with demo screenshots, and the way into the store panel. */
export function LandingPage() {
  return (
    <div className="site">
      <header className="site-top">
        <div className="site-top-row">
          <Brand light />
          <nav aria-label="Seções do site">
            {sections.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
          </nav>
          <Link prefetch={false} className="site-btn site-ghost" href={storePanelHref}>Painel da loja</Link>
          <a className="site-btn site-primary site-top-cta" href="#contato">Quero conhecer</a>
        </div>
      </header>
      <main>
        <Hero />
        <Steps />
        <TryIt />
        <ProductSections />
        <ClosingSections />
      </main>
    </div>
  );
}

function Hero() {
  return (
    <section className="site-band site-hero" id="inicio">
      <div className="site-wrap site-hero-grid">
        <div className="site-hero-text">
          <h1>Entrega com motoboy próprio, organizada do balcão até a porta do cliente.</h1>
          <p>
            O RpmDelivery junta os pedidos da loja num só painel, monta as rotas, manda cada entrega para o app do
            motoboy e mostra ao cliente onde está o pedido. Sem papel, sem grupo de WhatsApp, sem cliente ligando para
            perguntar.
          </p>
          <div className="site-cta">
            <a className="site-btn site-primary" href="#contato">Quero ver na minha loja</a>
            <a className="site-btn site-ghost" href={simulationHref}>Testar o painel</a>
          </div>
          <ul className="site-hero-points">
            <li>Painel no computador e no celular</li>
            <li>App Android para o motoboy</li>
            <li>Cliente acompanha sem baixar nada</li>
          </ul>
        </div>
        <div className="site-stage">
          <div className="site-browser">
            <div className="site-browser-bar" aria-hidden="true"><i /><i /><i /></div>
            <SiteImage name="painel" sizes="(max-width: 900px) 85vw, 760px" first
              alt="Painel da loja: pedidos aguardando despacho com o prazo de cada um, rota sendo montada com três entregas e fila de motoboys disponíveis." />
          </div>
          <div className="site-phone site-hero-phone">
            <SiteImage name="app-rota" sizes="(max-width: 1000px) 110px, 170px" first
              alt="App do motoboy mostrando a entrega atual, o endereço, o valor a cobrar e o botão de deslizar para confirmar." />
          </div>
        </div>
      </div>
    </section>
  );
}

function Steps() {
  return (
    <section className="site-band" id="como-funciona">
      <div className="site-wrap">
        <h2>Do pedido à entrega em quatro passos</h2>
        <p className="site-lead">Cada pedido segue o mesmo caminho, e a loja vê em que ponto está cada um, a qualquer hora.</p>
        <ol className="site-steps">
          {steps.map(step => (
            <li key={step.title}>
              <span className="site-step-icon"><StepGlyph icon={step.icon} /></span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** The way into the simulation. A plain link: it is a static page of its own, always full screen. */
function TryIt() {
  return (
    <section className="site-band site-try" id="simulacao">
      <div className="site-wrap">
        <div className="site-try-head">
          <div>
            <h2>Teste o painel agora, sem cadastro</h2>
            <p className="site-lead">
              Monte uma rota no mapa, escolha o motoboy e veja ele sair para a rua. A loja e os pedidos são de exemplo.
            </p>
          </div>
          <a className="site-btn site-primary" href={simulationHref}>Abrir a simulação</a>
        </div>
        <a className="site-browser site-try-shot" href={simulationHref} tabIndex={-1} aria-hidden="true">
          <span className="site-browser-bar"><i /><i /><i /></span>
          {/* On the phone it is a square cut out of the middle, so it is wider than what shows. */}
          <SiteImage name="simulacao" sizes="(max-width: 760px) 115vw, (max-width: 1300px) 95vw, 1240px" alt="" />
        </a>
      </div>
    </section>
  );
}
