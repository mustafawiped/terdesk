// Nginx ayarını okur ve TerDesk'in yazacağı ayarı üretir. Yan etkisi yoktur.
// Elle yazılmış dosyalar da okunur; anlaşılmayan bir şey değiştirilmez, yalnızca gösterilir.
import { t } from "../i18n";
import { parseHaproxy, parseHaStats, type Haproxy, type HaStat } from "./haproxy";
import { parseProjects, type Overview, type Step } from "./project";
import * as sh from "./shell";
import { parseSwarm, running, type Service, type Swarm } from "./swarm";

// ------------------------------------------------------------ ayar dosyasını çözme

export interface Directive {
  name: string;
  args: string[];
  /** Her değerin dosyadaki başı ve sonu; yerinde değiştirmek için. */
  at: [number, number][];
  block: Directive[] | null;
  file: string;
  line: number;
}

interface Token {
  text: string;
  /** Tırnaklı "{" ya da ";" ayraç değildir. */
  mark: boolean;
  from: number;
  to: number;
  line: number;
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "\n") line++;
    if (/\s/.test(c)) i++;
    else if (c === "#") while (i < text.length && text[i] !== "\n") i++;
    else if (c === "{" || c === "}" || c === ";") {
      out.push({ text: c, mark: true, from: i, to: ++i, line });
      // Lua kodu Nginx'in kurallarıyla okunmaz: eşleşen kapanışa kadar atlanır.
      if (c === "{" && out.at(-2)?.text.endsWith("_by_lua_block")) {
        for (let depth = 1; i < text.length; i++) {
          const quote = text[i] === '"' || text[i] === "'" ? text[i] : "";
          if (quote) for (i++; i < text.length && text[i] !== quote && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
          if (text[i] === "\n") line++;
          else if (text[i] === "{") depth++;
          else if (text[i] === "}" && --depth === 0) break;
        }
      }
    } else {
      const from = i;
      const start = line;
      let word = "";
      if (c === '"' || c === "'") {
        for (i++; i < text.length && text[i] !== c; i++) {
          if (text[i] === "\\" && i + 1 < text.length) i++;
          if (text[i] === "\n") line++;
          word += text[i];
        }
        i++;
      } else {
        while (i < text.length && !/[\s;]/.test(text[i]!)) {
          if (text[i] === "{" && text[i - 1] !== "$") break;
          if (text[i] === "}" && !/\$\{\w*$/.test(word)) break;
          if (text[i] === "\\" && i + 1 < text.length) word += text[i++];
          word += text[i++];
        }
      }
      out.push({ text: word, mark: false, from, to: i, line: start });
    }
  }
  return out;
}

export function parseConf(text: string, file = ""): Directive[] {
  const root: Directive[] = [];
  const open: Directive[][] = [root];
  let words: Token[] = [];
  const add = (block: Directive[] | null) => {
    const [name, ...args] = words;
    if (name) open.at(-1)!.push({ name: name.text, args: args.map((a) => a.text), at: args.map((a) => [a.from, a.to]), block, file, line: name.line });
    words = [];
  };
  for (const k of tokens(text)) {
    if (!k.mark) words.push(k);
    else if (k.text === ";") add(null);
    else if (k.text === "{") {
      const block: Directive[] = [];
      add(block);
      open.push(block);
    } else if (open.length > 1) {
      open.pop();
      words = [];
    }
  }
  return root;
}

/** `nginx -T` çıktısı: yüklenen her dosya, okunduğu sırayla. */
export function parseDump(out: string): Map<string, string> {
  const files = new Map<string, string>();
  const heads = [...out.matchAll(/^# configuration file (.+):\n/gm)];
  heads.forEach((m, i) => files.set(m[1]!, out.slice(m.index + m[0].length, heads[i + 1]?.index ?? out.length).replace(/\n$/, "")));
  return files;
}

/** Nginx'in `include` kalıbı: * ve ? klasör ayracını geçmez. */
function included(pattern: string, base: string, files: string[]): string[] {
  const full = pattern.startsWith("/") ? pattern : `${base}/${pattern}`;
  const re = new RegExp(`^${full.replace(/[.+^$()|{}\\]/g, "\\$&").replaceAll("*", "[^/]*").replaceAll("?", "[^/]")}$`);
  return files.filter((f) => re.test(f)).sort();
}

function expand(list: Directive[], trees: Map<string, Directive[]>, base: string, depth = 0): Directive[] {
  if (depth > 10) return [];
  return list.flatMap((d) => {
    if (d.name === "include" && d.args[0]) return included(d.args[0], base, [...trees.keys()]).flatMap((f) => expand(trees.get(f)!, trees, base, depth + 1));
    return d.block ? [{ ...d, block: expand(d.block, trees, base, depth) }] : [d];
  });
}

// ------------------------------------------------------------ istekler nereye gidiyor

export interface Address {
  host: string;
  port: number;
}

export type Target =
  | { kind: "proxy"; text: string; to: Address[]; /** Yerinde değiştirilebilecek proxy_pass. */ edit: { file: string; at: [number, number] } | null }
  | { kind: "files"; text: string }
  | { kind: "redirect"; text: string }
  | { kind: "reply"; text: string }
  | { kind: "other"; text: string };

export interface Rule {
  /** "/" ya da alt yol; düzenli ifadeyse olduğu gibi. */
  path: string;
  /** "=", "~", "~*", "^~": Nginx'in eşleştirme biçimi. */
  mod?: string;
  target: Target;
}

export interface Site {
  id: string;
  /** Boşsa eşleşmeyen istekleri karşılar. */
  names: string[];
  https: boolean;
  /** Şifresiz istekler HTTPS'e yönleniyor. */
  forced: boolean;
  /** Tanınmayan adresleri de bu karşılar. */
  fallback: boolean;
  ports: number[];
  cert: string | null;
  rules: Rule[];
  file: string;
  line: number;
  managed: Managed | null;
  /** İstekleri canlı sayaca yazılıyor mu? Kendi kaydını tutan siteler ortak kayda girmez. */
  counted: boolean;
}

const all = (list: Directive[], name: string) => list.filter((d) => d.name === name);
const one = (list: Directive[], name: string) => list.find((d) => d.name === name);
const PASS = ["fastcgi_pass", "uwsgi_pass", "scgi_pass", "grpc_pass", "memcached_pass"];

/** "127.0.0.1:3000", "[::1]:3000", "uygulama" */
function address(text: string, scheme = "http"): Address | null {
  const m = /^(\[[^\]]+\]|[^:/\s]+)(?::(\d+))?$/.exec(text);
  return m ? { host: m[1]!.replace(/^\[|\]$/g, "").toLowerCase(), port: Number(m[2] ?? (scheme === "https" ? 443 : 80)) } : null;
}

function proxied(d: Directive, upstreams: Map<string, Address[]>): Target {
  const text = d.args[0] ?? "";
  const m = /^(https?):\/\/([^/$\s]+)(\/[^$]*)?$/.exec(text);
  // Değişken ya da soket içeren hedefin nereye gittiği ayardan okunamaz.
  if (!m || m[2]!.startsWith("unix:")) return { kind: "proxy", text, to: [], edit: null };
  const direct = address(m[2]!, m[1]);
  const to = upstreams.get(m[2]!.toLowerCase()) ?? (direct ? [direct] : []);
  return { kind: "proxy", text, to, edit: d.file ? { file: d.file, at: d.at[0]! } : null };
}

function reply(d: Directive): Target {
  const [code = "", to = ""] = d.args;
  if (/^30\d$/.test(code)) return { kind: "redirect", text: to };
  if (/^https?:/.test(code)) return { kind: "redirect", text: code };
  return { kind: "reply", text: code };
}

const toHttps = (x: Target) => x.kind === "redirect" && /^https:\/\/(?:\$host|\$server_name|\$http_host)/.test(x.text);

/** Bir bloğun isteği nereye verdiği; kendisi bir şey söylemiyorsa null. */
function targetOf(block: Directive[], root: string, upstreams: Map<string, Address[]>, named: Map<string, Directive[]>, depth = 0): Target | null {
  const pass = one(block, "proxy_pass");
  if (pass) return proxied(pass, upstreams);
  const other = block.find((d) => PASS.includes(d.name));
  if (other) return { kind: "other", text: other.args[0] ?? other.name };
  const says = one(block, "return");
  if (says) return reply(says);
  const last = one(block, "try_files")?.args.at(-1) ?? "";
  if (last.startsWith("@") && named.has(last) && depth < 3) return targetOf(named.get(last)!, root, upstreams, named, depth + 1);
  const folder = one(block, "alias") ?? one(block, "root");
  if (folder) return { kind: "files", text: folder.args[0] ?? "" };
  return one(block, "try_files") && root ? { kind: "files", text: root } : null;
}

function rulesOf(server: Directive[], root: string, upstreams: Map<string, Address[]>): Rule[] {
  // Certbot'un yazdığı biçim: if ($host = …) { return 301 https://…; }  return 404;
  for (const d of all(server, "if")) {
    const says = one(d.block ?? [], "return");
    if (says && toHttps(reply(says))) return [{ path: "/", target: reply(says) }];
  }
  const says = one(server, "return");
  if (says) return [{ path: "/", target: reply(says) }];

  const flat = (list: Directive[]): Directive[] => all(list, "location").flatMap((d) => [d, ...flat(d.block ?? [])]);
  const places = flat(server);
  const named = new Map(places.filter((d) => d.args[0]?.startsWith("@")).map((d) => [d.args[0]!, d.block ?? []]));
  const out: Rule[] = [];
  for (const d of places) {
    const path = d.args.at(-1) ?? "/";
    if (path.startsWith("@") || path.includes(".well-known/acme-challenge") || one(d.block ?? [], "deny")?.args[0] === "all") continue;
    const target = targetOf(d.block ?? [], root, upstreams, named);
    if (target && !out.some((r) => r.path === path)) out.push({ path, ...(d.args.length > 1 && { mod: d.args[0]! }), target });
  }
  if (!out.some((r) => r.path === "/")) out.unshift({ path: "/", target: root ? { kind: "files", text: root } : { kind: "reply", text: "404" } });
  return out.sort((a, b) => Number(b.path === "/") - Number(a.path === "/"));
}

const listenPort = (arg: string) => Number(/^\d+$/.test(arg) ? arg : (/:(\d+)$/.exec(arg)?.[1] ?? 80));

export function readSites(files: Map<string, string>): Site[] {
  const main = files.keys().next().value;
  if (!main) return [];
  const trees = new Map([...files].map(([f, text]) => [f, parseConf(text, f)]));
  const http = all(expand(trees.get(main)!, trees, sh.dirname(main)), "http").flatMap((d) => d.block ?? []);
  const upstreams = new Map(all(http, "upstream").map((d) => [
    (d.args[0] ?? "").toLowerCase(), all(d.block ?? [], "server").flatMap((s) => address(s.args[0] ?? "") ?? []),
  ]));

  const muted = all(http, "access_log").some((d) => d.args[0] === "off");
  const found = all(http, "server").map((d): Site => {
    const b = d.block ?? [];
    const listens = all(b, "listen");
    const names = all(b, "server_name").flatMap((n) => n.args).filter((n) => n && n !== "_").map((n) => n.toLowerCase());
    const https = listens.some((l) => l.args.includes("ssl"));
    const managed = parseManaged(files.get(d.file) ?? "");
    return {
      id: "", names: [...new Set(names)], https, forced: false,
      fallback: listens.some((l) => l.args.includes("default_server") || l.args.includes("default")),
      ports: [...new Set(listens.length ? listens.map((l) => listenPort(l.args[0] ?? "80")) : [80])],
      cert: (https && one(b, "ssl_certificate")?.args[0]) || null,
      rules: rulesOf(b, (one(b, "root") ?? one(http, "root"))?.args[0] ?? "", upstreams),
      file: d.file, line: d.line, managed, counted: !muted && !one(b, "access_log"),
    };
  });

  // Aynı alan adının şifreli ve şifresiz blokları tek satırda görünür.
  const out: Site[] = [];
  const key = (s: Site) => [...s.names].sort().join(" ");
  for (const s of [...found].sort((a, b) => Number(b.https) - Number(a.https))) {
    const secure = !s.https && s.names.length > 0 ? out.find((x) => x.https && key(x) === key(s)) : undefined;
    const plain = s.rules.length === 1 && toHttps(s.rules[0]!.target);
    if (secure && (plain || JSON.stringify(s.rules.map(bare)) === JSON.stringify(secure.rules.map(bare)))) {
      secure.ports = [...new Set([...s.ports, ...secure.ports])].sort((a, b) => a - b);
      secure.forced ||= plain;
      secure.fallback ||= s.fallback;
    } else out.push(s);
  }
  // Certbot ortak blokta tek tek yönlendirir: her adı başka bir şifreli blokta olan salt yönlendirme ayrıca gösterilmez.
  const secured = new Set(out.filter((s) => s.https).flatMap((s) => s.names));
  const shown = out.filter((s) => {
    const spare = !s.https && s.names.length > 0 && s.rules.length === 1 && toHttps(s.rules[0]!.target) && s.names.every((n) => secured.has(n));
    if (spare) for (const x of out) if (x.https && x.names.some((n) => s.names.includes(n))) x.forced = true;
    return !spare;
  });
  shown.forEach((s) => (s.id = `${s.file}:${s.line}`));
  return shown.sort((a, b) => Number(a.names.length === 0) - Number(b.names.length === 0) || (a.names[0] ?? "").localeCompare(b.names[0] ?? ""));
}
const bare = (r: Rule) => [r.path, r.target.kind, r.target.text];

// ------------------------------------------------------------ hedefin sahibi

export interface Box {
  name: string;
  running: boolean;
  /** Durmuş kapsayıcının da ayarından okunur. */
  ports: { host: number; inner: number; local: boolean }[];
  /** Dışarı açılmamış kapılar. */
  hidden: number[];
  ips: string[];
  image: string;
  labels: Record<string, string>;
  /** Aynı Docker ağındakilerin onu çağırdığı adlar. */
  aliases: string[];
}

export interface Listener {
  port: number;
  process: string;
  /** Yalnızca sunucunun içinden ulaşılır. */
  local: boolean;
}

export interface World {
  boxes: Box[];
  listeners: Listener[];
  ips: string[];
  services: Service[];
  projects: Overview;
}

export interface Endpoint {
  id: string;
  kind: "container" | "service" | "project" | "program" | "remote" | "nobody" | "files" | "redirect" | "reply" | "other";
  name: string;
  port: number | null;
  up: boolean | null;
}

export const LOCAL = /^(?:127\.[\d.]+|localhost|::1|0\.0\.0\.0|::)$/;
/** Docker'daki TerDesk projesi projenin adıyla görünür. */
const projectOf = (name: string, w: World) =>
  [...w.projects.projects].sort((a, b) => b.name.length - a.name.length)
    .find((p) => p.kind !== "service" && (name === sh.unitName(p.name) || name.startsWith(`${sh.unitName(p.name)}-`)))?.name;

function boxEnd(b: Box, port: number, w: World): Endpoint {
  const project = projectOf(b.name, w);
  return { id: `c:${b.name}`, kind: project ? "project" : "container", name: project ?? b.name, port, up: b.running };
}

/** Bir servisin o an çalışan kapsayıcısı değil, servisin kendisi hedeftir: kopyalar gelip gider. */
const serviceEnd = (s: Service, port: number): Endpoint => ({ id: `s:${s.name}`, kind: "service", name: s.name, port, up: running(s) > 0 });
export const serviceOf = (b: Box) => b.labels["com.docker.swarm.service.name"] ?? null;

/** `inside`: soran bir kapsayıcıysa onun adı; "localhost" orada kapsayıcının kendisidir. */
export function whoIs({ host, port }: Address, w: World, inside: string | null = null): Endpoint {
  const self = inside !== null && LOCAL.test(host) ? w.boxes.find((b) => b.name === inside) : undefined;
  if (self) return boxEnd(self, port, w);
  if (!LOCAL.test(host) && !w.ips.includes(host) && host !== "host.docker.internal") {
    const name = host.replace(/^tasks\./, "");
    const box = w.boxes.find((b) => b.ips.includes(host)) ?? w.boxes.find((b) => b.name.toLowerCase() === name || b.aliases.includes(name));
    const service = w.services.find((s) => s.ips.includes(host) || s.name.toLowerCase() === name || (box && serviceOf(box) === s.name));
    if (service) return serviceEnd(service, port);
    return box ? boxEnd(box, port, w) : { id: `r:${host}:${port}`, kind: "remote", name: host, port, up: null };
  }
  const service = w.services.find((s) => s.ports.some((p) => p.host === port));
  if (service) return serviceEnd(service, port);
  const boxes = w.boxes.filter((b) => b.ports.some((p) => p.host === port));
  const box = boxes.find((b) => b.running) ?? boxes[0];
  if (box?.running) return boxEnd(box, port, w);
  for (const p of w.projects.projects) {
    if (p.kind !== "service") continue;
    const ports = w.projects.ports.get(sh.unitName(p.name)) ?? [];
    if (ports.some((x) => x.port === port)) return { id: `p:${p.name}`, kind: "project", name: p.name, port, up: true };
  }
  const program = w.listeners.find((l) => l.port === port);
  if (program) return { id: `l:${port}`, kind: "program", name: program.process || t("Unknown program"), port, up: true };
  if (box) return boxEnd(box, port, w);
  const idle = w.projects.projects.find((p) => p.kind === "service" && p.port === port);
  return idle ? { id: `p:${idle.name}`, kind: "project", name: idle.name, port, up: false } : { id: `n:${port}`, kind: "nobody", name: t("Nothing is listening"), port, up: false };
}

export function endpoints(x: Target, w: World, inside: string | null = null): Endpoint[] {
  if (x.kind === "proxy" && x.to.length) return x.to.map((a) => whoIs(a, w, inside));
  const kind = x.kind === "proxy" ? "other" : x.kind;
  return [{ id: `${kind}:${x.text}`, kind, name: x.text, port: null, up: null }];
}

export interface Choice {
  port: number;
  name: string;
  kind: "container" | "service" | "project" | "program";
  up: boolean;
}

/** Alan adı bağlanabilecek yerler. Nginx'in kendisi ve bilinen altyapı servisleri listelenmez. */
export function choices(w: World): Choice[] {
  const out = new Map<number, Choice>();
  const add = (port: number, up: boolean) => {
    if (out.get(port)?.up) return;
    const e = whoIs({ host: "127.0.0.1", port }, w);
    if (e.kind === "container" || e.kind === "service" || e.kind === "project" || e.kind === "program") out.set(port, { port, name: e.name, kind: e.kind, up });
  };
  for (const s of w.services) for (const p of s.ports) add(p.host, running(s) > 0);
  for (const b of w.boxes) for (const p of b.ports) add(p.host, b.running);
  for (const p of w.projects.projects) {
    if (p.kind !== "service") continue;
    const ports = w.projects.ports.get(sh.unitName(p.name)) ?? [];
    for (const x of ports) add(x.port, true);
    if (!ports.length && p.port) add(p.port, false);
  }
  const infrastructure = /^(?:nginx|haproxy|traefik|caddy|apache2|sshd|systemd.*|containerd|dockerd|docker-proxy|cupsd|master|named|dnsmasq|chronyd|mysqld|mariadbd|postgres|redis-server|mongod|memcached)$/;
  for (const l of w.listeners) if (l.port !== 22 && l.process && !infrastructure.test(l.process)) add(l.port, true);
  const rank = { project: 0, service: 1, container: 2, program: 3 };
  return [...out.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name) || a.port - b.port);
}

// ------------------------------------------------------------ sunucudan okunanlar

export interface Routing {
  installed: boolean;
  active: boolean;
  version: [number, number, number];
  ipv6: boolean;
  certbot: boolean;
  /** Güvenlik duvarı açık ve web kapılarına izin vermiyor. */
  blocked: boolean;
  /** Ayar bozuksa Nginx'in söylediği. */
  problem: string;
  files: Map<string, string>;
  sites: Site[];
  /** Nginx kurulu değilken 80 ya da 443'ü tutan. */
  rival: string | null;
  boxes: Box[];
  listeners: Listener[];
  ips: string[];
  haproxy: { active: boolean; config: Haproxy; stats: Map<string, HaStat>; /** Sayaçların okunduğu an. */ at: number } | null;
  /** Kapsayıcının içinde çalışan Nginx ve HAProxy'ler. */
  inner: { box: string; sites: Site[]; haproxy: Haproxy | null }[];
  swarm: Swarm;
}

type Bindings = Record<string, { HostIp?: string; HostPort?: string }[] | null>;

function parseBox(line: string): Box | null {
  try {
    const [name, running, wanted, live, nets, labels, image] = JSON.parse(line) as
      [string, boolean, Bindings | null, Bindings | null, Record<string, { IPAddress?: string; Aliases?: string[] | null; DNSNames?: string[] | null }> | null, (Record<string, string> | null)?, string?];
    const ports: Box["ports"] = [];
    // Çalışırken gerçek kapı, dururken ayardaki okunur: rastgele verilen kapı yalnızca çalışırken bellidir.
    for (const [inner, list] of Object.entries((running ? live : wanted) ?? {})) {
      if (!inner.endsWith("/tcp")) continue;
      for (const b of list ?? []) {
        const host = Number(b.HostPort);
        if (host && !ports.some((p) => p.host === host)) ports.push({ host, inner: parseInt(inner, 10), local: (b.HostIp ?? "").startsWith("127.") });
      }
    }
    const hidden = Object.entries(live ?? {}).filter(([p, l]) => p.endsWith("/tcp") && !l?.length).map(([p]) => parseInt(p, 10));
    const all = Object.values(nets ?? {});
    return {
      name: name.replace(/^\//, ""), running, ports, hidden, ips: all.flatMap((n) => n.IPAddress || []), image: image ?? "", labels: labels ?? {},
      aliases: [...new Set(all.flatMap((n) => [...(n.Aliases ?? []), ...(n.DNSNames ?? [])]).map((a) => a.toLowerCase()))],
    };
  } catch {
    return null;
  }
}

function parseInner(out: string): Routing["inner"] {
  return out.split(/^==kutu== /m).slice(1).flatMap((part) => {
    const end = part.indexOf("\n");
    const text = part.slice(end + 1);
    const files = parseDump(text);
    const sites = readSites(files);
    const haproxy = files.size || !/^\s*(?:frontend|listen)\s/m.test(text) ? null : parseHaproxy(text);
    // Yalnızca kendi dosyalarını sunan Nginx bir yönlendirici değil, sıradan bir kapsayıcıdır.
    return haproxy || sites.some((s) => s.rules.some((r) => r.target.kind === "proxy")) ? [{ box: part.slice(0, end), sites, haproxy }] : [];
  });
}

export function parseRouting(out: string): Routing {
  const [facts = "", dump = "", problem = "", boxes = "", sockets = "", ips = "", wall = "", ha = "", haConfig = "", haStats = "", inner = "", swarm = ""] = out.split(`${sh.SECTION}\n`);
  const says = (word: string) => facts.split("\n").includes(word);
  const v = /nginx\/(\d+)\.(\d+)\.(\d+)/.exec(facts);
  const files = parseDump(dump);
  const listeners: Listener[] = [];
  for (const l of sockets.split("\n")) {
    const at = l.trim().split(/\s+/)[3] ?? "";
    const port = Number(/:(\d+)$/.exec(at)?.[1]);
    const local = /^(?:127\.|\[::1\]|\[::ffff:127\.)/.test(at);
    const same = listeners.find((x) => x.port === port);
    if (same) same.local &&= local;
    else if (port) listeners.push({ port, process: /\(\("([^"]+)"/.exec(l)?.[1] ?? "", local });
  }
  const parsed = boxes.split("\n").flatMap((l) => parseBox(l) ?? []);
  const holder = listeners.find((l) => l.port === 80) ?? listeners.find((l) => l.port === 443);
  const installed = says("installed");
  return {
    installed, active: says("active"), ipv6: says("ipv6"), certbot: says("certbot"),
    version: v ? [Number(v[1]), Number(v[2]), Number(v[3])] : [0, 0, 0],
    blocked: /^Status: active/m.test(wall) && !/^(?:80(?:,443)?(?:\/tcp)?|80:\S+|Nginx (?:Full|HTTP)|Anywhere)\s+(?:\(v6\)\s+)?ALLOW/m.test(wall),
    problem: files.size ? "" : problem.trim(), files, sites: readSites(files),
    rival: installed || !holder ? null : (parsed.find((b) => b.running && b.ports.some((p) => p.host === holder.port))?.name ?? holder.process) || String(holder.port),
    boxes: parsed, listeners, ips: ips.split(/\s+/).filter(Boolean),
    haproxy: haConfig.trim() ? { active: ha.includes("active"), config: parseHaproxy(haConfig), stats: parseHaStats(haStats), at: Date.now() } : null,
    inner: parseInner(inner), swarm: parseSwarm(swarm),
  };
}

export const world = (r: Routing, projects: string): World => ({ boxes: r.boxes, listeners: r.listeners, ips: r.ips, services: r.swarm.services, projects: parseProjects(projects) });

export interface Traffic {
  /** Son bir dakikadaki istekler ve sunucu hataları; anahtar, sitenin ilk adı. */
  sites: Map<string, { count: number; errors: number }>;
  /** "site adres": isteği hangi hedefin yanıtladığı. */
  targets: Map<string, number>;
}
export function parseTraffic(out: string): Traffic | null {
  if (!out.startsWith("on")) return null;
  const sites = new Map<string, { count: number; errors: number }>();
  const targets = new Map<string, number>();
  for (const l of out.split("\n").slice(1)) {
    const m = /^(\S+) (\S+) (\d+) (\d+)$/.exec(l);
    if (!m) continue;
    const name = m[1] === "-" || m[1] === "_" ? "" : m[1]!.toLowerCase();
    const old = sites.get(name);
    sites.set(name, { count: (old?.count ?? 0) + Number(m[3]), errors: (old?.errors ?? 0) + Number(m[4]) });
    targets.set(`${name} ${m[2] === "-" ? "" : m[2]}`, Number(m[3]));
  }
  return { sites, targets };
}

/** `openssl x509 -enddate` satırları: yol ve bitiş. */
export function parseCerts(out: string): Map<string, number> {
  const found = new Map<string, number>();
  for (const l of out.split("\n")) {
    const m = /^(.+)\tnotAfter=(.+)$/.exec(l);
    if (m && !Number.isNaN(Date.parse(m[2]!))) found.set(m[1]!, Date.parse(m[2]!));
  }
  return found;
}

/** Alan adının göstermesi gereken adres. İç ağ adresi ziyaretçinin işine yaramaz. */
export const publicAddress = (ips: string[], host: string) =>
  ips.find((ip) => /^\d+(\.\d+){3}$/.test(ip) && !/^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip)) ?? host;

export interface Dns {
  name: string;
  ips: string[];
  /** Bu sunucuyu mu gösteriyor? */
  here: boolean;
}
/** Son satır, bağlanırken kullanılan adresindir: NAT arkasındaki sunucu kendi dış adresini bilmez. */
export function parseDns(out: string, own: string[]): Dns[] {
  const rows = out.split("\n").filter(Boolean).map((l) => l.split(" ").filter(Boolean));
  const mine = new Set([...own, ...(rows.pop()?.slice(1) ?? [])]);
  return rows.map(([name = "", ...ips]) => ({ name, ips, here: ips.some((ip) => mine.has(ip)) }));
}

// ------------------------------------------------------------ yazılacak ayar

/** TerDesk'in yazdığı dosyanın ilk satırında durur; form buradan doldurulur. */
export interface Managed {
  names: string[];
  port: number;
  https: boolean;
}

const HEAD = "# TerDesk: ";
export const COMMON = "/etc/nginx/conf.d/00-terdesk.conf";

/** Kullanıcının yazdığını alan adına çevirir: adres yapıştırılmış olabilir, Türkçe harfler DNS biçimine döner. */
export function domain(text: string): string | null {
  const bare = text.trim().replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  if (!bare || /[\s:@*]/.test(bare)) return null;
  try {
    const host = new URL(`http://${bare}`).hostname;
    return host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

function parseManaged(text: string): Managed | null {
  if (!text.startsWith(HEAD)) return null;
  try {
    const v = JSON.parse(text.slice(HEAD.length, text.indexOf("\n"))) as Partial<Managed>;
    if (!Array.isArray(v.names) || !v.names.length || !v.names.every((n) => typeof n === "string" && domain(n) === n)) return null;
    if (!Number.isInteger(v.port) || v.port! < 1 || v.port! > 65535) return null;
    return { names: v.names, port: v.port!, https: v.https === true };
  } catch {
    return null;
  }
}

type Host = Pick<Routing, "version" | "ipv6">;

export function siteFile(m: Managed, on: Host): string {
  const [first] = m.names;
  const modern = on.version[0] > 1 || on.version[1] > 25 || (on.version[1] === 25 && on.version[2] >= 1);
  const listen = (port: number, extra: string) => [`    listen ${port}${extra};`, ...(on.ipv6 ? [`    listen [::]:${port}${extra};`] : [])];
  const names = `    server_name ${m.names.join(" ")};`;
  const acme = ["    location ^~ /.well-known/acme-challenge/ {", `        root ${sh.ACME};`, "    }"];
  const pass = [
    "    client_max_body_size 100m;", "",
    "    location / {",
    `        proxy_pass http://127.0.0.1:${m.port};`,
    "        proxy_http_version 1.1;",
    "        proxy_set_header Host $host;",
    "        proxy_set_header X-Real-IP $remote_addr;",
    "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
    "        proxy_set_header X-Forwarded-Proto $scheme;",
    "        proxy_set_header Upgrade $http_upgrade;",
    "        proxy_set_header Connection $terdesk_connection;",
    "        proxy_read_timeout 300s;",
    "    }",
  ];
  const server = (...lines: string[]) => ["server {", ...lines, "}"];
  const head = [HEAD + JSON.stringify({ names: m.names, port: m.port, https: m.https }), `# ${t("Written by TerDesk. If you edit it by hand, TerDesk only shows it from then on.")}`];
  const body = m.https
    ? [
        ...server(...listen(80, ""), names, "", ...acme, "    location / {", "        return 301 https://$host$request_uri;", "    }"), "",
        ...server(
          ...listen(443, modern ? " ssl" : " ssl http2"), ...(modern ? ["    http2 on;"] : []), names, "",
          `    ssl_certificate /etc/letsencrypt/live/${first}/fullchain.pem;`, `    ssl_certificate_key /etc/letsencrypt/live/${first}/privkey.pem;`,
          "    ssl_protocols TLSv1.2 TLSv1.3;", "", ...pass,
        ),
      ]
    : server(...listen(80, ""), names, "", ...acme, ...pass);
  return `${[...head, ...body].join("\n")}\n`;
}

/** Elle değiştirilmiş dosyaya form üzerinden dokunulmaz: yazılan başka bir şey silinirdi. */
export const isOurs = (s: Site, r: Pick<Routing, "version" | "ipv6" | "files">) =>
  s.managed !== null && withoutNotes(r.files.get(s.file) ?? "") === withoutNotes(siteFile(s.managed, r));
// Açıklama satırı dile göre değişir; http2'nin yazımı da Nginx güncellenince değişmiş olabilir.
const withoutNotes = (text: string) => text.trimEnd().replace(/^# (?!TerDesk: ).*\n/gm, "").replace(/ http2;/g, ";").replace(/^ {4}http2 on;\n/gm, "").replace(/^ {4}listen \[::\].*\n/gm, "");

const common = () => [
  `# ${t("Written by TerDesk: shared by the sites it adds, and the live counters.")}`,
  "map $http_upgrade $terdesk_connection {", "    default upgrade;", "    '' '';", "}",
  "log_format terdesk '$msec $status $server_name $upstream_addr';",
  `access_log ${sh.TRAFFIC} terdesk buffer=16k flush=1s;`,
];

/** Ayrı dosya, en son okunur: sıra değişseydi tanınmayan adresleri karşılayan site de değişebilirdi. */
export function placeFor(name: string, files: Map<string, string>): string | null {
  const main = files.keys().next().value;
  if (!main) return null;
  const tree = parseConf(files.get(main)!, main);
  const globs = all(all(tree, "http").flatMap((d) => d.block ?? []), "include").map((d) => d.args[0] ?? "").map((g) => (g.startsWith("/") ? g : `${sh.dirname(main)}/${g}`));
  const dir = ["/etc/nginx/sites-enabled/*", "/etc/nginx/sites-enabled/*.conf", "/etc/nginx/conf.d/*.conf"].find((g) => globs.includes(g));
  return dir ? `${sh.dirname(dir)}/zz-terdesk-${name}.conf` : null;
}

const step = (s: Pick<Step, "id" | "title" | "lines" | "command"> & Partial<Step>): Step => ({ sudo: true, timeout: 120, foreign: [], ...s });

const waiting = () => sh.waitForApt(t("The server is installing something else, for example automatic updates. Waiting for it to finish."));
const install = (packages: string[]) => step({
  id: `install-${packages.join("-")}`, title: t("Install Ubuntu packages"), lines: [`apt-get install ${packages.join(" ")}`], timeout: 1800,
  command: sh.quietInstall(waiting(), packages),
});
export const installNginx = (): Step[] => [install(["nginx"])];

/** Canlı sayaçlar ve sitelerin ortak ayarı. */
export const commonStep = () => step({
  id: "common", title: t("Add the shared settings and the live counters"), lines: [`${t("write")} ${COMMON}`, "nginx -t", "systemctl reload nginx"],
  command: `${sh.trafficRotate()} && ${sh.applyNginx(COMMON, common())}`,
});
export const hasCommon = (r: Pick<Routing, "files">) => r.files.has(COMMON);

export interface Wish extends Managed {
  /** Let's Encrypt'in sertifika sorunlarında yazacağı adres; boş olabilir. */
  email: string;
}

export interface Plan {
  steps: Step[];
  /** Yazılacak dosya ve son hali. */
  file: string;
  text: string;
}

/** Alan adını bağlayan ya da değiştiren adımlar. `now`: değiştirilen site. */
export function planSite(w: Wish, r: Routing, now: Site | null): Plan {
  const first = w.names[0]!;
  const file = now?.file ?? placeFor(first, r.files);
  if (!file) throw new Error(t("Nginx's main settings do not load site files from a known folder, so TerDesk cannot add one."));
  const steps: Step[] = [];
  const site: Managed = { names: w.names, port: w.port, https: w.https };
  const write = (m: Managed, title: string, id: string) => step({
    id, title, lines: [`${t("write")} ${file}`, "nginx -t", "systemctl reload nginx"],
    command: sh.applyNginx(file, siteFile(m, r).trimEnd().split("\n"), m.https ? 443 : 80),
  });
  if (!hasCommon(r)) steps.push(commonStep());
  if (r.blocked) steps.push(step({ id: "firewall", title: t("Let web traffic through the firewall"), lines: ["ufw allow 80,443/tcp"], command: "ufw allow 80,443/tcp" }));
  const sameNames = now?.managed && [...now.managed.names].sort().join() === [...w.names].sort().join() && now.managed.names[0] === first;
  if (w.https && !(now?.managed?.https && sameNames)) {
    if (!r.certbot) steps.push(install(["certbot"]));
    // Sertifika kurumu siteye şifresiz ulaşıp doğrular: önce şifresiz hali açılır.
    steps.push(write({ ...site, https: false }, t("Send {0} to port {1}", first, w.port), "site"));
    const command = sh.certificate(w.names, w.email);
    steps.push(step({ id: "certificate", title: t("Get a free certificate from Let's Encrypt"), lines: [command.replace(/^.*?(?=certbot )/, "")], command, timeout: 300 }));
    steps.push(write(site, t("Turn on HTTPS"), "https"));
  } else steps.push(write(site, t("Send {0} to port {1}", first, w.port), "site"));
  return { steps, file, text: siteFile(site, r) };
}

export function planRemove(s: Site): Step[] {
  const own = s.managed!;
  return [
    step({ id: "remove", title: t("Stop answering for {0}", own.names[0]!), lines: [`rm ${s.file}`, "nginx -t", "systemctl reload nginx"], command: sh.applyNginx(s.file, null) }),
    // Kalsaydı yenilenemeyen sertifika için uyarılar gelirdi.
    ...(own.https ? [step({ id: "certificate", title: t("Delete its certificate"), lines: [`certbot delete --cert-name ${own.names[0]!}`], command: sh.certificateDelete(own.names[0]!) })] : []),
  ];
}

/** Elle yazılmış dosyada yalnızca hedefin adresini değiştirir; sonundaki yol ve dosyanın gerisi aynı kalır. */
export function retarget(text: string, at: [number, number], port: number): string | null {
  const old = text.slice(...at);
  const m = /^(["']?)https?:\/\/[^/$\s"']+(\/[^$"']*)?\1$/.exec(old);
  return m ? `${text.slice(0, at[0])}${m[1]}http://127.0.0.1:${port}${m[2] ?? ""}${m[1]}${text.slice(at[1])}` : null;
}

export const planRetarget = (file: string, text: string, port: number, name: string): Step[] => [
  step({
    id: "site", title: t("Send {0} to port {1}", name, port), lines: [`${t("change only the target in")} ${file}`, "nginx -t", "systemctl reload nginx"],
    command: sh.applyNginx(file, text.replace(/\n$/, "").split("\n")),
  }),
];

/** Aynı ada başka bir dosya da bakıyorsa ikincisini Nginx yok sayar. */
export const takenBy = (names: string[], sites: Site[], except: Site | null) => sites.find((s) => s !== except && s.names.some((n) => names.includes(n))) ?? null;
