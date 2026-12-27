import { locale, t } from "../i18n";

// `toLocaleString` her çağrıda biçimlendiriciyi baştan kurar (yirmi mikrosaniye); listeler bunu binlerce kez ister.
const numbers = new Map<string, Intl.NumberFormat>();
/** `n.toLocaleString(locale, …)` ile aynı metin; biçimlendirici bir kez kurulur. */
export function decimal(n: number, digits: number, style: "decimal" | "percent" = "decimal"): string {
  const key = style + digits;
  let f = numbers.get(key);
  if (!f) numbers.set(key, (f = new Intl.NumberFormat(locale, { style, maximumFractionDigits: digits })));
  return f.format(n);
}

const sizes = ["B", "KB", "MB", "GB", "TB", "PB"];

export function bytes(n: number): string {
  let i = 0;
  while (n >= 1024 && i < sizes.length - 1) {
    n /= 1024;
    i++;
  }
  return `${decimal(n, i === 0 || n >= 100 ? 0 : 1)} ${sizes[i]}`;
}

/** 0-100 arası sayı: Türkçede %5, İngilizcede 5%. */
export const percent = (n: number, digits = 0) => decimal(n / 100, digits, "percent");

export function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return t("{0}d {1}h", d, h);
  if (h > 0) return t("{0}h {1}m", h, m);
  if (m > 0) return t("{0} min", m);
  return t("{0} s", Math.floor(seconds));
}

let recent: Intl.DateTimeFormat | undefined;
let old: Intl.DateTimeFormat | undefined;

export function when(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  // Bozuk tarihte `format` hata fırlatır, `toLocaleString` fırlatmaz.
  if (Number.isNaN(d.getTime())) return d.toLocaleString(locale);
  if (d.getFullYear() === new Date().getFullYear()) return (recent ??= new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })).format(d);
  return (old ??= new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" })).format(d);
}

const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
export const byName = (a: string, b: string) => collator.compare(a, b);

/** Büyük/küçük harfe duyarsız arama; Türkçedeki I/ı ve İ/i de eşleşir. */
export function matches(text: string, term: string): boolean {
  const plain = text.toLowerCase();
  if (plain.includes(term.toLowerCase())) return true;
  // Dile göre küçültme otuz kat yavaştır ve sonucu yalnızca büyük I ya da İ varken değiştirir.
  return (/[Iİ]/.test(text) ? text.toLocaleLowerCase(locale) : plain).includes(term.toLocaleLowerCase(locale));
}
