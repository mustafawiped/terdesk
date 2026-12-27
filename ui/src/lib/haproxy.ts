// HAProxy ayarını ve canlı durumunu okur. Yan etkisi yoktur; ayar hiçbir zaman değiştirilmez.
import type { Address } from "./nginx";

export interface Server {
  name: string;
  to: Address | null;
  backup: boolean;
}

export interface HaRule {
  /** Boşsa bütün adresler. "*.ornek.com" ve "api*" de olabilir. */
  hosts: string[];
  paths: string[];
  backend: string;
  /** Alan adı ve yol dışında kalan koşul, dosyada yazdığı gibi. */
  extra: string;
}

export interface Front {
  name: string;
  /** Web değil, düz bağlantı (veritabanı, posta…). */
  tcp: boolean;
  binds: { port: number; tls: boolean; local: boolean }[];
  forced: boolean;
  rules: HaRule[];
}

export interface Haproxy {
  fronts: Front[];
  backends: Map<string, Server[]>;
}

/** Tırnak, ters bölü ve # açıklaması HAProxy'nin kurallarıyla okunur. */
function words(line: string): string[] {
  const out: string[] = [];
  let word = "";
  let open = false;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && i + 1 < line.length) word += line[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      open = true;
    } else if (c === "\\" && i + 1 < line.length) {
      word += line[++i];
      open = true;
    } else if (c === "#") break;
    else if (/\s/.test(c)) {
      if (open) out.push(word);
      word = "";
      open = false;
    } else {
      word += c;
      open = true;
    }
  }
  if (open) out.push(word);
  return out;
}

function serverAddress(text: string): Address | null {
  const m = /^(?:ipv[46]@)?(\[[^\]]+\]|[^:/@\s]+)(?::\+?(\d+))?$/.exec(text);
  return m ? { host: m[1]!.replace(/^\[|\]$/g, "").toLowerCase(), port: Number(m[2] ?? 80) } : null;
}

function binds(args: string[]): Front["binds"] {
  const tls = args.includes("ssl");
  return (args[0] ?? "").split(",").flatMap((a) => {
    const m = /^(?:ipv[46]@)?(.*):(\d+)(?:-\d+)?$/.exec(a);
    return m ? [{ port: Number(m[2]), tls, local: /^(?:127\.|localhost$|\[?::1\]?$)/.test(m[1]!) }] : [];
  });
}

interface Test {
  hosts: string[];
  paths: string[];
  extra: string;
}

/** `hdr(host) -i ornek.com`, `path_beg /api` */
function testOf(args: string[]): Test {
  const [fetch = "", ...rest] = args;
  const values: string[] = [];
  let how = "";
  let list = "";
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "-m") how = rest[++i] ?? "";
    else if (rest[i] === "-f") list = rest[++i] ?? "";
    else if (!/^-[a-z]$/.test(rest[i]!) && rest[i] !== "--") values.push(rest[i]!);
  }
  const raw = { hosts: [], paths: [], extra: args.join(" ") };
  if (list || !values.length) return raw;
  const suffix = /_(beg|end|dom|sub|reg|dir|str)(?=\(|,|$)/.exec(fetch)?.[1] ?? how;
  const host = /^(?:req\.)?f?hdr(?:_\w+)?\(host\b/i.test(fetch) || /^(?:req_ssl_sni|req\.ssl_sni|ssl_fc_sni)/.test(fetch);
  if (host) {
    if (suffix === "reg") return { hosts: values.map((v) => `~${v}`), paths: [], extra: "" };
    const name = (v: string) => (suffix === "end" ? `*${v}` : suffix === "beg" ? `${v}*` : suffix === "sub" ? `*${v}*` : suffix === "dom" ? `*.${v}` : v).toLowerCase();
    return { hosts: values.flatMap((v) => (suffix === "dom" ? [v.toLowerCase(), name(v)] : [name(v)])), paths: [], extra: "" };
  }
  if (/^(?:path|url)(?:_\w+)?(?:,|$)/.test(fetch))
    return { hosts: [], paths: values.map((v) => (suffix === "beg" || suffix === "dir" ? v : suffix === "end" ? `*${v}` : suffix === "reg" ? `~ ${v}` : suffix === "sub" ? `*${v}*` : `= ${v}`)), extra: "" };
  return raw;
}

/** `if a b !c or { path_beg /x }`: "or" ile ayrılan her parça ayrı bir kuraldır. */
function conditions(args: string[], acls: Map<string, Test[]>): Test[] {
  if (args[0] !== "if") return [{ hosts: [], paths: [], extra: args.join(" ") }];
  const parts: Test[][] = [[]];
  for (let i = 1; i < args.length; i++) {
    const w = args[i]!;
    if (w === "or" || w === "||") parts.push([]);
    else if (w === "{" || w === "!{") {
      const end = args.indexOf("}", i);
      const inner = args.slice(i + 1, end < 0 ? undefined : end);
      parts.at(-1)!.push(w === "{" ? testOf(inner) : { hosts: [], paths: [], extra: `! ${inner.join(" ")}` });
      i = end < 0 ? args.length : end;
    } else {
      const found = w.startsWith("!") ? undefined : acls.get(w);
      parts.at(-1)!.push(found && found.every((x) => !x.extra)
        ? { hosts: found.flatMap((x) => x.hosts), paths: found.flatMap((x) => x.paths), extra: "" } : { hosts: [], paths: [], extra: w });
    }
  }
  return parts.map((p) => ({ hosts: [...new Set(p.flatMap((x) => x.hosts))], paths: [...new Set(p.flatMap((x) => x.paths))], extra: p.map((x) => x.extra).filter(Boolean).join(" ") }));
}

export function parseHaproxy(text: string): Haproxy {
  const fronts: Front[] = [];
  const backends = new Map<string, Server[]>();
  let common = false;
  let kind = "";
  let front: Front | null = null;
  let servers: Server[] = [];
  let acls = new Map<string, Test[]>();
  let fallback = "";
  const close = () => {
    if (front && fallback) front.rules.push({ hosts: [], paths: [], backend: fallback, extra: "" });
    front = null;
    fallback = "";
  };
  for (const line of text.split(/\r?\n/)) {
    const [name = "", ...args] = words(line);
    if (!name) continue;
    if (/^(?:global|defaults|frontend|backend|listen|userlist|peers|resolvers|mailers|cache|program|http-errors|ring|fcgi-app|crt-store|log-forward)$/.test(name)) {
      close();
      kind = name;
      acls = new Map();
      if (kind === "defaults") common = false;
      if (kind === "frontend" || kind === "listen") {
        front = { name: args[0] ?? "", tcp: common, binds: binds(args.slice(1)), forced: false, rules: [] };
        fronts.push(front);
      }
      if (kind === "backend" || kind === "listen") backends.set(args[0] ?? "", (servers = []));
      if (kind === "listen") fallback = args[0] ?? "";
      continue;
    }
    if (name === "mode" && kind === "defaults") common = args[0] === "tcp";
    if ((kind === "backend" || kind === "listen") && (name === "server" || name === "server-template")) {
      const at = name === "server" ? 1 : 2;
      servers.push({ name: args[0] ?? "", to: serverAddress(args[at] ?? ""), backup: args.includes("backup") });
    }
    const f = front as Front | null;
    if (!f) continue;
    if (name === "mode") f.tcp = args[0] === "tcp";
    else if (name === "bind") f.binds.push(...binds(args));
    else if (name === "acl") acls.set(args[0] ?? "", [...(acls.get(args[0] ?? "") ?? []), testOf(args.slice(1))]);
    else if (name === "default_backend") fallback = args[0] ?? "";
    else if (name === "use_backend") for (const c of args.length > 1 ? conditions(args.slice(1), acls) : [{ hosts: [], paths: [], extra: "" }]) f.rules.push({ ...c, backend: args[0] ?? "" });
    else if ((name === "redirect" || (name === "http-request" && args[0] === "redirect")) && /\bscheme https\b/.test(args.join(" "))) f.forced = true;
  }
  close();
  return { fronts, backends };
}

export interface HaStat {
  up: boolean;
  /** HAProxy başladığından beri gelen istek ya da bağlantı. */
  total: number;
}
/** `show stat` çıktısı; anahtar "arka uç/sunucu". */
export function parseHaStats(out: string): Map<string, HaStat> {
  const rows = out.split("\n").filter(Boolean).map((l) => l.replace(/^# /, "").split(","));
  const head = rows.shift() ?? [];
  const at = (name: string) => head.indexOf(name);
  const [px, sv, status, req, sess] = [at("pxname"), at("svname"), at("status"), at("req_tot"), at("stot")];
  const stats = new Map<string, HaStat>();
  if (px < 0 || sv < 0) return stats;
  for (const r of rows) stats.set(`${r[px]}/${r[sv]}`, { up: !/^(?:DOWN|MAINT|NOLB)/.test(r[status] ?? ""), total: Number(r[req] || r[sess] || 0) });
  return stats;
}
