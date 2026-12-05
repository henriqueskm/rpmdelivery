// The order's items, for the courier to check with the customer at the door. Pure.
// They only come with orders from other systems: read from a printed receipt here, from iFood's
// order details in supabase/functions/_shared/ifood.ts. The database keeps the same shape.

export type OrderItem = { quantity: number; name: string; details: string[] };

export const ITEMS_LIMIT = 60;
const DETAILS_LIMIT = 12;

const clip = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
/** "R$ 25,00", "-R$ 10,00" or "25,00" at the end of a line: the price column. */
const PRICE = /\s+-?(?:R\$\s*)?\d{1,5}(?:\.\d{3})*,\d{2}\s*$/i;
const plain = (line: string) => line.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Where the list starts: "ITENS DO PEDIDO", "ITENS", "PRODUTOS", "QTD DESCRIÇÃO ...". */
const START = /^[\s*=#[\]-]*(?:itens(?:\s+do\s+pedido)?|produtos|pedido\s*:?\s*itens|qtd\.?\s+(?:descricao|item|produto).*)[\s*=#[\]:-]*$/;
/** Where it ends: totals, payment, the customer's data or the footer. */
const END = /^[\s*=#[\]-]*(?:sub\s*-?\s*total|total|resumo|valores|pagamento|forma\s+de\s+pagamento|taxa\s+de\s+entrega|desconto|cliente|dados\s+do\s+cliente|endereco|entrega\b|observacoes\s+do\s+pedido|obrigad)/;
/** "2x X-Bacon", "#1  2x X-Bacon", "2 x Pizza", "2 X-Burguer" (number, then x or a space and a capital). */
const ITEM = /^(?:#\d+\s+)?(\d{1,2})\s*[xX×]\s+(.+)$|^(?:#\d+\s+)?(\d{1,2})\s+([A-ZÀ-Ú].+)$/;
const SEPARATOR = /^[\s=*_~.-]+$/;

/**
 * The items of a printed receipt, or null when it has no list we can read (then the courier sees
 * nothing, as with an order typed in the panel). An item line starts with its quantity; indented or
 * "+"/"-" lines below it ("+ Adicional: Cheddar", "Obs.: sem picles") are its details.
 */
export function readReceiptItems(text: string): OrderItem[] | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => START.test(plain(line)));
  if (start < 0) return null;
  const section: string[] = [];
  for (const raw of lines.slice(start + 1)) {
    if (!raw.trim() || SEPARATOR.test(raw)) continue;
    if (END.test(plain(raw))) break;
    section.push(raw.replace(/\t/g, "    "));
  }
  // A print from Windows (Notepad, a PDF) adds the same left margin to every line: an item is
  // "indented" only past the receipt's own margin.
  const margin = Math.min(...section.map(line => line.length - line.trimStart().length));
  const items: OrderItem[] = [];
  for (const raw of section) {
    const indented = raw.length - raw.trimStart().length >= margin + 2 || /^\s*[+*•>-]\s/.test(raw);
    const line = raw.trim().replace(PRICE, "").trim();
    const item = indented ? null : ITEM.exec(line);
    if (item) {
      const name = clip(item[2] ?? item[4], 120);
      if (name && items.length < ITEMS_LIMIT) items.push({ quantity: Number(item[1] ?? item[3]) || 1, name, details: [] });
      continue;
    }
    const current = items.at(-1);
    const detail = clip(line.replace(/^[+*•>-]\s*/, ""), 160);
    if (current && detail && current.details.length < DETAILS_LIMIT) current.details.push(detail);
  }
  return items.length ? items : null;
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
