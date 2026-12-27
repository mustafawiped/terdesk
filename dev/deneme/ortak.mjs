// Çalışan TerDesk penceresine bağlanır (9337 numaralı hata ayıklama kapısı).
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../ui/package.json", import.meta.url));
const { chromium } = require("playwright-core");

/** Betikler düğmeleri Türkçe adlarıyla bulur; pencere başka dilde açıksa çevrilir. */
export async function attach(lang = "tr") {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9337");
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(8000);
  if (await page.evaluate((l) => document.documentElement.lang !== l && (localStorage.setItem("terdesk.lang", l), true), lang)) await page.reload();
  const problems = [];
  page.on("pageerror", (e) => problems.push(`sayfa hatası: ${e.message} ${(e.stack ?? "").split("\n").slice(1, 4).join(" ").replace(/https?:\/\/[^/]+/g, "")}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`konsol: ${m.text()}`));
  return { browser, page, problems };
}
/** Sayfayı baştan yükler ve kayıtlı test sunucusuna bağlanır. */
export async function login(page, connect = "Bağlan") {
  // İşletim sisteminin dosya pencereleri ve sürükle-bırak olayı sayfadan sürülemez; yalnız onlar taklit edilir.
  await page.route(/@tauri-apps_plugin-dialog\.js/, (r) => r.fulfill({
    contentType: "text/javascript",
    body: "export const open = async () => window.__sec?.open ?? null; export const save = async () => window.__sec?.save ?? null;",
  }));
  await page.route(/@tauri-apps_api_event\.js/, async (r) => {
    const body = await (await r.fetch()).text();
    const patched = body.replace(/export\s*\{([^}]*)\}/, (_, names) => "const __l = (e, h, o) => { (window.__olay ??= {})[e] = h; return listen(e, h, o); };\nexport {" + names.replace(/\blisten\b/, "__l as listen") + "}");
    await r.fulfill({ contentType: "text/javascript", body: patched });
  });
  await page.reload({ timeout: 30000 }); // Vite, dosya değiştikten sonra ilk açılışta yavaştır.
  await page.evaluate(() => (window.__sec = {}));
  await page.locator(".server").first().click();
  await page.locator("input[type=password]").fill("terdesk-deneme");
  await page.getByRole("button", { name: connect, exact: true }).click();
  await page.locator(".desk-icon").first().waitFor();
}
/** Siteler kişinin gerçek tarayıcısında açılırdı; yalnızca hangi adresin istendiği `window.__acilan` içine yazılır. */
export const catchSites = (page) => page.route(/@tauri-apps_api_core\.js/, async (r) => {
  const body = await (await r.fetch()).text();
  const patched = body.replace(/export\s*\{([^}]*?)(\w+) as invoke,([^}]*)\}\s*from\s*("[^"]+")/, (_, a, name, b, from) =>
    `export {${a}${b}} from ${from};\nimport { ${name} as __invoke } from ${from};\nexport const invoke = (c, a, o) => (c === "open_site" ? ((window.__acilan ??= []).push(a.url), Promise.resolve()) : __invoke(c, a, o));`);
  if (patched === body) throw new Error("open_site yakalanamadı: Vite çıktısının biçimi değişmiş");
  await r.fulfill({ contentType: "text/javascript", body: patched });
});
/** Canlı Rust testleriyle aynı değişkenler: başka adla ya da kapıyla açılmış bir deneme sunucusu için. */
export const BOX = process.env.TERDESK_TEST_BOX ?? "terdesk-test";
export const PORT = process.env.TERDESK_TEST_PORT ?? "2299";
export const ssh = (c) => execFileSync("docker", ["exec", BOX, "sh", "-c", c], { encoding: "utf8" });
export const step = async (name, f) => {
  const only = process.argv[3];
  if (only && !only.split(",").some((o) => name.includes(o))) return;
  try { await f(); } catch (e) { check(name, false, String(e.message).split("\n").slice(0, 3).join(" ")); }
};
let failed = 0;
export function check(name, ok, extra = "") {
  if (!ok) failed++;
  console.log(`${ok ? "geçti " : "KALDI "} ${name}${extra !== "" ? `  [${extra}]` : ""}`);
}
export const finish = () => process.exit(failed ? 1 : 0);
