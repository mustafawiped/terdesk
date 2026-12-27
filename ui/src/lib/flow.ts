// Sunucuya giren isteğin yolu: kapı, karşılayan program, adres kuralı, servis, kapsayıcı. Yan etkisi yoktur.
// Nginx, HAProxy, Traefik, Docker ve Swarm aynı modele çevrilir; biri diğerine veriyorsa zincir kurulur.
import type { Haproxy } from "./haproxy";
import { endpoints, LOCAL, serviceOf, whoIs, type Address, type Box, type Endpoint, type Listener, type Routing, type Site, type Target, type Traffic, type World } from "./nginx";
import type { Copy } from "./swarm";

export type Engine = "nginx" | "haproxy" | "traefik" | "swarm" | "docker";

/** Bir kuralın isteği verdiği yer: ya haritada bir durak ya da sıradaki karşılayan. */
export interface Goal {
  end: Endpoint;
  stop: string | null;
  gate: string | null;
  down: boolean;
  /** HAProxy arka ucundaki sunucunun adı. */
  server?: string;
}

export interface Lane {
  path: string;
  mod?: string;
  /** Alan adı ve yol dışında kalan koşul. */
  extra: string;
  target: Target;
  goals: Goal[];
}

export interface Way {
  id: string;
  gate: string;
  /** Boşsa başka hiçbir ada uymayan istekler, ya da doğrudan kapı. */
  names: string[];
  /** Alan adıyla ayrılmayan kapının adı (veritabanı ön ucu, Docker kapısı). */
  label: string;
  ports: number[];
  https: boolean;
  forced: boolean;
  fallback: boolean;
  lanes: Lane[];
  /** Yalnızca sunucudaki Nginx'in siteleri değiştirilebilir. */
  site: Site | null;
}

export interface Door {
  port: number;
  local: boolean;
}

export interface Gate {
  id: string;
  engine: Engine;
  name: string;
  /** Bir kapsayıcının içinde çalışıyorsa onun adı. */
  box: string | null;
  up: boolean;
  doors: Door[];
  ways: Way[];
  /** Kaç karşılayandan sonra sıra ona geliyor. */
  depth: number;
  file: string | null;
}

export interface Stop {
  id: string;
  end: Endpoint;
  ports: number[];
  /** Compose projesi ya da Swarm yığını. */
  group: string | null;
  copies: Copy[];
  want: number | null;
  swarm: boolean;
}

export interface Flow {
  gates: Gate[];
  stops: Stop[];
  /** Dışarıya açık olup hiçbir yönlendirmede geçmeyen kapılar. */
  others: Listener[];
  /** Çalışan ama dışarıdan hiçbir isteğin varmadığı kapsayıcı ve servisler. */
  unreached: string[];
}

const ENGINE: Record<Engine, string> = { nginx: "Nginx", haproxy: "HAProxy", traefik: "Traefik", swarm: "Docker Swarm", docker: "Docker" };
const uniq = <T>(list: T[]) => [...new Set(list)];

/** Traefik kuralı: Host(`a.com`) && PathPrefix(`/api`) || Host(`b.com`) */
export function traefikRule(rule: string): { hosts: string[]; paths: string[]; extra: string }[] {
  return rule.split("||").map((part) => {
    const out = { hosts: [] as string[], paths: [] as string[], extra: "" };
    const rest = part.replace(/(!?)(Host|HostSNI|HostRegexp|PathPrefix|PathRegexp|Path)\(([^)]*)\)/g, (all, not: string, kind: string, args: string) => {
      const values = [...args.matchAll(/[`"']([^`"']*)[`"']/g)].map((m) => m[1]!);
      if (not || !values.length) return all;
      if (kind === "Host" || kind === "HostSNI") out.hosts.push(...values.filter((v) => v !== "*").map((v) => v.toLowerCase()));
      else if (kind === "HostRegexp") out.hosts.push(...values.map((v) => `~${v}`));
      else out.paths.push(...values.map((v) => (kind === "Path" ? `= ${v}` : kind === "PathRegexp" ? `~ ${v}` : v)));
      return "";
    });
    out.extra = rest.replace(/&&|[()]/g, (c) => (c === "&&" ? " " : c)).replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim().replace(/^[()\s]+$/, "");
    return out;
  });
}

function traefikWays(gate: string, owners: { name: string; labels: Record<string, string>; ports: number[] }[], inside: (inner: number) => number[]): Way[] {
  const ways: Way[] = [];
  for (const o of owners) {
    if (o.labels["traefik.enable"] === "false") continue;
    for (const [key, rule] of Object.entries(o.labels)) {
      const router = /^traefik\.http\.routers\.([^.]+)\.rule$/.exec(key)?.[1];
      if (!router) continue;
      const about = (x: string) => o.labels[`traefik.http.routers.${router}.${x}`] ?? "";
      const services = Object.entries(o.labels).flatMap(([k, v]) => { const m = /^traefik\.http\.services\.([^.]+)\.loadbalancer\.server\.port$/.exec(k); return m ? [{ name: m[1]!, port: Number(v) }] : []; });
      const port = (services.find((s) => s.name === about("service")) ?? services[0])?.port || o.ports[0] || 80;
      const https = Object.keys(o.labels).some((k) => k.startsWith(`traefik.http.routers.${router}.tls`)) || /secure|https|443/.test(about("entrypoints"));
      for (const c of traefikRule(rule)) {
        const target: Target = { kind: "proxy", text: o.name, to: [{ host: o.name.toLowerCase(), port }], edit: null };
        const lanes = (c.paths.length ? c.paths : ["/"]).map((path): Lane => ({ ...pathOf(path), extra: c.extra, target, goals: [] }));
        const id = `${gate}/${[...c.hosts].sort().join(" ")}`;
        const same = ways.find((w) => w.id === id);
        if (same) same.lanes.push(...lanes);
        else ways.push({ id, gate, names: c.hosts, label: "", ports: inside(https ? 443 : 80), https, forced: false, fallback: false, lanes, site: null });
      }
    }
  }
  return ways.sort((a, b) => (a.names[0] ?? "~").localeCompare(b.names[0] ?? "~"));
}

/** "= /tam", "~ düzenli" biçimindeki yolu Nginx'inkiyle aynı iki alana böler. */
function pathOf(text: string): Pick<Lane, "path" | "mod"> {
  const m = /^(=|~) (.+)$/.exec(text);
  return m ? { path: m[2]!, mod: m[1]! } : { path: text };
}

function haproxyWays(gate: string, ha: Haproxy, outside: (port: number) => number[]): Way[] {
  const ways: Way[] = [];
  for (const f of ha.fronts) {
    const ports = uniq(f.binds.flatMap((b) => outside(b.port)));
    const https = f.binds.some((b) => b.tls);
    for (const r of f.rules) {
      const servers = ha.backends.get(r.backend);
      const target: Target = servers ? { kind: "proxy", text: r.backend, to: servers.flatMap((s) => s.to ?? []), edit: null } : { kind: "other", text: r.backend };
      const lanes = (r.paths.length ? r.paths : ["/"]).map((p): Lane => ({ ...pathOf(p), extra: r.extra, target, goals: [] }));
      const id = `${gate}/${f.name}/${[...r.hosts].sort().join(" ")}`;
      const same = ways.find((w) => w.id === id);
      if (same) same.lanes.push(...lanes);
      else ways.push({ id, gate, names: r.hosts, label: f.tcp ? f.name : "", ports, https, forced: f.forced, fallback: !r.hosts.length, lanes, site: null });
    }
  }
  return ways;
}

const nginxWays = (gate: string, sites: Site[], outside: (port: number) => number[], own: boolean): Way[] =>
  sites.map((s) => ({
    id: `${gate}/${s.id}`, gate, names: s.names, label: "", ports: uniq(s.ports.flatMap(outside)), https: s.https, forced: s.forced, fallback: s.fallback, site: own ? s : null,
    lanes: s.rules.map((r) => ({ path: r.path, ...(r.mod && { mod: r.mod }), extra: "", target: r.target, goals: [] })),
  }));

const TRAEFIK = /(?:^|\/)traefik(?::|@|$)/;

export function buildFlow(r: Routing, w: World): Flow {
  const gates: Gate[] = [];
  const hidden = (port: number) => w.listeners.find((l) => l.port === port)?.local ?? false;
  const doorsOf = (ports: number[]) => uniq(ports).sort((a, b) => a - b).map((port) => ({ port, local: hidden(port) }));
  const service = (b: Box) => w.services.find((s) => s.name === serviceOf(b));
  /** Kapsayıcının içindeki kapıya dışarıdan hangi kapıdan girildiği. */
  const mapped = (b: Box) => (inner: number) => uniq([...b.ports, ...(service(b)?.ports ?? [])].filter((p) => p.inner === inner).map((p) => p.host));
  const add = (engine: Engine, box: Box | null, up: boolean, make: (id: string, outside: (port: number) => number[]) => Way[], file: string | null) => {
    const id = box ? `${engine}:${serviceOf(box) ?? box.name}` : engine;
    if (gates.some((g) => g.id === id)) return;
    const ways = make(id, box ? mapped(box) : (p) => [p]);
    gates.push({ id, engine, name: ENGINE[engine], box: box?.name ?? null, up, ways, doors: doorsOf(ways.flatMap((x) => x.ports)), depth: 0, file });
  };

  if (r.haproxy) add("haproxy", null, r.haproxy.active, (id, out) => haproxyWays(id, r.haproxy!.config, out), "/etc/haproxy/haproxy.cfg");
  for (const i of r.inner) {
    const box = w.boxes.find((b) => b.name === i.box);
    if (box && i.haproxy) add("haproxy", box, box.running, (id, out) => haproxyWays(id, i.haproxy!, out), null);
    else if (box) add("nginx", box, box.running, (id, out) => nginxWays(id, i.sites, out, false), null);
  }
  const traefik = w.boxes.find((b) => b.running && TRAEFIK.test(b.image));
  if (traefik) {
    const owners = [
      ...w.services.map((s) => ({ name: s.name, labels: s.labels, ports: s.ports.map((p) => p.inner) })),
      ...w.boxes.filter((b) => b.running && !serviceOf(b)).map((b) => ({ name: b.name, labels: b.labels, ports: [...b.ports.map((p) => p.inner), ...b.hidden] })),
    ];
    add("traefik", traefik, true, (id, out) => traefikWays(id, owners, out), null);
  }
  if (r.installed && !r.problem) add("nginx", null, r.active, (id, out) => nginxWays(id, r.sites, out, true), null);

  const boxGate = (name: string) => gates.find((g) => g.box === name || (g.box && serviceOf(w.boxes.find((b) => b.name === g.box)!) === name));
  const direct = (gate: string, name: string, label: string, port: number): Way => ({
    id: `${gate}/${port}`, gate, names: [], label, ports: [port], https: false, forced: false, fallback: true, site: null,
    lanes: [{ path: "/", extra: "", target: { kind: "proxy", text: name, to: [{ host: "127.0.0.1", port }], edit: null }, goals: [] }],
  });
  const viaSwarm = w.services.filter((s) => !boxGate(s.name)).flatMap((s) => s.ports.map((p) => direct("swarm", s.name, s.name, p.host)));
  const viaDocker = w.boxes.filter((b) => b.running && !serviceOf(b) && !boxGate(b.name)).flatMap((b) => b.ports.filter((p) => !p.local).map((p) => direct("docker", b.name, b.name, p.host)));
  if (viaSwarm.length) add("swarm", null, true, () => viaSwarm, null);
  if (viaDocker.length) add("docker", null, true, () => viaDocker, null);

  // Hedefleri çöz.
  const stops = new Map<string, Stop>();
  const stopFor = (e: Endpoint): string => {
    const s = e.kind === "service" ? w.services.find((x) => x.name === e.name) : undefined;
    const box = w.boxes.find((b) => `c:${b.name}` === e.id);
    const stop = stops.get(e.id) ?? {
      id: e.id, end: e, ports: [], group: s ? s.stack : (box?.labels["com.docker.compose.project"] ?? null), copies: s?.copies ?? [], want: s?.want ?? null, swarm: !!s,
    };
    if (e.port && !stop.ports.includes(e.port)) stop.ports.push(e.port);
    stops.set(e.id, stop);
    return e.id;
  };
  const here = (a: Address, inside: string | null) => inside === null ? LOCAL.test(a.host) || w.ips.includes(a.host) : w.ips.includes(a.host) || a.host === "host.docker.internal";
  const goalOf = (g: Gate, end: Endpoint, a: Address | null, dead: boolean): Goal => {
    const next = a && here(a, g.box) ? gates.find((x) => x !== g && x.engine !== "docker" && x.engine !== "swarm" && x.doors.some((d) => d.port === a.port)) : undefined;
    const gate = next ?? (end.kind === "container" || end.kind === "service" ? boxGate(end.id.slice(2)) : undefined);
    if (gate && gate !== g) return { end, stop: null, gate: gate.id, down: dead || !gate.up };
    if (end.kind === "redirect" || end.kind === "reply") return { end, stop: null, gate: null, down: false };
    return { end, stop: stopFor(end), gate: null, down: dead || end.up === false };
  };
  for (const g of gates) {
    const stats = g.engine === "haproxy" && !g.box ? r.haproxy?.stats : undefined;
    const ha = g.engine === "haproxy" ? (g.box ? r.inner.find((i) => i.box === g.box)?.haproxy : r.haproxy?.config) : undefined;
    for (const way of g.ways)
      for (const lane of way.lanes) {
        const servers = ha?.backends.get(lane.target.text);
        if (servers) {
          lane.goals = servers.flatMap((s) => (s.to ? [{ ...goalOf(g, whoIs(s.to, w, g.box), s.to, stats?.get(`${lane.target.text}/${s.name}`)?.up === false), server: s.name }] : []));
        } else if (lane.target.kind === "proxy" && lane.target.to.length) lane.goals = lane.target.to.map((a) => goalOf(g, whoIs(a, w, g.box), a, false));
        else lane.goals = endpoints(lane.target, w).map((e) => goalOf(g, e, null, false));
      }
  }

  const order = arrange(gates);
  const taken = new Set([...order.flatMap((g) => g.doors.map((d) => d.port)), ...w.boxes.flatMap((b) => b.ports.map((p) => p.host)), ...w.services.flatMap((s) => s.ports.map((p) => p.host))]);
  const reached = (id: string) => stops.has(id);
  return {
    gates: order, stops: [...stops.values()], others: w.listeners.filter((l) => !l.local && !taken.has(l.port)),
    unreached: [
      ...w.services.filter((s) => !reached(`s:${s.name}`) && !boxGate(s.name)).map((s) => s.name),
      ...w.boxes.filter((b) => b.running && !serviceOf(b) && !reached(`c:${b.name}`) && !boxGate(b.name)).map((b) => b.name),
    ],
  };
}

/** Karşılayanları, isteği kendilerine verenden sonra gelecek biçimde sıralar. */
function arrange(gates: Gate[]): Gate[] {
  const next = (g: Gate) => uniq(g.ways.flatMap((x) => x.lanes.flatMap((l) => l.goals.flatMap((o) => o.gate ?? []))));
  const out: Gate[] = [];
  const left = [...gates];
  while (left.length) {
    const free = left.findIndex((g) => !left.some((x) => x !== g && next(x).includes(g.id)));
    const [g] = left.splice(Math.max(free, 0), 1);
    out.push(g!);
    for (const id of next(g!)) { const to = left.find((x) => x.id === id); if (to) to.depth = Math.max(to.depth, g!.depth + 1); }
  }
  return out;
}

/** Yanıt vermeyen duraklar. `whole`: ona giden yolların hepsi kesik, false: yalnızca bir kısmı. */
export function brokenStops(flow: Flow): Map<string, { whole: boolean }> {
  const seen = new Map<string, { up: boolean; down: boolean }>();
  for (const g of flow.gates)
    for (const w of g.ways)
      for (const l of w.lanes)
        for (const o of l.goals) {
          if (!o.stop) continue;
          const s = seen.get(o.stop) ?? { up: false, down: false };
          s[o.down ? "down" : "up"] = true;
          seen.set(o.stop, s);
        }
  return new Map([...seen].filter(([, s]) => s.down).map(([id, s]) => [id, { whole: !s.up }]));
}

// ------------------------------------------------------------ canlı trafik

export interface Pace {
  /** Dakikadaki istek. */
  count: number;
  errors: number;
}

/** İki okuma arasında HAProxy'nin her arka ucuna ve sunucusuna gelen istek, dakikaya çevrilmiş. */
export function haPace(before: Routing["haproxy"], now: Routing["haproxy"]): Map<string, number> {
  const out = new Map<string, number>();
  if (!before || !now || now.at - before.at < 1000) return out;
  for (const [key, s] of now.stats) {
    const old = before.stats.get(key);
    // Sayaç geriye gittiyse HAProxy yeniden başlamıştır.
    if (old && s.total >= old.total) out.set(key, Math.round(((s.total - old.total) * 60_000) / (now.at - before.at)));
  }
  return out;
}

export interface Paces {
  ways: Map<string, Pace>;
  /** "adres#yol#hedef" başına istek; hangi yoldan geçtiği bilinmiyorsa yazılmaz. */
  goals: Map<string, number>;
}

export function paces(flow: Flow, traffic: Traffic | null, ha: Map<string, number>): Paces {
  const ways = new Map<string, Pace>();
  const goals = new Map<string, number>();
  for (const g of flow.gates)
    for (const way of g.ways) {
      if (way.site) {
        if (!traffic || !way.site.counted) continue;
        const name = way.site.names[0] ?? "";
        ways.set(way.id, traffic.sites.get(name) ?? { count: 0, errors: 0 });
        const seen = new Set<string>();
        way.lanes.forEach((l, i) => {
          const to = l.target.kind === "proxy" ? l.target.to.map((a) => `${a.host.includes(":") ? `[${a.host}]` : a.host}:${a.port}`) : [""];
          to.forEach((a, j) => {
            const count = traffic.targets.get(`${name} ${a}`);
            // Aynı hedefe giden iki yoldan hangisinin kullanıldığı kayıttan anlaşılmaz: ilkine yazılır.
            if (count && !seen.has(a)) goals.set(`${way.id}#${i}#${j}`, count);
            seen.add(a);
          });
        });
      } else if (g.id === "haproxy" && ha.size) {
        // Aynı arka uca birden çok adres gidiyorsa sayı onlardan yalnızca birinin değildir.
        const mine = uniq(way.lanes.map((l) => l.target.text)).filter((b) => ha.has(`${b}/BACKEND`) && g.ways.every((x) => x === way || x.lanes.every((l) => l.target.text !== b)));
        if (!mine.length) continue;
        ways.set(way.id, { count: mine.reduce((n, b) => n + ha.get(`${b}/BACKEND`)!, 0), errors: 0 });
        way.lanes.forEach((l, i) => l.goals.forEach((o, j) => { const n = mine.includes(l.target.text) && o.server ? ha.get(`${l.target.text}/${o.server}`) : 0; if (n) goals.set(`${way.id}#${i}#${j}`, n); }));
      }
    }
  return { ways, goals };
}

// ------------------------------------------------------------ bir isteğin yolu

export interface Hop {
  gate: Gate;
  way: Way;
  lane: Lane;
}
export interface Trace {
  host: string;
  path: string;
  port: number;
  hops: Hop[];
  /** Vardığı yerler; birden çoksa yük aralarında paylaşılır. */
  ends: Goal[];
  /** Adres hiçbir kuralda yazmıyor, gelen her isteği karşılayana düştü. */
  unknown: boolean;
}

function hostFits(name: string, host: string): boolean {
  if (name.startsWith("~")) {
    try {
      return new RegExp(name.slice(1), "i").test(host);
    } catch {
      return false;
    }
  }
  if (name.startsWith(".")) return host === name.slice(1) || host.endsWith(name);
  if (!name.includes("*")) return name === host;
  return new RegExp(`^${name.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(host);
}

function laneFits(l: Lane, path: string): boolean {
  if (l.mod === "=") return l.path === path;
  if (l.mod?.startsWith("~")) {
    try {
      return new RegExp(l.path, l.mod === "~*" ? "i" : "").test(path);
    } catch {
      return false;
    }
  }
  if (l.path.includes("*")) return hostFits(l.path, path);
  return path.startsWith(l.path);
}

function choose(gate: Gate, port: number | null, host: string, path: string): Hop | null {
  const open = gate.ways.filter((w) => port === null || w.ports.includes(port));
  if (gate.engine === "nginx") {
    const exact = open.find((w) => w.names.includes(host));
    const wild = open.find((w) => w.names.some((n) => !n.startsWith("~") && hostFits(n, host))) ?? open.find((w) => w.names.some((n) => hostFits(n, host)));
    const way = exact ?? wild ?? open.find((w) => w.fallback) ?? open[0];
    if (!way) return null;
    // Nginx, "location /api/" varken /api isteğini kendisi /api/ adresine yönlendirir.
    if (way.lanes.some((l) => l.target.kind === "proxy" && !l.mod?.startsWith("~") && l.path === `${path}/`) && !way.lanes.some((l) => l.mod === "=" && l.path === path)) path += "/";
    const fits = way.lanes.filter((l) => laneFits(l, path));
    const longest = fits.filter((l) => !l.mod?.startsWith("~")).sort((a, b) => b.path.length - a.path.length)[0];
    const lane = fits.find((l) => l.mod === "=") ?? (longest?.mod === "^~" ? longest : undefined) ?? fits.find((l) => l.mod?.startsWith("~")) ?? longest ?? way.lanes[0];
    return lane ? { gate, way, lane } : null;
  }
  // Traefik'te uzun kural önce gelir; HAProxy'de dosyadaki sıra geçerlidir.
  const all = open.flatMap((way) => way.lanes.map((lane) => ({ gate, way, lane }))).filter((h) => !h.lane.extra && (!h.way.names.length || h.way.names.some((n) => hostFits(n, host))) && laneFits(h.lane, path));
  if (gate.engine === "traefik") all.sort((a, b) => b.lane.path.length - a.lane.path.length);
  return all.find((h) => h.way.names.length) ?? all[0] ?? null;
}

/** "ornek.com/api", "https://ornek.com:8443", ":3000" */
export function trace(flow: Flow, text: string): Trace | null {
  const m = /^(https?:\/\/)?([^/:\s]*)(?::(\d+))?(\/[^?#\s]*)?(?:[?#].*)?$/i.exec(text.trim());
  if (!m || (!m[2] && !m[3])) return null;
  const host = m[2]!.toLowerCase();
  const path = m[4] ?? "/";
  const known = (g: Gate, way: Way) => g.doors.some((d) => !d.local && way.ports.includes(d.port)) && way.names.some((n) => hostFits(n, host));
  const named = flow.gates.flatMap((g) => g.ways.filter((w) => known(g, w)));
  // Kapı yazılmadıysa tarayıcı gibi davranılır: adres HTTPS'te varsa 443, yoksa 80; ikisi de değilse adresin açık olduğu kapı.
  const usual = m[1]?.toLowerCase() === "https://" ? [443] : m[1] ? [80] : [443, 80];
  const port = Number(m[3]) || usual.find((p) => named.some((w) => w.ports.includes(p))) || (m[1] ? usual[0]! : (named[0]?.ports[0] ?? 80));
  const hops: Hop[] = [];
  let gate = flow.gates.find((g) => g.doors.some((d) => d.port === port && !d.local));
  let at: number | null = port;
  while (gate && hops.length < 6) {
    const hop = choose(gate, at, host, path);
    if (!hop) break;
    hops.push(hop);
    const goal: Goal | undefined = hop.lane.goals.find((g) => g.gate && !g.down) ?? hop.lane.goals.find((g) => g.gate);
    gate = goal && flow.gates.find((g) => g.id === goal.gate);
    at = goal?.end.port && gate?.doors.some((d) => d.port === goal.end.port) ? goal.end.port : null;
  }
  const last = hops.at(-1);
  return { host, path, port, hops, ends: last?.lane.goals.filter((g) => !g.gate) ?? [], unknown: !!host && !hops.some((h) => h.way.names.some((n) => hostFits(n, host))) };
}

/** Haritayı, içinde yazı geçen adreslere ve duraklara indirger; hiçbiri uymuyorsa null. */
export function narrow(flow: Flow, text: string): Flow | null {
  const q = text.trim().toLowerCase();
  const has = (...x: (string | null)[]) => x.some((v) => v?.toLowerCase().includes(q));
  const group = new Map(flow.stops.map((s) => [s.id, s.group]));
  const gates = flow.gates.flatMap((g) => {
    const ways = has(g.name, g.box) ? g.ways : g.ways.filter((w) => has(...w.names, w.label, ...w.ports.map(String)) || w.lanes.some((l) => has(l.path) || l.goals.some((o) => has(o.end.name, o.stop && group.get(o.stop)!))));
    return ways.length ? [{ ...g, ways, doors: g.doors.filter((d) => ways.some((w) => w.ports.includes(d.port))) }] : [];
  });
  const others = flow.others.filter((l) => has(l.process, String(l.port)));
  if (!gates.length && !others.length) return null;
  const used = new Set(gates.flatMap((g) => g.ways.flatMap((w) => w.lanes.flatMap((l) => l.goals.map((o) => o.stop)))));
  return { gates, stops: flow.stops.filter((s) => used.has(s.id)), others, unreached: flow.unreached.filter((n) => has(n)) };
}

export type Answer = { kind: "trace"; trace: Trace } | { kind: "search"; flow: Flow } | { kind: "none" };
/** Kutuya yazılan ya bilinen bir adrestir ya aranan bir ad ya da tanınmayan bir adres. */
export function answer(flow: Flow, text: string): Answer {
  const way = trace(flow, text);
  if (way && way.hops.length && !way.unknown) return { kind: "trace", trace: way };
  const found = narrow(flow, text);
  if (found) return { kind: "search", flow: found };
  return way && /[.:]/.test(text) ? { kind: "trace", trace: way } : { kind: "none" };
}

/** Haritanın düz yazısı: asistan yolu buradan okur. */
export function describeFlow(flow: Flow): string {
  const at = (g: Goal) => {
    const next = g.gate && flow.gates.find((x) => x.id === g.gate);
    const stop = flow.stops.find((s) => s.id === g.stop);
    const copies = stop?.want != null ? `, ${stop.copies.filter((c) => c.state === "running").length} of ${stop.want} copies running` : "";
    return (next ? `on to ${next.name}` : `${g.end.kind} ${g.end.name}${g.end.port ? ` port ${g.end.port}` : ""}${copies}`) + (g.down ? " (NOT ANSWERING)" : "");
  };
  return [
    ...flow.gates.flatMap((g) => [
      `${g.name}${g.box ? ` in container ${g.box}` : ""}${g.up ? "" : " (stopped)"}, enters on port ${g.doors.map((d) => `${d.port}${d.local ? " (this server only)" : ""}`).join(", ") || "none"}:`,
      ...g.ways.flatMap((w) => w.lanes.map((l) => `  ${w.names.join(", ") || w.label || "any other name"}${l.path ? ` ${l.path}` : ""}${l.extra ? ` when ${l.extra}` : ""} -> ${l.goals.map(at).join(" + ") || l.target.text || "nothing"}`)),
    ]),
    ...flow.others.map((l) => `Port ${l.port} is open but no route uses it (${l.process || "unknown program"}).`),
    ...(flow.unreached.length ? [`Running but not reachable from outside: ${flow.unreached.join(", ")}`] : []),
  ].join("\n");
}
