"use client";
import type { ReactNode } from "react";
import { useHelp } from "@/components/help";
import { Switch } from "@/components/switch";
import type { IfoodStatus } from "@/lib/ifood/sync";
import type { PrinterStatus } from "./live/use-printer-inbox";
import type { PanelLayout } from "./map/use-panel-layout";
import { MenuIcon, type MenuIconName } from "./menu-icon";

type Tone = "ok" | "wait" | "bad";
/** What is happening, in two words, and the whole explanation behind the "?". */
type State = { tone: Tone; short: string } | null;

const PRINTER: Record<PrinterStatus, { state: State; help: string }> = {
  off: { state: null, help: "Lê os pedidos que a loja imprime. Ligue no computador onde o programa RPM Impressora está instalado." },
  waiting: { state: { tone: "wait", short: "Procurando…" }, help: "Procurando o programa RPM Impressora neste computador." },
  connected: { state: { tone: "ok", short: "Ligado" }, help: "Os pedidos impressos aparecem em Pedidos para conferir." },
  unreachable: { state: { tone: "bad", short: "Programa fechado" },
    help: "O programa RPM Impressora não está aberto neste computador. Abra o RPM Impressora; ele pode ficar minimizado." },
};

function ifoodText(status: Exclude<IfoodStatus, "off">, lastAt: number | null): { state: State; help: string } {
  if (status === "waiting") return { state: { tone: "wait", short: "Conectando…" }, help: "Conectando ao iFood." };
  if (status === "error") return { state: { tone: "bad", short: "Sem resposta" },
    help: "Sem resposta do iFood agora. O painel tenta de novo sozinho; confira os pedidos no gestor do iFood." };
  const time = lastAt ? new Date(lastAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : null;
  return { state: { tone: "ok", short: "Recebendo" },
    help: `Recebendo os pedidos de entrega própria do iFood${time ? ` · última leitura às ${time}` : ""}.` };
}

/** One line of the menu: icon, name, what is happening now, and the explanation only when asked for. */
function Row({ icon, name, state, help, children }: {
  icon?: MenuIconName; name: string; state?: State; help: ReactNode;
  /** The switch, when the line turns something on. */
  children?: ReactNode;
}) {
  const { button, explanation } = useHelp(name, help);
  const text = <><span className="shell-menu-name">{name}{children && <span className="shell-menu-sr"> neste computador</span>}</span></>;
  return <div className="shell-menu-row" data-sub={icon ? undefined : ""}>
    {children ? <label>{icon && <MenuIcon name={icon} />}{text}{children}</label>
      : <p>{icon && <MenuIcon name={icon} />}{text}</p>}
    {button}
    <span className="shell-menu-state" role="status" data-tone={state?.tone}>{state?.short}</span>
    {explanation}
  </div>;
}

export type ComputerSettings = {
  /** Real data: orders read from the printer on this computer (a per-computer choice). */
  printer?: { enabled: boolean; status: PrinterStatus; onToggle: (enabled: boolean) => void;
    /** Automatic mode: saved alone when the receipt and the map agree. */
    auto: boolean; onAuto: (auto: boolean) => void };
  /** Real data: orders brought from iFood (only stores linked by the platform). */
  ifood?: { status: IfoodStatus; lastAt: number | null };
  /** Real data: columns or the map over the whole screen (a per-computer choice). */
  layout?: { value: PanelLayout; onChange: (layout: PanelLayout) => void };
};

const LAYOUTS = [["columns", "Colunas"], ["map", "Mapa inteiro"]] as const;

/** The part of the menu that is chosen per computer: the layout, the printer and how iFood is doing. */
export function MenuComputer({ printer, ifood, layout }: ComputerSettings) {
  const linked = ifood && ifood.status !== "off" ? ifoodText(ifood.status, ifood.lastAt) : null;
  if (!printer && !linked && !layout) return null;
  return <div className="shell-menu-computer">
    {layout && <fieldset className="shell-menu-layout">
      <legend>Layout do painel<span className="shell-menu-sr"> neste computador</span></legend>
      {LAYOUTS.map(([value, label]) => <label key={value}>
        <input type="radio" name="panel-layout" checked={layout.value === value} onChange={() => layout.onChange(value)} />
        <MenuIcon name={value} />{label}
      </label>)}
    </fieldset>}
    {printer && <Row icon="printer" name="Pedidos da impressora" {...PRINTER[printer.status]}>
      <Switch checked={printer.enabled} onChange={event => printer.onToggle(event.currentTarget.checked)} />
    </Row>}
    {printer?.enabled && <Row name="Cadastrar sozinho" help={<>
      O pedido vai direto para Aguardando despacho quando o mapa acha a mesma rua e número do cupom, perto da loja,
      com bairro e celular. Senão, ele espera você conferir.{linked && " Cupons do iFood não entram pela impressora: o pedido já chega direto do iFood."}</>}>
      <Switch checked={printer.auto} onChange={event => printer.onAuto(event.currentTarget.checked)} />
    </Row>}
    {linked && <Row icon="ifood" name="Pedidos do iFood" {...linked} />}
  </div>;
}
