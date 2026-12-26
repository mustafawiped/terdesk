const sizes = ["B", "KB", "MB", "GB", "TB", "PB"];

export function bytes(n: number): string {
  let i = 0;
  while (n >= 1024 && i < sizes.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toLocaleString("tr", { maximumFractionDigits: i === 0 || n >= 100 ? 0 : 1 })} ${sizes[i]}`;
}

export function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} gün ${h} sa`;
  if (h > 0) return `${h} sa ${m} dk`;
  if (m > 0) return `${m} dk`;
  return `${Math.floor(seconds)} sn`;
}

export function when(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString("tr", {
    day: "numeric",
    month: "short",
    ...(sameYear ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }),
  });
}

const collator = new Intl.Collator("tr", { numeric: true, sensitivity: "base" });
export const byName = (a: string, b: string) => collator.compare(a, b);

/** Türkçe büyük/küçük harfe duyarsız arama. */
export const matches = (text: string, term: string) =>
  text.toLocaleLowerCase("tr").includes(term.toLocaleLowerCase("tr")) || text.toLowerCase().includes(term.toLowerCase());
