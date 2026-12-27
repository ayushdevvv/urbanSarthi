// Plans metro journeys from the line map bundled with the app, so it works without a timetable feed.
// Times are estimates: average running time per stop plus a fixed allowance for each change of line.
import network from '../data/metroNetwork.json';

const CHANGE_MINUTES = 5;
const WAIT_MINUTES = 3;
const tidy = (text) => String(text || '').toLowerCase().replace(/metro station|metro|station|,.*$/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

const stationIndex = [];
Object.entries(network.cities).forEach(([cityId, city]) => {
  const seen = new Set();
  city.lines.forEach((line) => line.stations.forEach((name) => {
    if (!seen.has(name)) { seen.add(name); stationIndex.push({ city: cityId, cityName: city.name, name, key: tidy(name) }); }
  }));
  Object.entries(city.aliases).forEach(([alias, name]) => stationIndex.push({ city: cityId, cityName: city.name, name, key: tidy(alias), alias }));
});

export const metroStations = stationIndex.filter((item) => !item.alias);

/** Find a station by name: exact first, then "starts with", then "contains". */
export function findMetroStation(text, preferredCity = null) {
  const key = tidy(text);
  if (key.length < 2) return null;
  const rank = (item) => (item.city === preferredCity ? 0 : 0.5) + (item.key === key ? 0 : item.key.startsWith(key) || key.startsWith(`${item.key} `) ? 1 : ` ${item.key} `.includes(` ${key} `) ? 2 : 99);
  const best = stationIndex.map((item) => ({ item, score: rank(item) })).filter((entry) => entry.score < 50).sort((a, b) => a.score - b.score || a.item.key.length - b.item.key.length)[0];
  return best ? { city: best.item.city, cityName: best.item.cityName, name: best.item.name } : null;
}

function buildGraph(city) {
  const edges = new Map();
  const link = (from, to, minutes, kind) => { if (!edges.has(from)) edges.set(from, []); edges.get(from).push({ to, minutes, kind }); };
  const platforms = new Map();
  city.lines.forEach((line) => {
    const stops = line.ring ? [...line.stations, line.stations[0]] : line.stations;
    line.stations.forEach((name) => { if (!platforms.has(name)) platforms.set(name, new Set()); platforms.get(name).add(line.id); });
    stops.slice(1).forEach((name, index) => {
      const a = `${stops[index]}|${line.id}`, b = `${name}|${line.id}`;
      link(a, b, line.minutes, 'ride'); link(b, a, line.minutes, 'ride');
    });
  });
  platforms.forEach((lines, name) => {
    const list = [...lines];
    list.forEach((a) => list.forEach((b) => { if (a !== b) link(`${name}|${a}`, `${name}|${b}`, CHANGE_MINUTES, 'change'); }));
  });
  city.walks.forEach(([a, b, minutes]) => platforms.get(a).forEach((lineA) => platforms.get(b).forEach((lineB) => {
    link(`${a}|${lineA}`, `${b}|${lineB}`, minutes, 'walk'); link(`${b}|${lineB}`, `${a}|${lineA}`, minutes, 'walk');
  })));
  return { edges, platforms };
}

const graphs = {};
function shortest(cityId, from, to, changePenalty) {
  const city = network.cities[cityId];
  const graph = graphs[cityId] || (graphs[cityId] = buildGraph(city));
  const cost = new Map(), previous = new Map(), queue = [];
  graph.platforms.get(from).forEach((line) => { const node = `${from}|${line}`; cost.set(node, 0); queue.push(node); });
  const done = new Set();
  while (queue.length) {
    queue.sort((a, b) => cost.get(a) - cost.get(b));
    const node = queue.shift();
    if (done.has(node)) continue;
    done.add(node);
    if (node.startsWith(`${to}|`)) {
      const path = [node];
      while (previous.has(path[0])) path.unshift(previous.get(path[0]).node);
      return path.map((id, index) => ({ name: id.split('|')[0], line: id.split('|')[1], via: index ? previous.get(id) : null }));
    }
    (graph.edges.get(node) || []).forEach((edge) => {
      const next = cost.get(node) + edge.minutes + (edge.kind === 'ride' ? 0 : changePenalty);
      if (next < (cost.get(edge.to) ?? Infinity)) { cost.set(edge.to, next); previous.set(edge.to, { node, minutes: edge.minutes, kind: edge.kind }); queue.push(edge.to); }
    });
  }
  return null;
}

function toJourney(cityId, path) {
  const lines = Object.fromEntries(network.cities[cityId].lines.map((line) => [line.id, line]));
  const legs = [];
  let minutes = WAIT_MINUTES;
  path.forEach((step, index) => {
    if (index) minutes += step.via.minutes;
    if (index && step.via.kind === 'ride') { const leg = legs[legs.length - 1]; leg.stops += 1; leg.to = step.name; leg.stations.push(step.name); }
    else {
      if (index && step.via.kind === 'walk') legs.push({ kind: 'walk', from: path[index - 1].name, to: step.name, minutes: step.via.minutes });
      legs.push({ kind: 'ride', lineId: step.line, line: lines[step.line].name, color: lines[step.line].color, from: step.name, to: step.name, stops: 0, stations: [step.name] });
    }
  });
  const rides = legs.filter((leg) => leg.kind !== 'ride' || leg.stops > 0);
  rides.forEach((leg) => {
    if (leg.kind !== 'ride') return;
    const line = lines[leg.lineId], first = line.stations.indexOf(leg.from), second = line.stations.indexOf(leg.stations[1]);
    // On the ring there is no last stop, so the next station is the clearest direction.
    leg.towards = line.ring ? leg.stations[1] : second > first ? line.stations[line.stations.length - 1] : line.stations[0];
    leg.minutes = Math.round(leg.stops * line.minutes);
  });
  return { legs: rides, minutes: Math.round(minutes), changes: rides.filter((leg) => leg.kind === 'ride').length - 1, stops: rides.reduce((sum, leg) => sum + (leg.stops || 0), 0) };
}

export function planMetroJourney(fromText, toText, preferredCity = null) {
  const from = findMetroStation(fromText, preferredCity);
  const to = findMetroStation(toText, from?.city || preferredCity);
  if (!from || !to) return { from, to, options: [], reason: !from ? `“${fromText}” is not a metro station we know.` : `“${toText}” is not a metro station we know.` };
  if (from.city !== to.city) return { from, to, options: [], reason: `${from.name} is on the ${from.cityName} and ${to.name} is on the ${to.cityName}.` };
  if (from.name === to.name) return { from, to, options: [], reason: 'Both places use the same station.' };
  const seen = new Set();
  const options = [0, 14].map((penalty) => shortest(from.city, from.name, to.name, penalty)).filter(Boolean).map((path) => toJourney(from.city, path)).filter((journey) => {
    const key = journey.legs.map((leg) => `${leg.lineId || 'walk'}:${leg.from}:${leg.to}`).join('>');
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  if (options.length) options[0].label = options.length > 1 ? 'Fastest' : 'Best journey';
  if (options[1]) options[1].label = 'Fewer changes';
  return { from, to, cityName: from.cityName, options };
}
