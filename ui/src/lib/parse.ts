// Komut çıktılarını arayüzün kullandığı verilere çevirir. Yan etkisi yoktur.
import { decimal, percent } from "./format";
import { SECTION } from "./shell";
import { plural, t } from "../i18n";

const sections = (out: string) => out.split(`${SECTION}\n`);
const lines = (s: string | undefined) => (s ?? "").split("\n").filter((l) => l.trim() !== "");

export interface ServerInfo {
  hostname: string;
  user: string;
  root: boolean;
  home: string;
  os: string;
  kernel: string;
  tools: Set<string>;
  places: string[];
}

export function parseProbe(out: string): ServerInfo {
  const f = out.split("\0");
  if (f.length < 8) throw new Error(t("The server gave an unexpected answer. It may not be running Linux."));
  return {
    hostname: f[0]!,
    user: f[1]!,
    root: f[2] === "0",
    home: f[3] || "/",
    os: f[4] || "Linux",
    kernel: f[5]!,
    tools: new Set(lines(f[6])),
    places: lines(f[7]),
  };
}

export type EntryKind = "dir" | "file" | "other" | "broken";

export interface Entry {
  name: string;
  kind: EntryKind;
  /** Sembolik bağlantıysa gösterdiği yer. */
  link: string | null;
  mode: string;
  owner: string;
  group: string;
  size: number;
  /** Saniye cinsinden Unix zamanı. */
  mtime: number;
}

export function parseList(out: string): Entry[] {
  const f = out.split("\0");
  const entries: Entry[] = [];
  for (let i = 0; i + 9 <= f.length; i += 9) {
    const [own, target, mode, owner, group, size, mtime, name, link] = f.slice(i, i + 9) as [
      string, string, string, string, string, string, string, string, string,
    ];
    const real = own === "l" ? target : own;
    entries.push({
      name,
      kind: real === "d" ? "dir" : real === "f" ? "file" : own === "l" && "NL?".includes(real) ? "broken" : "other",
      link: own === "l" ? link : null,
      mode: mode.padStart(3, "0"),
      owner,
      group,
      size: Number(size),
      mtime: Number(mtime),
    });
  }
  return entries;
}

/** "755" → "rwxr-xr-x" */
export function modeText(mode: string): string {
  return [...mode.slice(-3)]
    .map((d) => {
      const n = Number(d);
      return (n & 4 ? "r" : "-") + (n & 2 ? "w" : "-") + (n & 1 ? "x" : "-");
    })
    .join("");
}

// ------------------------------------------------------------ sistem

export interface CpuTicks {
  busy: number;
  total: number;
}

export interface Disk {
  device: string;
  mount: string;
  size: number;
  used: number;
}

export interface Stats {
  cpu: CpuTicks;
  cores: CpuTicks[];
  memTotal: number;
  memUsed: number;
  swapTotal: number;
  swapUsed: number;
  load: [number, number, number];
  uptime: number;
  disks: Disk[];
  rx: number;
  tx: number;
  clock: string;
}

function ticks(line: string): CpuTicks {
  // user nice system idle iowait irq softirq steal; guest zaten user içinde sayılır.
  const n = line.trim().split(/\s+/).slice(1, 9).map(Number);
  const total = n.reduce((a, b) => a + b, 0);
  return { total, busy: total - (n[3] ?? 0) - (n[4] ?? 0) };
}

/** İki ölçüm arasındaki kullanım, 0-100. */
export function usage(before: CpuTicks | undefined, now: CpuTicks): number {
  if (!before || now.total <= before.total) return 0;
  return Math.min(100, Math.max(0, (100 * (now.busy - before.busy)) / (now.total - before.total)));
}

const VIRTUAL = new Set(["tmpfs", "devtmpfs", "squashfs", "efivarfs", "ramfs", "iso9660", "fuse.lxcfs"]);

export function parseStats(out: string): Stats {
  const [cpu, mem, misc, df, net, clock] = sections(out);
  const cpuLines = lines(cpu);
  const kb = new Map(lines(mem).map((l) => [l.slice(0, l.indexOf(":")), parseInt(l.slice(l.indexOf(":") + 1)) * 1024]));
  const [load, uptime] = lines(misc);
  const loads = (load ?? "").split(" ").map(Number);
  const memTotal = kb.get("MemTotal") ?? 0;
  const free = kb.get("MemAvailable") ?? kb.get("MemFree") ?? 0;

  const seen = new Set<string>();
  const disks: Disk[] = [];
  for (const l of lines(df).slice(1)) {
    const m = /^(.+?)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\/.*)$/.exec(l);
    if (!m) continue;
    const [, device, type, size, used, , , mount] = m as unknown as string[];
    // Docker katmanları (overlay) ana diskin kopyasıdır; yalnızca kökteyse gerçek disktir.
    if (VIRTUAL.has(type!) || (type === "overlay" && mount !== "/") || size === "0" || seen.has(device!)) continue;
    seen.add(device!);
    disks.push({ device: device!, mount: mount!, size: Number(size), used: Number(used) });
  }
  disks.sort((a, b) => Number(b.mount === "/") - Number(a.mount === "/") || a.mount.localeCompare(b.mount));

  let rx = 0;
  let tx = 0;
  for (const l of lines(net)) {
    const i = l.indexOf(":");
    const name = l.slice(0, i).trim();
    // Köprü ve sanal kartlar aynı trafiği ikinci kez sayar.
    if (i < 0 || /^(lo|docker|br-|veth|virbr)/.test(name)) continue;
    const n = l.slice(i + 1).trim().split(/\s+/).map(Number);
    rx += n[0] ?? 0;
    tx += n[8] ?? 0;
  }

  return {
    cpu: ticks(cpuLines[0] ?? ""),
    cores: cpuLines.slice(1).map(ticks),
    memTotal,
    memUsed: memTotal - free,
    swapTotal: kb.get("SwapTotal") ?? 0,
    swapUsed: (kb.get("SwapTotal") ?? 0) - (kb.get("SwapFree") ?? 0),
    load: [loads[0] ?? 0, loads[1] ?? 0, loads[2] ?? 0],
    uptime: Number((uptime ?? "0").split(" ")[0]),
    disks,
    rx,
    tx,
    clock: (clock ?? "").trim(),
  };
}

export interface Process {
  pid: number;
  user: string;
  rss: number;
  /** Başlayalı geçen saniye. */
  age: number;
  command: string;
  /** Kullandığı işlemci zamanı (tik). */
  ticks: number;
}

export function parseProcesses(out: string): { list: Process[]; total: number } {
  const [stat, ps, cpu] = sections(out);
  const used = new Map<number, number>();
  for (const l of lines(stat)) {
    // Program adı parantez içinde ve içinde boşluk ya da parantez olabilir: sondaki ")" esas.
    const end = l.lastIndexOf(")");
    const f = l.slice(end + 2).split(" ");
    if (end > 0) used.set(parseInt(l), Number(f[11]) + Number(f[12]));
  }
  const list: Process[] = [];
  for (const l of lines(ps)) {
    const m = /^\s*(\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s(.*)$/.exec(l);
    if (!m) continue;
    const pid = Number(m[1]);
    list.push({
      pid,
      user: m[2]!,
      rss: Number(m[3]) * 1024,
      age: Number(m[4]),
      command: m[5]!.trim(),
      ticks: used.get(pid) ?? 0,
    });
  }
  return { list, total: ticks(lines(cpu)[0] ?? "").total };
}

export interface Service {
  unit: string;
  active: string;
  sub: string;
  description: string;
  /** enabled, disabled, static, masked… Bilinmiyorsa boş. */
  startup: string;
}

export function parseServices(out: string): Service[] {
  const [units, files] = sections(out);
  const found = new Map<string, Service>();
  for (const l of lines(units)) {
    const m = /^\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(l);
    if (!m || m[2] === "not-found") continue;
    found.set(m[1]!, { unit: m[1]!, active: m[3]!, sub: m[4]!, description: m[5]!, startup: "" });
  }
  for (const l of lines(files)) {
    const [unit, startup] = l.trim().split(/\s+/);
    if (!unit || !startup || unit.endsWith("@.service") || startup === "alias") continue;
    const s = found.get(unit);
    if (s) s.startup = startup;
    else found.set(unit, { unit, active: "inactive", sub: "dead", description: "", startup });
  }
  return [...found.values()].sort((a, b) => a.unit.localeCompare(b.unit));
}

export function parseProperties(out: string): Record<string, string> {
  return Object.fromEntries(lines(out).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

// ------------------------------------------------------------ paketler

export interface Package {
  name: string;
  version: string;
  summary: string;
  /** Bayt; bilinmiyorsa 0. */
  size: number;
}

export interface Update {
  name: string;
  arch: string;
  version: string;
  from: string;
  security: boolean;
  /** false: apt şimdi kurmuyor (kademeli dağıtım ya da sabitlenmiş paket). */
  ready: boolean;
}

export interface UpdateInfo {
  list: Update[];
  /** Güncellemeyle birlikte ilk kez kurulacak paketler (örneğin yeni çekirdek). */
  added: string[];
  orphans: string[];
  reboot: boolean;
  rebootFor: string[];
  /** Paket listesi kaç saniye önce yenilendi; bilinmiyorsa null. */
  age: number | null;
  /** Sunucuda şu an bir kurulum sürüyor. */
  busy: boolean;
  /** Yarıda kesilmiş bir kurulum var. */
  interrupted: boolean;
  /** Bağımlılıklar bozuk, apt prova bile yapamıyor. */
  broken: boolean;
  auto: "on" | "off" | "missing";
  canReleaseUpgrade: boolean;
}

export function parseUpdates(out: string): UpdateInfo {
  const [list = "", plan = "", orphans = "", reboot = "", stamps = "", audit = "", auto = "", release = "", now = ""] = sections(out);
  // Inst bash [5.2-1] (5.2-2 Ubuntu:24.04/noble-updates [amd64]); köşeli eski sürüm yoksa paket yeni kuruluyor.
  const ready = new Set<string>();
  const added: string[] = [];
  for (const l of lines(plan)) {
    const m = /^Inst (\S+) (\[[^\]]+\] )?\(.*\[(\S+)\]\)/.exec(l);
    if (!m) continue;
    const name = m[1]!.split(":")[0]!;
    if (m[2]) ready.add(`${name}:${m[3]}`);
    else added.push(name);
  }
  const broken = !/^\d+ upgraded, /m.test(plan);
  // bash/noble-updates,noble-security 5.2-2 amd64 [upgradable from: 5.2-1]
  const updates = lines(list).flatMap((l) => {
    const m = /^([^/\s]+)\/(\S+)\s+(\S+)\s+(\S+)\s+\[upgradable from: ([^\]]+)\]/.exec(l);
    if (!m) return [];
    const [, name, suites, version, arch, from] = m as unknown as string[];
    return [{ name: name!, arch: arch!, version: version!, from: from!, security: suites!.includes("-security"), ready: broken || ready.has(`${name}:${arch}`) }];
  });
  const stamp = Math.max(0, ...lines(stamps).map(Number).filter(Number.isFinite));
  const [flag, ...rebootFor] = lines(reboot);
  const setting = (key: string) => new RegExp(`^APT::Periodic::${key} "([^"]*)"`, "m").exec(auto)?.[1];
  const installed = lines(auto).some((l) => /^.i\s*$/.test(l));
  return {
    list: updates,
    added,
    orphans: lines(orphans).map((l) => l.split(" ")[1] ?? "").filter(Boolean),
    reboot: flag === "yes",
    rebootFor,
    age: stamp ? Math.max(0, Number(now) - stamp) : null,
    busy: audit.trim() === "busy",
    interrupted: !["", "busy"].includes(audit.trim()),
    broken,
    auto: !installed ? "missing" : setting("Enable") !== "0" && !["0", "", undefined].includes(setting("Unattended-Upgrade")) ? "on" : "off",
    canReleaseUpgrade: release.trim() !== "",
  };
}

/** "New release '26.04.1 LTS' available." satırındaki sürüm. */
export const parseRelease = (out: string) => /New release '([^']+)' available/.exec(out)?.[1] ?? null;

export function parseInstalled(out: string): Package[] {
  return lines(out).flatMap((l) => {
    const [status, name, version, kb, summary] = l.split("\t");
    return status?.startsWith("ii") && name
      ? [{ name, version: version ?? "", summary: summary ?? "", size: Number(kb) * 1024 || 0 }]
      : [];
  });
}

export function parseSearch(out: string): Package[] {
  return lines(out).map((l) => {
    const i = l.indexOf(" - ");
    return { name: i < 0 ? l : l.slice(0, i), summary: i < 0 ? "" : l.slice(i + 3), version: "", size: 0 };
  });
}

// ------------------------------------------------------------ docker

export interface Container {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  project: string;
  /** Swarm kopyasıysa servisi ve kaçıncı kopya olduğu. */
  service: string;
  copy: string;
  imageId: string;
  volumes: string[];
  networks: string[];
}

const json = (out: string) => lines(out).filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Record<string, string>);

export function parseContainers(out: string): Container[] {
  const [list = "", links = ""] = sections(out);
  const used = new Map(lines(links).map((l) => {
    const [id = "", image = "", volumes = "", networks = ""] = l.split("|");
    const words = (s: string) => s.split(" ").filter(Boolean);
    return [id, { imageId: image, volumes: words(volumes), networks: words(networks) }];
  }));
  return json(list).map((c) => {
    const project = /(?:^|,)com\.docker\.compose\.project=([^,]*)/.exec(c.Labels ?? "")?.[1] ?? "";
    const service = /(?:^|,)com\.docker\.swarm\.service\.name=([^,]*)/.exec(c.Labels ?? "")?.[1] ?? "";
    const copy = service ? (/(?:^|,)com\.docker\.swarm\.task\.name=[^,]*?\.(\d+)\./.exec(c.Labels ?? "")?.[1] ?? "") : "";
    // IPv6 satırları IPv4 ile aynı kapıyı tekrarlar.
    const ports = (c.Ports ?? "").split(", ").filter((p) => p.includes("->") && !p.startsWith("[::]")).join(", ");
    return {
      id: c.ID ?? "", name: c.Names ?? "", image: c.Image ?? "", state: c.State ?? "", status: dockerStatus(c.Status ?? ""), ports, project, service, copy,
      ...(used.get(c.ID ?? "") ?? { imageId: "", volumes: [], networks: [] }),
    };
  });
}

const UNITS: Record<string, (n: number) => string> = {
  second: (n) => plural(n, "{0} second", "{0} seconds"),
  minute: (n) => plural(n, "{0} minute", "{0} minutes"),
  hour: (n) => plural(n, "{0} hour", "{0} hours"),
  day: (n) => plural(n, "{0} day", "{0} days"),
  week: (n) => plural(n, "{0} week", "{0} weeks"),
  month: (n) => plural(n, "{0} month", "{0} months"),
  year: (n) => plural(n, "{0} year", "{0} years"),
};
const HEALTH: Record<string, string> = { healthy: t("healthy"), unhealthy: t("health check failing"), "health: starting": t("health check running"), Paused: t("paused") };

function dockerDuration(s: string): string {
  if (/^less than a second/i.test(s)) return t("less than a second");
  const m = /^(About )?(an?|\d+) (second|minute|hour|day|week|month|year)s?/.exec(s);
  if (!m) return s;
  const text = UNITS[m[3]!]!(/^an?$/.test(m[2]!) ? 1 : Number(m[2]));
  return m[1] ? t("about {0}", text) : text;
}

/** "Up 2 hours (healthy)" → "Çalışıyor, 2 saat, sağlıklı". Tanınmayan metin olduğu gibi kalır. */
export function dockerStatus(s: string): string {
  const up = /^Up (.+?)(?: \((.+)\))?$/.exec(s);
  if (up) return t("Up {0}{1}", dockerDuration(up[1]!), up[2] ? `, ${HEALTH[up[2]] ?? up[2]}` : "");
  const down = /^(Exited|Restarting) \((\d+)\) (.+?)(?: ago)?$/.exec(s);
  if (down) {
    const ago = dockerDuration(down[3]!);
    return down[1] === "Exited" ? t("Exited {0} ago (code {1})", ago, down[2]) : t("Restarted {0} ago (code {1})", ago, down[2]);
  }
  return s === "Created" ? t("Created, never started") : s;
}

/** Docker'ın "6.71MB", "424KiB" gibi boyutlarını arayüzün biçimine çevirir. */
export function dockerSize(s: string): string {
  const m = /^([\d.]+)\s*([kKMGT]?)i?B/.exec(s);
  if (!m) return "";
  return `${decimal(Number(m[1]), 1)} ${m[2]!.toUpperCase()}B`;
}

export interface Load {
  /** İşlemci yüzdesi, çubuk için. */
  busy: number;
  cpu: string;
  mem: string;
}
export const parseContainerStats = (out: string) =>
  new Map<string, Load>(json(out).map((s) => [
    s.ID ?? "",
    { busy: parseFloat(s.CPUPerc ?? "0") || 0, cpu: percent(parseFloat(s.CPUPerc ?? "0"), 1), mem: dockerSize(s.MemUsage ?? "") },
  ]));

export interface DockerImage {
  id: string;
  /** "nginx:latest"; adsızsa boş. */
  ref: string;
  size: string;
  /** Unix saniyesi. */
  created: number;
}
export const parseImages = (out: string): DockerImage[] =>
  json(out).map((i) => ({
    id: i.ID ?? "",
    ref: !i.Repository || i.Repository === "<none>" ? "" : i.Tag === "<none>" ? i.Repository : `${i.Repository}:${i.Tag}`,
    size: dockerSize(i.Size ?? ""),
    created: Date.parse((i.CreatedAt ?? "").replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d).*$/, "$1T$2$3:$4")) / 1000 || 0,
  }));

export interface ImageConfig {
  ports: string[];
  volumes: string[];
  command: string;
}
export function parseImageConfig(out: string): ImageConfig {
  const c = (JSON.parse(out) ?? {}) as { ExposedPorts?: object; Volumes?: object; Entrypoint?: string[]; Cmd?: string[] };
  return {
    ports: Object.keys(c.ExposedPorts ?? {}),
    volumes: Object.keys(c.Volumes ?? {}),
    command: [...(c.Entrypoint ?? []), ...(c.Cmd ?? [])].join(" "),
  };
}

export interface Volume {
  name: string;
  driver: string;
  path: string;
}
export const parseVolumes = (out: string): Volume[] =>
  json(out).map((v) => ({ name: v.Name ?? "", driver: v.Driver ?? "", path: v.Mountpoint ?? "" }));
export const parseVolumeSizes = (out: string) =>
  new Map((JSON.parse(out.trim() || "[]") as Record<string, string>[] | null ?? []).map((v) => [v.Name ?? "", dockerSize(v.Size ?? "")]));

export interface Network {
  id: string;
  name: string;
  driver: string;
}
export const parseNetworks = (out: string): Network[] => json(out).map((n) => ({ id: n.ID ?? "", name: n.Name ?? "", driver: n.Driver ?? "" }));

export interface Usage {
  type: string;
  count: number;
  size: string;
}
export const parseUsage = (out: string): Usage[] =>
  json(out).map((u) => ({ type: u.Type ?? "", count: Number(u.TotalCount) || 0, size: dockerSize(u.Size ?? "") }));

