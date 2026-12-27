// Readable names for the sample 4 × 4 road grid used in the simulations.
// The simulator calls a road "A0A1": from junction A0 to junction A1. Letters run west to east, numbers south to north.
const AVENUES = { A: 'Avenue A', B: 'Avenue B', C: 'Avenue C', D: 'Avenue D' };
const ordinal = (n) => ['1st', '2nd', '3rd', '4th'][n];
const parse = (id) => { const m = /^([A-D]\d|left\d|right\d|top\d|bottom\d)([A-D]\d|left\d|right\d|top\d|bottom\d)$/.exec(id); return m ? [m[1], m[2]] : null; };
const inner = (node) => /^[A-D]\d$/.test(node);
const position = (node) => {
  if (inner(node)) return ['ABCD'.indexOf(node[0]) + 1, Number(node[1]) + 1];
  const i = Number(node.at(-1)) + 1;
  if (node.startsWith('left')) return [0, i];
  if (node.startsWith('right')) return [5, i];
  return node.startsWith('bottom') ? [i, 0] : [i, 5];
};

/** {name, direction, from:[x,y], to:[x,y]} with x west→east and y south→north, 0 to 5. */
export function gridRoad(id) {
  const nodes = parse(String(id));
  if (!nodes) return { name: String(id), direction: '', from: [0, 0], to: [0, 0] };
  const from = position(nodes[0]), to = position(nodes[1]);
  const vertical = from[0] === to[0];
  const direction = vertical ? (to[1] > from[1] ? 'northbound' : 'southbound') : (to[0] > from[0] ? 'eastbound' : 'westbound');
  const street = vertical ? AVENUES['ABCD'[from[0] - 1]] : `${ordinal(from[1] - 1)} Street`;
  const low = Math.min(from[vertical ? 1 : 0], to[vertical ? 1 : 0]);
  const stretch = low === 0 ? (vertical ? 'south edge' : 'west edge') : low === 4 ? (vertical ? 'north edge' : 'east edge') : vertical ? `${ordinal(low - 1)} to ${ordinal(low)} St` : `Ave ${'ABCD'[low - 1]} to ${'ABCD'[low]}`;
  return { name: `${street}, ${stretch}`, direction, from, to };
}
export const queueLevel = (queue) => (queue < 3 ? 'Free' : queue < 10 ? 'Moderate' : 'Heavy');
