import { locale, t } from "../i18n";

const sizes = ["B", "KB", "MB", "GB", "TB", "PB"];

export function bytes(n: number): string {
  let i = 0;
  while (n >= 1024 && i < sizes.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toLocaleString(locale, { maximumFractionDigits: i === 0 || n >= 100 ? 0 : 1 })} ${sizes[i]}`;
}

/** 0-100 arası sayı: Türkçede %5, İngilizcede 5%. */
export const percent = (n: number, digits = 0) => (n / 100).toLocaleString(locale, { style: "percent", maximumFractionDigits: digits });

export function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return t("{0}d {1}h", d, h);
  if (h > 0) return t("{0}h {1}m", h, m);
  if (m > 0) return t("{0} min", m);
  return t("{0} s", Math.floor(seconds));
}

export function when(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }),
  });
}

const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
export const byName = (a: string, b: string) => collator.compare(a, b);

/** Büyük/küçük harfe duyarsız arama; Türkçedeki I/ı ve İ/i de eşleşir. */
export const matches = (text: string, term: string) =>
  text.toLocaleLowerCase(locale).includes(term.toLocaleLowerCase(locale)) || text.toLowerCase().includes(term.toLowerCase());
