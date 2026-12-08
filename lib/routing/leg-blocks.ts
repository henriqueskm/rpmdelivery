// Which Mapbox Matrix requests cover the street times still missing. Pure, no fetch.
//
// Mapbox bills the Matrix per element (sources × destinations), not per request, and one request
// takes at most 25 coordinates (driving profile, 60 requests a minute per token). So the plan asks
// for the missing legs themselves, not for whole blocks around them: a new order among 40 known
// points costs its row and its column (about 80 elements), not every block it touches (800+).
//
// How: points whose missing destinations are the same share one request (the old orders all miss
// the same new ones; the new orders miss everyone). Groups are merged when that wastes few
// elements, which keeps the number of requests low; each group is then cut to fit 25 coordinates.

export const MAX_COORDINATES = 25;
/** At most this many requests per call: 60 points with nothing known need 24. */
export const MAX_BLOCKS = 25;
/** Known legs worth asking again to save one request (a request also costs time and rate limit). */
export const MERGE_SLACK = 24;

export type Block = { sources: number[]; destinations: number[] };

// Destinations are also kept as a bit set, so comparing every pair of groups stays cheap.
type Group = { sources: number[]; destinations: number[]; bits: Uint32Array };

const bitsOf = (items: number[], words: number) => {
  const bits = new Uint32Array(words);
  for (const i of items) bits[i >>> 5] |= 1 << (i & 31);
  return bits;
};
const popcount = (word: number) => {
  word -= (word >>> 1) & 0x55555555;
  word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
  return Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};
const unionSize = (a: Uint32Array, b: Uint32Array) => a.reduce((total, word, k) => total + popcount(word | b[k]), 0);
/** Elements a merge adds: cells of the merged block that neither group asked for. */
const mergeCost = (a: Group, b: Group) =>
  (a.sources.length + b.sources.length) * unionSize(a.bits, b.bits)
  - a.sources.length * a.destinations.length - b.sources.length * b.destinations.length;
const sorted = (a: number[], b: number[]) => [...new Set([...a, ...b])].sort((x, y) => x - y);

/** Even parts of at most [size] items, in order. */
function parts(items: number[], size: number): number[][] {
  const count = Math.ceil(items.length / size), out: number[][] = [];
  for (let k = 0, start = 0; k < count; k++) {
    const length = Math.ceil((items.length - start) / (count - k));
    out.push(items.slice(start, start + length));
    start += length;
  }
  return out;
}

/** Cuts [group] into requests of at most 25 coordinates; the elements stay sources × destinations. */
function split(group: Block): Block[] {
  if (new Set([...group.sources, ...group.destinations]).size <= MAX_COORDINATES)
    return [{ sources: group.sources, destinations: group.destinations }];
  let best = { requests: Infinity, a: 1, b: MAX_COORDINATES - 1 };
  for (let a = 1; a < MAX_COORDINATES; a++) {
    const b = MAX_COORDINATES - a;
    const requests = Math.ceil(group.sources.length / a) * Math.ceil(group.destinations.length / b);
    if (requests < best.requests) best = { requests, a, b };
  }
  const blocks: Block[] = [];
  for (const sources of parts(group.sources, best.a))
    for (const destinations of parts(group.destinations, best.b)) blocks.push({ sources, destinations });
  return blocks;
}

/** [known] answers whether the leg from point i to point j is already cached. */
export function missingBlocks(count: number, known: (from: number, to: number) => boolean): Block[] {
  const missing = (i: number, j: number) => i !== j && !known(i, j);
  const words = Math.ceil(count / 32);
  // One group per set of missing destinations.
  const byDestinations = new Map<string, Group>();
  for (let i = 0; i < count; i++) {
    const destinations = Array.from({ length: count }, (_, j) => j).filter(j => missing(i, j));
    if (!destinations.length) continue;
    const key = destinations.join(",");
    const group = byDestinations.get(key);
    if (group) group.sources.push(i); else byDestinations.set(key, { sources: [i], destinations, bits: bitsOf(destinations, words) });
  }
  const groups = [...byDestinations.values()];
  const requests = () => groups.reduce((total, group) => total + split(group).length, 0);
  // Merge the cheapest pair while it wastes little, and past that only while there are too many requests.
  while (groups.length > 1) {
    let best = { cost: Infinity, a: 0, b: 1 };
    for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
      const cost = mergeCost(groups[a], groups[b]);
      if (cost < best.cost) best = { cost, a, b };
    }
    if (best.cost > MERGE_SLACK && requests() <= MAX_BLOCKS) break;
    const [a, b] = [groups[best.a], groups[best.b]];
    groups.splice(best.b, 1);
    const destinations = sorted(a.destinations, b.destinations);
    groups[best.a] = { sources: sorted(a.sources, b.sources), destinations, bits: bitsOf(destinations, words) };
  }
  // A piece of a merged group may hold only known legs: it is not asked.
  return groups.flatMap(split)
    .filter(block => block.sources.some(i => block.destinations.some(j => missing(i, j))))
    .slice(0, MAX_BLOCKS);
}

/** The coordinates one block sends, and where its sources and destinations sit among them. */
export function blockRequest(block: Block) {
  const points = [...new Set([...block.sources, ...block.destinations])];
  const position = new Map(points.map((point, index) => [point, index]));
  return {
    points,
    sources: block.sources.map(point => position.get(point)!),
    destinations: block.destinations.map(point => position.get(point)!),
  };
}
