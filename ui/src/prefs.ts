// Görünüm tercihleri: bu bilgisayarda, tek anahtar altında durur. Sunucuya ait olan tek şey, rengi, sunucu kaydındadır.
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useSyncExternalStore } from "react";

const SAVED = "terdesk.look";

export const THEMES = ["system", "light", "dark"] as const;
export const MOTIONS = ["full", "less", "off"] as const;
/** Yazı boyutu bütün arayüzü ölçekler. */
export const TEXT_SIZES = { small: 0.9, normal: 1, large: 1.15, largest: 1.3 } as const;
export const TERMINAL_TEXT = { min: 10, max: 24 } as const;

export interface Prefs {
  theme: (typeof THEMES)[number];
  text: keyof typeof TEXT_SIZES;
  motion: (typeof MOTIONS)[number];
  /** Görev çubuğundaki sıra. Burada adı geçmeyen uygulama sona eklenir. */
  order: string[];
  /** Görev çubuğundan kaldırılanlar; sıradaki yerleri durur. */
  off: string[];
  /** Açık uygulamaların adı simgesinin yanında yazar. */
  labels: boolean;
  gauges: boolean;
  /** Terminaldeki yazının boyu, piksel. */
  terminalText: number;
}

export const DEFAULTS: Prefs = { theme: "system", text: "normal", motion: "full", order: [], off: [], labels: false, gauges: true, terminalText: 14 };

/** Kayıt eski, eksik ya da bozuk olabilir: okunamayan her değer varsayılana döner. */
export function parsePrefs(saved: string | null): Prefs {
  let raw: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(saved ?? "{}");
    if (typeof v === "object" && v !== null && !Array.isArray(v)) raw = v as Record<string, unknown>;
  } catch {
    // Bozuk kayıt, hiç kayıt yokmuş gibi sayılır.
  }
  const one = <T extends string>(v: unknown, of: readonly T[], or: T): T => (of.includes(v as T) ? (v as T) : or);
  const names = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))] : []);
  const yes = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
  const size = raw.terminalText;
  return {
    theme: one(raw.theme, THEMES, DEFAULTS.theme),
    text: one(raw.text, Object.keys(TEXT_SIZES) as Prefs["text"][], DEFAULTS.text),
    motion: one(raw.motion, MOTIONS, DEFAULTS.motion),
    order: names(raw.order),
    off: names(raw.off),
    labels: yes(raw.labels, DEFAULTS.labels),
    gauges: yes(raw.gauges, DEFAULTS.gauges),
    terminalText: typeof size === "number" && size >= TERMINAL_TEXT.min && size <= TERMINAL_TEXT.max ? Math.round(size) : DEFAULTS.terminalText,
  };
}

/** Bilinen uygulamaları kişinin sırasına dizer; kaldırılanlar ayrı gelir. */
export function arrange<A extends string>(apps: readonly A[], p: Pick<Prefs, "order" | "off">): { on: A[]; off: A[] } {
  const all = [...p.order.filter((a): a is A => apps.includes(a as A)), ...apps.filter((a) => !p.order.includes(a))];
  return { on: all.filter((a) => !p.off.includes(a)), off: all.filter((a) => p.off.includes(a)) };
}

/** `id`, `target` uygulamasının hemen önüne ya da arkasına geçer. */
export function place<A extends string>(apps: readonly A[], order: readonly string[], id: A, target: A, after: boolean): A[] {
  // Kaldırılmış ya da bu sunucuda bulunmayan uygulamalar da sırada kalır: başka sunucuda yerleri kaybolmasın.
  const all = arrange(apps, { order: [...order], off: [] }).on.filter((a) => a !== id);
  all.splice(all.indexOf(target) + (after ? 1 : 0), 0, id);
  return all;
}

const root = globalThis.document?.documentElement;
let now = parsePrefs(globalThis.localStorage?.getItem(SAVED) ?? null);
const listeners = new Set<() => void>();

function apply() {
  if (!root) return;
  root.style.colorScheme = now.theme === "system" ? "" : now.theme;
  root.dataset.motion = now.motion;
}
apply();

export const prefs = () => now;

export function setPrefs(patch: Partial<Prefs>) {
  now = { ...now, ...patch };
  localStorage.setItem(SAVED, JSON.stringify(now));
  apply();
  for (const f of listeners) f();
}

export const usePrefs = () =>
  useSyncExternalStore((f) => {
    listeners.add(f);
    return () => void listeners.delete(f);
  }, prefs);

/**
 * Tarayıcının kendi yakınlaştırması: imleç, pencere ve menü konumları aynı birimde kalır.
 * CSS `zoom` ile olsaydı sürükleme ile pencere farklı ölçeklerde yürürdü.
 */
export const zoom = (text: Prefs["text"]) => getCurrentWebview().setZoom(TEXT_SIZES[text]);
