// Arayüz dili. Kodda İngilizce metin durur, karşılığı `tr.ts` içindedir; eksik çeviri derlenmez.
// Dil açılışta bir kez seçilir: değiştirmek sayfayı yeniler, bu yüzden metinler sabitlerde de durabilir.
import { backend, tr } from "./tr";

export type Key = keyof typeof tr;
type Arg = string | number | false | null | undefined;

/** Yeni dil: çeviri dosyasını ekle ve buraya yaz. */
const catalogs: Record<string, Record<Key, string> | null> = { en: null, tr };
export const LANGUAGES = [["en", "English"], ["tr", "Türkçe"]] as const;

const SAVED = "terdesk.lang";

export function pickLanguage(saved: string | null, system: readonly string[]): string {
  return [saved ?? "", ...system].map((l) => l.toLowerCase().split("-")[0]!).find((l) => l in catalogs) ?? "en";
}

export const lang = pickLanguage(globalThis.localStorage?.getItem(SAVED) ?? null, globalThis.navigator?.languages ?? []);
const catalog = catalogs[lang];
/** Sayı ve tarih biçimi: aynı dilin bölgesi Windows'tan gelir (en-GB, en-US gibi). */
export const locale = globalThis.navigator?.languages?.find((l) => l.toLowerCase().split("-")[0] === lang) ?? lang;

export function setLanguage(id: string) {
  localStorage.setItem(SAVED, id);
  location.reload();
}

const fill = (text: string, args: readonly Arg[]) =>
  text.replace(/\{(\d)\}/g, (_, i: string) => {
    const a = args[Number(i)];
    return a === false || a == null ? "" : String(a);
  });

export const t = (key: Key, ...args: Arg[]): string => fill(catalog?.[key] ?? key, args);

/** İngilizcede tekil ve çoğul ayrıdır; Türkçede ikisi aynı yazılır. */
export const plural = (n: number, one: Key, many: Key): string => t(n === 1 ? one : many, n);

const patterns = Object.keys(backend)
  .filter((k) => k.includes("{0}"))
  .map((k) => [k as Key, new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\d\}/g, "(.+)")}$`, "s")] as const);

/** Rust tarafının İngilizce hatası; çevirisi olmayan metin olduğu gibi kalır. */
export function fromBackend(message: string): string {
  if (!catalog) return message;
  if (Object.hasOwn(backend, message)) return catalog[message as Key];
  for (const [key, re] of patterns) {
    const m = re.exec(message);
    if (m) return t(key, ...m.slice(1));
  }
  return message;
}
