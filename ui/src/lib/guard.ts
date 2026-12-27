// Sunucudaki güvenlik görevinin (guard.py) yazdıklarını okur. Yan etkisi yoktur.
import { SECTION, type BotLevel, type GuardConfig } from "./shell";

export type Worst = "critical" | "high" | "medium" | "low" | "unknown";
/** auto: sıradaki çalışmada kapanacak. off: düzeltmesi var ama otomatik kapatma açık değil. open: kullanıcıya kalan. */
export type IssueState = "auto" | "off" | "skipped" | "failed" | "open";
export interface Hole {
  id: string;
  severity: Worst;
  text: string;
  url: string;
}
export interface Issue {
  package: string;
  from: string;
  /** Kapatan sürüm; yoksa null. */
  to: string | null;
  worst: Worst;
  count: number;
  holes: Hole[];
  state: IssueState;
  why: string;
  parts?: string[];
}
export interface Target {
  id: string;
  kind: "ubuntu" | "container" | "project";
  name: string;
  detail: string;
  /** Tanınan yazılımlar. Boşsa "temiz" denmez, "tanınmadı" denir. */
  checked: { name: string; version: string }[];
  packages: number;
  note: string;
  issues: Issue[];
}
export interface Report {
  at: number;
  problem: string;
  reboot: boolean;
  targets: Target[];
  extra: string[];
  /** Son çalışma tamamlanamadıysa nedeni; liste bir önceki çalışmadan kalmadır. */
  error: string;
}
export interface Closed {
  at: number;
  target: string;
  name: string;
  package: string;
  from: string;
  to: string;
  ok: boolean;
  text: string;
  count: number;
  ids: string[];
}
export interface Guard {
  installed: boolean;
  /** Sunucudaki betik bu TerDesk'inkiyle aynı mı? */
  current: boolean;
  running: boolean;
  timer: boolean;
  next: number | null;
  report: Report | null;
  history: Closed[];
  now: string;
  config: GuardConfig | null;
  telegram: { bot: string; ok: boolean } | null;
  /** Telegram'dan istek alan görevli; kapalıysa null. */
  bot: { level: BotLevel; current: boolean; active: boolean } | null;
}

const RANK: Worst[] = ["critical", "high", "medium", "low", "unknown"];
export const rank = (w: Worst) => RANK.indexOf(w);
export const heavier = (a: Worst, b: Worst): Worst => (rank(a) <= rank(b) ? a : b);

function json(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const items = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const worst = (v: unknown): Worst => (RANK.includes(v as Worst) ? (v as Worst) : "unknown");

const STATES: IssueState[] = ["auto", "off", "skipped", "failed", "open"];
const issue = (v: Record<string, unknown>): Issue => ({
  package: str(v.package), from: str(v.from), to: str(v.to) || null, worst: worst(v.worst), count: num(v.count),
  // Adres sunucudan gelir ve dışarıda açılır: yalnızca açık veritabanının kendi sayfası kabul edilir.
  holes: items(v.holes).map((h) => ({ id: str(h.id), severity: worst(h.severity), text: str(h.text), url: /^https:\/\/osv\.dev\/vulnerability\/[\w.:-]+$/.test(str(h.url)) ? str(h.url) : "" })),
  state: STATES.includes(v.state as IssueState) ? (v.state as IssueState) : "open", why: str(v.why),
  ...(v.parts ? { parts: strings(v.parts) } : {}),
});

export function parseReport(text: string): Report | null {
  const v = json(text);
  if (!v || !Array.isArray(v.targets)) return null;
  return {
    at: num(v.at) * 1000, problem: str(v.problem), reboot: v.reboot === true, extra: strings(v.extra), error: str(v.error),
    targets: items(v.targets).map((x) => ({
      id: str(x.id), kind: x.kind === "ubuntu" || x.kind === "project" ? x.kind : "container", name: str(x.name), detail: str(x.detail),
      checked: items(x.checked).map((c) => ({ name: str(c.name), version: str(c.version) })), packages: num(x.packages), note: str(x.note), issues: items(x.issues).map(issue),
    })),
  };
}

export function parseGuard(out: string, script: string, botScript = ""): Guard {
  const [sum = "", units = "", report = "", history = "", now = "", config = "", telegram = "", listener = ""] = out.split(`${SECTION}\n`);
  const [active = "", enabled = "", next = ""] = units.split("\n").map((l) => l.trim());
  const c = json(config);
  const g = json(telegram);
  const [asks = "", botSum = "", botState = ""] = listener.split("\n").map((l) => l.trim());
  const b = json(asks);
  const running = active === "activating" || active === "active";
  return {
    installed: sum.trim() !== "" && c !== null, current: sum.trim() === script, running, timer: enabled === "enabled",
    next: /^\d+$/.test(next) ? Number(next) * 1000 : null,
    report: parseReport(report),
    history: history.split("\n").map(json).filter((x) => x !== null).map((x) => ({
      at: num(x.at) * 1000, target: str(x.target), name: str(x.name), package: str(x.package), from: str(x.from), to: str(x.to), ok: x.ok === true,
      text: str(x.text), count: num(x.count), ids: strings(x.ids),
    })).reverse(),
    now: str(json(now)?.text),
    config: c && {
      on: c.on === true, hour: Math.min(23, Math.max(0, Math.trunc(num(c.hour)))), level: c.level === "high" ? "high" : "all", skip: strings(c.skip), lang: str(c.lang) || "en",
    },
    telegram: g && str(g.bot) ? { bot: str(g.bot), ok: g.ok === true } : null,
    bot: b && { level: b.level === "orders" ? "orders" : "reports", current: botSum === botScript, active: botState === "active" },
  };
}

/** Kullanıcının bir şey yapması gerekenler: düzeltmesi kendiliğinden gelmeyecek ya da denenip olmamış, önemli açıklar. */
export const needsYou = (i: Issue) => i.state === "failed" || (i.state === "open" && rank(i.worst) <= 1);
export const fixable = (i: Issue) => i.to !== null && (i.state === "auto" || i.state === "off");

/** Kişinin dışarıda bıraktığı önemli açıklar: iş istemez ama güvenli de sayılmaz. */
export const leftOpen = (i: Issue) => i.state === "skipped" && rank(i.worst) <= 1;

/** Bir hedefin tek bakışta durumu. */
export type Health = "clean" | "unknown" | "low" | "left" | "open" | "soon";
export function health(t: Target): Health {
  if (t.issues.some(needsYou)) return "open";
  if (t.issues.some(fixable)) return "soon";
  if (t.issues.some(leftOpen)) return "left";
  if (t.issues.length) return "low";
  return t.kind !== "ubuntu" && t.checked.length === 0 && t.packages === 0 ? "unknown" : t.note ? "unknown" : "clean";
}

/** Aynı çalışmada kapananlar bir arada, Ubuntu paketleri tek satırda. */
export function byRun(list: Closed[]): { at: number; rows: Closed[] }[] {
  const out: { at: number; rows: Closed[] }[] = [];
  for (const c of list) {
    const last = out.at(-1);
    if (last && last.at - c.at < 4 * 3600_000) last.rows.push(c);
    else out.push({ at: c.at, rows: [c] });
  }
  return out;
}

/** BotFather'ın verdiği anahtarın biçimi. */
export const isBotKey = (s: string) => /^\d+:[\w-]{30,}$/.test(s.trim());

/** Raporu şimdiki ayara göre okur: ayar değişince pencere sıradaki çalışmayı beklemez. */
export function applied(report: Report, config: GuardConfig | null): Report {
  const judge = (target: Target, i: Issue): Issue => {
    if (i.to === null || !["auto", "off", "skipped"].includes(i.state)) return i;
    const state: IssueState = !config?.on ? "off" : config.skip.includes(target.id) || (config.level === "high" && rank(i.worst) > 1) ? "skipped" : "auto";
    return state === i.state ? i : { ...i, state };
  };
  return { ...report, targets: report.targets.map((x) => ({ ...x, issues: x.issues.map((i) => judge(x, i)) })) };
}
