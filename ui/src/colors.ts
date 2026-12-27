// Her sunucunun kendi duvar rengi var: hangi makinede olduğun ilk bakışta belli olsun diye.
import { t } from "./i18n";
export const COLORS = [
  { id: "petrol", name: t("Petrol"), hex: "#1d4a52" },
  { id: "erik", name: t("Plum"), hex: "#55304f" },
  { id: "cam", name: t("Pine"), hex: "#2b4b36" },
  { id: "kiremit", name: t("Brick"), hex: "#873a2a" },
  { id: "lacivert", name: t("Navy"), hex: "#2b3f6b" },
  { id: "fume", name: t("Charcoal"), hex: "#3d4447" },
] as const;

/** Hazır rengin kimliği ya da #rrggbb. Kayıt elle değiştirilmiş olabilir: tanınmayan değer ilk renge döner. */
export const hexOf = (id: string): string =>
  COLORS.find((c) => c.id === id)?.hex ?? (/^#[0-9a-f]{6}$/i.test(id) ? readable(id.toLowerCase()) : COLORS[0].hex);

type Three = [number, number, number];
const linear = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Three;
const toHex = (rgb: number[]) =>
  "#" + rgb.map((v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0")).join("");
const luminance = ([r, g, b]: Three) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Beyaz yazının bu renk üstündeki karşıtlığı. */
export const contrast = (hex: string) => 1.05 / (luminance(linear(hex)) + 0.05);

/** Duvarda beyaz yazı durur: fazla açık renk, tonu değişmeden koyulaşır. */
function readable(hex: string): string {
  const rgb = linear(hex);
  const most = 1.05 / 5.5 - 0.05;
  const now = luminance(rgb);
  return now <= most ? hex : toHex(rgb.map((v) => (v * most) / now));
}

// Özel renk OKLCH ile seçilir: açıklık sabit durduğu için sürgünün her yerinde yazı okunur.
const LIGHTNESS = 0.42;
export const MAX_CHROMA = 0.13;

export function tone(hue: number, chroma: number): string {
  const a = Math.cos((hue * Math.PI) / 180), b = Math.sin((hue * Math.PI) / 180);
  // Ekranın gösteremediği canlılık, gösterebildiği yere kadar kısılır.
  for (let c = chroma; ; c = Math.max(0, c - 0.004)) {
    const l = (LIGHTNESS + 0.3963377774 * a * c + 0.2158037573 * b * c) ** 3;
    const m = (LIGHTNESS - 0.1055613458 * a * c - 0.0638541728 * b * c) ** 3;
    const s = (LIGHTNESS - 0.0894841775 * a * c - 1.291485548 * b * c) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c === 0 || rgb.every((v) => v >= 0 && v <= 1)) return toHex(rgb.map((v) => Math.min(1, Math.max(0, v))));
  }
}

/** Bir rengin sürgülerdeki yeri. */
export function toneOf(hex: string): { hue: number; chroma: number } {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, chroma: Math.min(MAX_CHROMA, Math.hypot(x, y)) };
}
