// Yapay zekâ anahtarının şifreli saklanması. Sahte bir sağlayıcı kullanır; gerçek anahtar istemez, sunucuya bir şey yapmaz.
// Kullanım: node dev/deneme/anahtar.mjs <görüntü klasörü> sakla <TERDESK_DATA_DIR>, sonra TerDesk'i kapatıp aç,
//           node dev/deneme/anahtar.mjs <görüntü klasörü> aç <TERDESK_DATA_DIR>
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { attach, check, finish, login, step } from "./ortak.mjs";

const [shots, , data] = process.argv.slice(2);
const KEY = "sk-deneme-cok-gizli-anahtar-8213", FILE = join(data, "ai-other.kilitli"), COPY = join(shots, "anahtar-kopya.kilitli");
const seen = [];
let answers = true;
// Kapı sabit: anahtar yalnızca birlikte saklandığı adrese gider, ikinci çalıştırma aynı adreste olmalı.
const server = createServer((q, r) => {
  seen.push(q.headers.authorization ?? "");
  r.setHeader("content-type", "application/json");
  if (!answers || q.headers.authorization !== `Bearer ${KEY}`) { r.statusCode = 401; return r.end("{}"); }
  r.end(JSON.stringify({ data: [{ id: "model-1" }] }));
});
await new Promise((ok) => server.listen(18213, "127.0.0.1", ok));

const { page, problems } = await attach();
await login(page);
const w = page.locator("section.win", { has: page.locator("header h2", { hasText: /^Projeler$/ }) });
const button = (name) => w.getByRole("button", { name, exact: true });
const until = async (f, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await f()) return true; return false; };
const connected = () => w.getByRole("button", { name: "Bağlantıyı kes" }).isVisible();
/** Anahtarın açık hâli, düz ya da UTF-16 olarak, bu klasördeki dosyalarda geçiyor mu? */
const leaks = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  try {
    if (statSync(p).isDirectory()) return leaks(p);
    const b = readFileSync(p);
    return b.includes(KEY) || b.includes(Buffer.from(KEY, "utf16le")) ? [p] : [];
  } catch { return []; } // Tarayıcının kilitli tuttuğu dosyalar
});
/** Bağlantı formunun göründüğü yer: tanınmayan bir klasör bırakılınca gelen yardım kutusu. */
const form = async () => {
  const box = await page.locator(".home").boundingBox();
  await page.evaluate(([p, x, y]) => window.__olay["tauri://drag-drop"]({ payload: { paths: [p], position: { x: x * devicePixelRatio, y: y * devicePixelRatio } } }), [import.meta.dirname, box.x + box.width - 20, box.y + box.height - 60]);
  await w.locator(".ai").first().waitFor({ timeout: 20000 });
};

await step("sakla", async () => {
  await form();
  await w.locator(".ai select").first().selectOption({ label: "Başka bir sağlayıcı" });
  await w.locator(".ai input").first().fill("http://127.0.0.1:18213");
  await w.locator(".ai input[type=password]").fill(KEY);
  check("saklama seçili geliyor", await w.getByRole("checkbox", { name: "Bu bilgisayarda şifreli sakla" }).isChecked());
  await page.screenshot({ path: join(shots, "anahtar-form.png") });
  await button("Bağlan").click();
  check("yongaya kilitlenerek saklandığı söyleniyor", await until(() => page.getByText("güvenlik yongasına kilitlenerek saklandı").isVisible()));
  check("dosya var", existsSync(FILE));
  check("anahtar diskte açık hâliyle yok", leaks(data).length === 0, leaks(data).join(" "));
  check("anahtar arayüzde kalmıyor", !(await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }))).includes(KEY));
});

await step("aç", async () => {
  await form();
  check("TerDesk yeniden açılınca sormadan bağlanıyor", await until(connected));
  check("doğru anahtar gitti", seen.at(-1) === `Bearer ${KEY}`);
  await button("Bağlantıyı kes").click();
  await w.getByText("şifreli bir anahtar saklı").waitFor();
  await page.waitForTimeout(1500);
  check("bağlantı kesilince kendiliğinden bağlanmıyor", !(await connected()));
  await page.screenshot({ path: join(shots, "anahtar-sakli.png") });
  answers = false;
  await button("Saklananı kullan").click();
  check("sağlayıcı reddederse söyleniyor, kayıt duruyor", (await until(() => w.getByText("API anahtarını kabul etmedi").isVisible())) && existsSync(FILE));
  answers = true;
  await button("Saklananı kullan").click();
  check("yeniden denenebiliyor", await until(connected));
  await button("Bağlantıyı kes").click();
  writeFileSync(COPY, readFileSync(FILE));
  await button("Sil").click();
  await page.getByRole("dialog").getByRole("button", { name: "Sil", exact: true }).click();
  check("silinince dosya gidiyor", await until(() => !existsSync(FILE)));
  writeFileSync(FILE, readFileSync(COPY));
  const r = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("ai_restore", { id: "other" }).then(() => "açıldı", (e) => e.message));
  check("silinmiş kaydın kopyası da açılmıyor", /could not be opened/.test(r), r);
  await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("ai_delete_key", { id: "other" }));
  await w.locator(".ai input[type=password]").fill(KEY);
  await w.locator(".ai input").first().fill("http://127.0.0.1:18213");
  await w.getByText("Bu bilgisayarda şifreli sakla").click();
  check("saklanmasın denince yazısı değişiyor", await w.getByText("diske hiç yazılmaz").isVisible());
  await button("Bağlan").click();
  check("saklanmasın denince diske yazılmıyor", (await until(connected)) && !existsSync(FILE));
  await button("Bağlantıyı kes").click();
  await page.evaluate(() => localStorage.removeItem("terdesk.ai"));
});
check("sayfa hatası yok", problems.length === 0, problems.join(" | "));
finish();
