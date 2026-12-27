import { describe, expect, it } from "vitest";
import { contrast, hexOf, tone, toneOf } from "./colors";
import { arrange, DEFAULTS, parsePrefs, place } from "./prefs";

describe("kayıtlı tercihler", () => {
  it("kayıt yoksa ya da bozuksa varsayılanlar gelir", () => {
    for (const bad of [null, "", "{", "null", "[]", "3", '"x"']) expect(parsePrefs(bad)).toEqual(DEFAULTS);
  });

  it("yanlış türdeki değer tek başına düşer, gerisi korunur", () => {
    expect(parsePrefs(JSON.stringify({ theme: "dark", text: "toString", motion: 4, order: "files", off: ["log", 3, "log"], labels: "evet", gauges: false, terminalText: 900 })))
      .toEqual({ ...DEFAULTS, theme: "dark", off: ["log"], gauges: false });
  });

  it("yazılan aynen geri okunur", () => {
    const p = { ...DEFAULTS, text: "largest" as const, motion: "off" as const, order: ["log", "files"], labels: true, terminalText: 18 };
    expect(parsePrefs(JSON.stringify(p))).toEqual(p);
  });
});

describe("görev çubuğu sırası", () => {
  const apps = ["files", "terminal", "docker", "log"];

  it("tanınmayan ad atlanır, yeni uygulama sona eklenir", () => {
    expect(arrange(apps, { order: ["log", "eski", "files"], off: ["terminal", "eski"] })).toEqual({ on: ["log", "files", "docker"], off: ["terminal"] });
  });

  it("taşınan uygulama hedefin yanına geçer, sırada olmayanların yeri durur", () => {
    expect(place(apps, [], "log", "files", false)).toEqual(["log", "files", "terminal", "docker"]);
    expect(place(apps, [], "files", "log", true)).toEqual(["terminal", "docker", "log", "files"]);
    expect(place(apps, ["docker", "log", "files", "terminal"], "log", "terminal", true)).toEqual(["docker", "files", "terminal", "log"]);
  });
});

describe("duvar rengi", () => {
  it("üstündeki beyaz yazı her renkte okunur", () => {
    for (let hue = 0; hue < 360; hue += 15) for (const c of [0, 0.06, 0.13]) expect(contrast(tone(hue, c))).toBeGreaterThan(5.5);
    for (const light of ["#ffffff", "#ffe600", "#7fd0ff"]) expect(contrast(hexOf(light))).toBeGreaterThan(5.4);
  });

  it("hazır renkler ve koyu özel renk değişmez, tanınmayan değer ilk renge döner", () => {
    expect(hexOf("kiremit")).toBe("#873a2a");
    expect(hexOf("#20304A")).toBe("#20304a");
    for (const bad of ["", "red", "#12", "url(x)"]) expect(hexOf(bad)).toBe("#1d4a52");
  });

  it("sürgüler kayıtlı rengin yerini bulur", () => {
    const { hue, chroma } = toneOf(tone(30, 0.1));
    expect(Math.abs(hue - 30)).toBeLessThan(1);
    expect(chroma).toBeCloseTo(0.1, 2);
  });
});
