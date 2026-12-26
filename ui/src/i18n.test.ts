import { afterEach, describe, expect, it, vi } from "vitest";
import { backend, tr } from "./tr";

/** Dil modül yüklenirken seçildiği için her dil kendi yüklemesini ister. */
async function load(language: string, saved: string | null = null) {
  vi.resetModules();
  vi.stubGlobal("navigator", { languages: [language] });
  vi.stubGlobal("localStorage", { getItem: () => saved });
  return { i18n: await import("./i18n"), format: await import("./lib/format"), parse: await import("./lib/parse") };
}
afterEach(() => vi.unstubAllGlobals());

const slots = (s: string) => [...new Set(s.match(/\{\d\}/g))].sort().join();

describe("dil seçimi", () => {
  it("kayıtlı dil, sonra sistem dili, sonra İngilizce", async () => {
    const { pickLanguage } = (await load("en-US")).i18n;
    expect(pickLanguage("tr", ["en-US"])).toBe("tr");
    expect(pickLanguage(null, ["de-DE", "tr-TR", "en-US"])).toBe("tr");
    expect(pickLanguage("xx", ["EN-gb"])).toBe("en");
    expect(pickLanguage(null, ["de-DE"])).toBe("en");
    expect(pickLanguage(null, [])).toBe("en");
  });
  it("biçim aynı dilin bölgesinden gelir", async () => {
    expect((await load("en-GB")).i18n.locale).toBe("en-GB");
    expect((await load("en-GB", "tr")).i18n.locale).toBe("tr");
  });
});

describe("çeviriler", () => {
  it("her yer tutucu çeviride de var", () => {
    expect(Object.entries(tr).filter(([k, v]) => slots(k) !== slots(v)).map(([k]) => k)).toEqual([]);
  });
  it("Rust hataları", async () => {
    const own = "Could not read the key file: The system cannot find the file (os error 2)";
    expect((await load("tr-TR")).i18n.fromBackend(own)).toBe("Anahtar dosyası okunamadı: The system cannot find the file (os error 2)");
    const { fromBackend } = (await load("tr-TR")).i18n;
    expect(fromBackend("The keys in the agent were not accepted.")).toBe(backend["The keys in the agent were not accepted."]);
    expect(fromBackend("ls: cannot access 'x'")).toBe("ls: cannot access 'x'");
    expect((await load("en-US")).i18n.fromBackend(own)).toBe(own);
  });
});

describe("İngilizce biçimler", () => {
  it("sayı, süre ve yüzde", async () => {
    const { format } = await load("en-US");
    expect(format.bytes(1536)).toBe("1.5 KB");
    expect(format.duration(90061)).toBe("1d 1h");
    expect(format.percent(5)).toBe("5%");
    expect(format.matches("INSTALL", "install")).toBe(true);
  });
  it("docker durumları tekil ve çoğul", async () => {
    const { dockerStatus } = (await load("en-US")).parse;
    expect(dockerStatus("Up 2 hours")).toBe("Up 2 hours");
    expect(dockerStatus("Up About an hour (healthy)")).toBe("Up about 1 hour, healthy");
    expect(dockerStatus("Exited (137) 3 weeks ago")).toBe("Exited 3 weeks ago (code 137)");
    expect(dockerStatus("Restarting (1) 1 second ago")).toBe("Restarted 1 second ago (code 1)");
  });
  it("Türkçede yüzde işareti başta", async () => {
    expect((await load("tr-TR")).format.percent(5)).toBe("%5");
  });
});
