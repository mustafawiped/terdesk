// Haritanın geometrisi: hangi pano nerede durur, raylar nereden döner. Çizim yapmaz.
import type { Flow, Gate, Stop, Way } from "../../lib/flow";
import type { Listener } from "../../lib/nginx";

export const TRUNK = 41;
const GATE_X = 136;
const INDENT = 46;
const HEAD = 46;
const ROW = 38;
const SUB = 28;
const GAP = 34;
const DOOR = 28;
const PAD = 22;
/** Sütun başlıklarının yeri. */
const TOP = 50;
const R = 10;
const RAIL = 10;
export const STOP = 56;
const COPIES = 30;
const GROUP = 28;

export interface PlacedWay {
  way: Way;
  y: number;
  h: number;
  /** Her yolun panodan çıktığı yükseklik. */
  lanes: number[];
}
export interface PlacedGate {
  gate: Gate;
  closed: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  ways: PlacedWay[];
  doors: { key: string; text: string; ports: number[]; local: boolean; y: number }[];
}
export interface Wire {
  key: string;
  d: string;
  kind: "door" | "lane" | "chain";
  down: boolean;
}
export interface Placed {
  gates: PlacedGate[];
  stops: { stop: Stop; y: number; h: number }[];
  groups: { name: string; swarm: boolean; y: number; h: number }[];
  others: { list: Listener[]; x: number; y: number; w: number; h: number } | null;
  wires: Wire[];
  gateX: number;
  stopX: number;
  stopW: number;
  trunk: number;
  width: number;
  height: number;
}

export const laneKey = (way: Way, lane: number) => `${way.id}#${lane}`;
export const goalKey = (way: Way, lane: number, goal: number) => `${way.id}#${lane}#${goal}`;
export const doorKey = (gate: string, port: number) => `door:${gate}:${port}`;
export const isDirect = (g: Gate) => g.engine === "docker" || g.engine === "swarm";
export const single = (w: Way) => w.lanes.length === 1 && w.lanes[0]!.path === "/" && !w.lanes[0]!.extra;

/** Komut sayısı hep aynıdır: pencere daralınca ray yeni yerine kayarak gider. */
function rail(x1: number, y1: number, x: number, x2: number, y2: number): string {
  const s = Math.sign(y2 - y1);
  const r = Math.min(R, Math.abs(y2 - y1) / 2);
  return `M${x1} ${y1}L${x - r} ${y1}Q${x} ${y1} ${x} ${y1 + r * s}L${x} ${y2 - r * s}Q${x} ${y2} ${x + r} ${y2}L${x2} ${y2}`;
}
const down = (x1: number, y1: number, x: number, y2: number) => `M${x1} ${y1}L${x - R} ${y1}Q${x} ${y1} ${x} ${y1 + R}L${x} ${y2}`;
const branch = (x2: number, y: number) => `M${TRUNK} ${y - R}Q${TRUNK} ${y} ${TRUNK + R} ${y}L${x2} ${y}`;
/** İnternetten bir kapıya kadar. */
export const entry = (x2: number, y: number) => `M${TRUNK} 30L${TRUNK} ${y - R}Q${TRUNK} ${y} ${TRUNK + R} ${y}L${x2} ${y}`;

export function place(flow: Flow, width: number, closed: ReadonlySet<string>): Placed {
  const deepest = Math.max(0, ...flow.gates.map((g) => g.depth));
  const targets = new Set(flow.stops.map((s) => s.id));
  const wanted = Math.max(width, 800 + deepest * INDENT);
  const stopW = Math.min(Math.max(Math.round(wanted * 0.26), 210), 330);
  const lanesWide = Math.min(targets.size, 14) * RAIL;
  const room = wanted - GATE_X - deepest * INDENT - stopW - PAD;
  const gateW = Math.min(Math.max(room - lanesWide - 60, 280), 480);
  const stopX = wanted - PAD - stopW;

  // Karşılayanlar: her biri kendi şeridinde, isteği ona veren üsttekinden bir basamak içeride.
  let y = TOP;
  const gates = flow.gates.map((gate): PlacedGate => {
    const shut = closed.has(gate.id);
    const x = GATE_X + gate.depth * INDENT;
    const open = gate.doors.filter((d) => !d.local);
    let at = y + HEAD;
    const ways = gate.ways.map((way): PlacedWay => {
      if (shut) return { way, y: y, h: 0, lanes: way.lanes.map(() => y + HEAD / 2) };
      const h = single(way) ? ROW : ROW + way.lanes.length * SUB + 4;
      const w = { way, y: at, h, lanes: way.lanes.map((_, i) => (single(way) ? at + ROW / 2 : at + ROW + i * SUB + SUB / 2 - 2)) };
      at += h;
      return w;
    });
    const doors: PlacedGate["doors"] = shut || (!isDirect(gate) && open.length > 6)
      ? (open.length ? [{ key: `door:${gate.id}`, text: open.length > 1 ? `${open[0]!.port} +${open.length - 1}` : String(open[0]!.port), ports: open.map((d) => d.port), local: false, y: y + HEAD / 2 }] : [])
      : isDirect(gate) ? ways.map((w) => ({ key: doorKey(gate.id, w.way.ports[0]!), text: String(w.way.ports[0]), ports: w.way.ports, local: false, y: w.y + ROW / 2 }))
        : open.map((d, i) => ({ key: doorKey(gate.id, d.port), text: String(d.port), ports: [d.port], local: false, y: y + HEAD / 2 + i * DOOR }));
    const h = shut ? HEAD : Math.max(at - y + 8, (doors.at(-1)?.y ?? y) - y + 20);
    const placed = { gate, closed: shut, x, y, w: gateW, h, ways, doors };
    y += h + GAP;
    return placed;
  });
  const others = flow.others.length ? { list: flow.others, x: GATE_X, y, w: gateW, h: HEAD + flow.others.length * SUB + 8 } : null;
  if (others) y += others.h + GAP;

  // Duraklar: isteği aldıkları satırların hizasına en yakın yerde, aynı projedekiler bir arada.
  const from = new Map<string, number[]>();
  for (const g of gates) for (const w of g.ways) w.way.lanes.forEach((l, i) => l.goals.forEach((o) => o.stop && from.set(o.stop, [...(from.get(o.stop) ?? []), w.lanes[i]!])));
  const units = new Map<string, Stop[]>();
  for (const s of flow.stops) if (from.has(s.id)) units.set(s.group ?? s.id, [...(units.get(s.group ?? s.id) ?? []), s]);
  const perRow = Math.max(Math.floor((stopW - 28) / 26), 1);
  const tall = (s: Stop) => STOP + (s.copies.length ? Math.ceil(s.copies.length / perRow) * COPIES : 0);
  const middle = (list: Stop[]) => { const all = list.flatMap((s) => from.get(s.id)!); return all.reduce((a, b) => a + b, 0) / all.length; };
  const stops: Placed["stops"] = [];
  const groups: Placed["groups"] = [];
  let bottom = TOP;
  for (const list of [...units.values()].sort((a, b) => middle(a) - middle(b))) {
    const named = list[0]!.group;
    list.sort((a, b) => middle([a]) - middle([b]));
    const h = list.reduce((n, s) => n + tall(s) + 8, -8) + (named ? GROUP + 8 : 0);
    const top = Math.max(bottom, middle(list) - (named ? GROUP : 0) - STOP / 2);
    let at = top + (named ? GROUP : 0);
    for (const s of list) {
      stops.push({ stop: s, y: at, h: tall(s) });
      at += tall(s) + 8;
    }
    if (named) groups.push({ name: named, swarm: list[0]!.swarm, y: top, h });
    bottom = top + h + 14;
  }

  // Raylar: aynı yere giden bütün raylar tek dikey hatta birleşir, çakışan hatlar yan yana dizilir.
  const wires: Wire[] = [];
  const right = GATE_X + deepest * INDENT + gateW;
  const spans = stops.map((s) => {
    const mid = s.y + STOP / 2;
    const ys = [...from.get(s.stop.id)!, mid];
    return { id: s.stop.id, mid, a: Math.min(...ys), b: Math.max(...ys), flat: ys.every((v) => v === mid) };
  });
  const columns: { a: number; b: number }[][] = [];
  const column = new Map<string, number>();
  for (const s of [...spans].sort((a, b) => a.b - a.a - (b.b - b.a))) {
    if (s.flat) { column.set(s.id, 0); continue; }
    let i = columns.findIndex((c) => c.every((o) => s.b + 6 < o.a || s.a - 6 > o.b));
    if (i < 0) i = columns.push([]) - 1;
    columns[i]!.push(s);
    column.set(s.id, i);
  }
  const gutter = stopX - right - 44;
  const pitch = columns.length > 1 ? Math.min(Math.max(gutter / (columns.length - 1), 4), 16) : 0;
  const railX = (id: string) => stopX - 22 - column.get(id)! * pitch;
  for (const g of gates) {
    for (const d of g.doors) wires.push({ key: d.key, kind: "door", down: !g.gate.up, d: branch(g.x, d.y) });
    for (const w of g.ways)
      w.way.lanes.forEach((l, i) => l.goals.forEach((o, j) => {
        const key = goalKey(w.way, i, j);
        const y1 = w.lanes[i]!;
        const stop = o.stop && spans.find((s) => s.id === o.stop);
        const gate = o.gate && gates.find((x) => x.gate.id === o.gate);
        if (stop) wires.push({ key, kind: "lane", down: o.down, d: rail(g.x + g.w, y1, railX(stop.id), stopX, stop.mid) });
        else if (gate && gate.y > g.y) wires.push({ key, kind: "chain", down: o.down, d: down(g.x + g.w, y1, gate.x + gate.w - 28, gate.y) });
      }));
  }
  if (others) others.list.forEach((l, i) => wires.push({ key: doorKey("others", l.port), kind: "door", down: false, d: branch(others.x, others.y + HEAD + i * SUB + SUB / 2) }));
  const trunk = Math.max(0, ...gates.flatMap((g) => g.doors.map((d) => d.y)), others ? others.y + HEAD + (others.list.length - 0.5) * SUB : 0) - R;
  return { gates, stops, groups, others, wires, gateX: GATE_X, stopX, stopW, trunk, width: wanted, height: Math.max(y - GAP, bottom - 14) + PAD };
}

export const otherY = (o: NonNullable<Placed["others"]>, i: number) => o.y + HEAD + i * SUB + SUB / 2;
