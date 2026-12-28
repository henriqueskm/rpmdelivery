// The order's items, for the courier to check with the customer at the door. Pure.
// They only come with orders from other systems: read from a printed receipt here, from iFood's
// order details in supabase/functions/_shared/ifood.ts. The database keeps the same shape.

export type OrderItem = { quantity: number; name: string; details: string[] };

export const ITEMS_LIMIT = 60;
const DETAILS_LIMIT = 12;
/** A receipt line has up to 80 letters: more than this is not one. */
const LINE_LIMIT = 300;

const clip = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
/** "R$ 25,00", "(R$ 8,00)", "25,00" or "R$ 8.00" at the end of a line, or alone on it: the price column. */
const PRICE = /(?:^|\s+)\(?-?(?:(?:R\$\s*)?\d{1,5}(?:\.\d{3})*,\d{2}|R\$\s*\d{1,5}\.\d{2})\)?\s*$/i;
/** Drops the price columns ("15,00  30,00": unit and total). */
const withoutPrices = (line: string): string => PRICE.test(line) ? withoutPrices(line.replace(PRICE, "")) : line.trim();
const plain = (line: string) => line.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Marks printed around a heading: "=== ITENS ===", "[ TOTAL ]". */
const MARKS = String.raw`[\s*=#[\]-]*`;
const TITLE = String.raw`itens(?:\s+do\s+pedido)?|produtos(?:\s+do\s+pedido)?|pedido\s*:?\s*itens|detalhes?\s+do\s+pedido|(?:lista|descricao)\s+d[eo]s?\s+(?:itens|produtos|pedido)`;
const COLUMNS = String.raw`(?:qtde?|quant|quantidade)\.?\s+(?:descr|ite[mn]|produto).*`;
/** Where the list starts: "ITENS DO PEDIDO", "ITENS (3)", "PRODUTOS", "DETALHES DO PEDIDO", "QTDE DESCRIÇÃO ...". */
const START = new RegExp(String.raw`^${MARKS}(?:(?:${TITLE})(?:\s*\(\s*\d+[^)]*\)|\s*:?\s*\d{1,3})?|${COLUMNS})[\s*=#[\]:-]*$`);

/** "ITENS DO PEDIDO" and the like: also where an address or a note printed right above ends. */
export const isItemsTitle = (line: string) => START.test(plain(line.slice(0, LINE_LIMIT)));

const MONEY = String.raw`sub\s*-?\s*total|total(?:\s+(?:a\s+(?:cobrar|pagar)|do\s+pedido|geral))?|resumo(?:\s+d[eo]s?\s+(?:valores|pedido))?|valores(?:\s+e\s+pagamento)?|(?:forma\s+de\s+)?pagamento|taxa\s+de\s+entrega|desconto|entrega`;
const PERSON = String.raw`(?:dados\s+do\s+)?cliente|dados\s+(?:da|de)\s+entrega|endereco(?:\s+de\s+entrega)?`;
/** Where it ends, wherever it is printed: a heading ("PAGAMENTO", "Cliente: Ana"), a money line or the thank-you. */
const END = new RegExp([
  String.raw`^${MARKS}(?:observacoes\s+do\s+pedido|obrigad)`,
  String.raw`^${MARKS}(?:${MONEY}|${PERSON})\s*(?::|${MARKS}$)`,
  // "TOTAL A COBRAR / PAGO: ...", "Desconto (Cupom X): ...", "Entrega   R$ 7,00".
  String.raw`^${MARKS}(?:${MONEY})\b(?:[^:]*:|.*\d[.,]\d{2}\)?\s*$)`,
].join("|"));
/** The same words opening a line that may also be a note: "Cliente pediu sem sal", "Total sem cebola". */
const MAYBE_END = new RegExp(String.raw`^${MARKS}(?:${MONEY}|${PERSON})\b`);
const SEPARATOR = /^[\s=*_~.-]*$/;

/** "2x X-Bacon", "2xPizza", "2 x Pizza", with "#1" before it or not. "2X-Burguer" is two X-Burguer. */
const TIMES_ITEM = /^(#\d+\s+)?(\d{1,3})(?:\s*[x×]\s+|[x×](?=[^\s-])|(?=x-))(.+)$/i;
/** "2 X-Burguer", "2 pizza": the number, then a name. "350 ml" and "2 litros" are the end of a wrapped name. */
const PLAIN_ITEM = /^(#\d+\s+)?(\d{1,3})\s+(?!(?:ml|g|gr|gramas|kg|l|lt|litros?|cm)\b)(\p{L}.+)$/iu;
const BULLET = /^\s*[+*•>-]\s*(?=\S)/;
/** An add-on that says so, though printed like an item: "2x Adicional Bacon", "1x Borda Catupiry". */
const ADDON = /^(?:adicional|adicionais|adic\.|acrescimo|opcional|borda)\b/;
/** A heading over the add-ons of the item above. */
const ADDONS_HEADING = /^(?:adicionais|acrescimos|complementos|opcionais|extras|sabores)\s*:?$/;

type Line = { raw: string; plain: string; indent: number; gap: boolean; times: RegExpExecArray | null; simple: RegExpExecArray | null };

function readLine(source: string): Line {
  const raw = source.slice(0, LINE_LIMIT).replace(/\t/g, "    ");
  const bullet = BULLET.test(raw);
  return { raw, plain: plain(raw), indent: raw.length - raw.trimStart().length, gap: SEPARATOR.test(raw),
    times: bullet ? null : TIMES_ITEM.exec(withoutPrices(raw)), simple: bullet ? null : PLAIN_ITEM.exec(withoutPrices(raw)) };
}

/** Where the quantity's digits end: "10x" and " 1x" line up on the right, " 1x" under "1x" does not. */
const quantityEnd = (line: Line) => line.indent + (/^(?:#\d+\s+)?\d+/.exec(line.raw.trim())?.[0].length ?? 0);

/** Which lines of a section are items, by how its first one is printed. */
function itemReader(section: Line[]): (line: Line) => RegExpExecArray | null {
  const first = section.find(line => line.times || line.simple);
  if (!first) return () => null;
  const numbered = Boolean((first.times ?? first.simple)?.[1]);
  const inside = (line: Line) => line.indent > first.indent && quantityEnd(line) > quantityEnd(first);
  const usesTimes = section.some(line => line.times && !inside(line));
  const priced = section.some(line => line.simple && !inside(line) && PRICE.test(line.raw));
  return line => {
    const match = line.times ?? line.simple;
    if (!match || inside(line) || (numbered && !match[1])) return null;
    if (line.times || (match[2].length < 3 && /^\p{Lu}/u.test(match[3]))) return match;
    // "2 pizza", "100 coxinhas": only in a list printed that way, or "2 partes, por favor" would be an item.
    return !usesTimes && (!priced || PRICE.test(line.raw)) ? match : null;
  };
}

/** The end of the list. A note that opens like a total ("Cliente pediu sem sal") does not hide the items below it. */
function sectionEnd(lines: Line[]): number {
  const firstAt = lines.findIndex(line => line.times || line.simple);
  // A second title after the items is another copy of the receipt.
  const closed = lines.findIndex((line, at) => END.test(line.plain) || (firstAt >= 0 && at > firstAt && START.test(line.plain)));
  const section = closed < 0 ? lines : lines.slice(0, closed);
  const readItem = itemReader(section);
  const loose = section.findIndex((line, at) => MAYBE_END.test(line.plain) && line.indent <= (lines[firstAt]?.indent ?? 0)
    && !section.slice(at + 1).some(readItem));
  return loose < 0 ? section.length : loose;
}

/** At most 12 lines per item (the database's limit): with more add-ons, they share lines instead of being cut. */
function packDetails(details: string[]): string[] {
  const each = Math.ceil(details.length / DETAILS_LIMIT);
  if (each <= 1) return details;
  return Array.from({ length: Math.ceil(details.length / each) },
    (_, at) => clip(details.slice(at * each, (at + 1) * each).join(" · "), 160));
}

function readSection(section: Line[]): OrderItem[] {
  const readItem = itemReader(section);
  const isItem = section.map(line => Boolean(readItem(line)));
  // Items set apart by blank lines: what is under "Adicionais:" goes up to the next one.
  const apart = section.some((line, at) => line.gap && isItem.slice(0, at).includes(true) && isItem.slice(at + 1).includes(true));
  const items: OrderItem[] = [];
  let underAddons = false;
  for (const line of section) {
    if (line.gap) { underAddons = false; continue; }
    if (START.test(line.plain)) continue;
    const match = underAddons ? null : readItem(line);
    if (match && !(items.length && ADDON.test(plain(match[3])))) {
      const count = Number(match[2]) || 1;
      // The database counts up to 99: a bigger number goes in the name.
      const name = clip(count > 99 ? `${clip(match[3], 100)} (${count} unidades)` : match[3], 120);
      if (name) items.push({ quantity: count > 99 ? 1 : count, name, details: [] });
      continue;
    }
    const detail = clip(withoutPrices(line.raw).replace(BULLET, ""), 160);
    if (detail) items.at(-1)?.details.push(detail);
    if (apart && ADDONS_HEADING.test(line.plain)) underAddons = true;
  }
  return items.slice(0, ITEMS_LIMIT).map(item => ({ ...item, details: packDetails(item.details) }));
}

/**
 * The items of a printed receipt, or null when it has no list we can read (then the courier sees
 * nothing, as with an order typed in the panel). An item line starts with its quantity; indented or
 * "+"/"-" lines below it ("+ Adicional: Cheddar", "Obs.: sem picles") are its details.
 */
export function readReceiptItems(text: string): OrderItem[] | null {
  const lines = text.split(/\r?\n/).map(readLine);
  for (const [at, line] of lines.entries()) {
    if (!START.test(line.plain)) continue;
    const rest = lines.slice(at + 1);
    const items = readSection(rest.slice(0, sectionEnd(rest)));
    if (items.length) return items;
  }
  return null;
}

/** Items received as JSON (the printer program's answer, a saved queue): what is readable, or null. */
export function readItemsJson(value: unknown): OrderItem[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.slice(0, ITEMS_LIMIT).flatMap(raw => {
    const item = raw as Partial<OrderItem> | null;
    const name = typeof item?.name === "string" ? clip(item.name, 120) : "";
    if (!name) return [];
    const quantity = typeof item?.quantity === "number" && item.quantity >= 1 && item.quantity <= 99 ? Math.floor(item.quantity) : 1;
    const details = (Array.isArray(item?.details) ? item.details : [])
      .flatMap(detail => typeof detail === "string" && clip(detail, 160) ? [clip(detail, 160)] : []).slice(0, DETAILS_LIMIT);
    return [{ quantity, name, details }];
  });
  return items.length ? items : null;
}
