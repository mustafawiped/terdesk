// Görünüm penceresi: her seçim anında uygulanır, yeniden açılışta durur, sıfırlanır.
// Kullanım: node dev/deneme/gorunum.mjs <görüntü klasörü> [adım,adım]
// Kişinin kendi tercihleri ve sunucu rengi betik bitince geri konur.
import { mkdirSync } from "node:fs";
import { attach, check, finish, login, step } from "./ortak.mjs";

const shots = process.argv[2] ?? "dev/deneme/goruntuler";
mkdirSync(shots, { recursive: true });
const { browser, page, problems } = await attach();
const own = await page.evaluate(() => localStorage.getItem("terdesk.look"));
const put = (v) => page.evaluate((v) => (v === null ? localStorage.removeItem("terdesk.look") : localStorage.setItem("terdesk.look", v)), v);
const look = () => page.evaluate(() => JSON.parse(localStorage.getItem("terdesk.look") ?? "{}"));
const profiles = () => page.evaluate(() => window.__TAURI_INTERNALS__.invoke("load_profiles"));
const until = async (f, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(100)) if (await f()) return true; return false; };
const bar = () => page.locator(".task-apps .task").evaluateAll((all) => all.map((b) => b.dataset.app));
const w = page.locator("section.win", { has: page.locator("header h2", { hasText: /^Görünüm$/ }) });
const pick = (name) => w.locator("label", { has: page.getByRole("radio", { name, exact: true }) }).click();
const open = async () => { if (!(await w.isVisible())) await page.locator('.task[title="Görünüm"]').click(); await w.locator(".look").waitFor(); await page.waitForTimeout(350); };

await put(null);
await login(page);
const saved = await profiles();
await open();

await step("tema", async () => {
  const ink = () => page.evaluate(() => getComputedStyle(document.querySelector(".taskbar")).backgroundColor);
  await pick("Açık"); await page.waitForTimeout(500);
  const light = await ink();
  await pick("Koyu"); await page.waitForTimeout(500);
  check("koyu tema hemen uygulanıyor", (await ink()) !== light, `${light} / ${await ink()}`);
  await page.screenshot({ path: `${shots}/g-koyu.png` });
});

await step("çubuk", async () => {
  const before = await bar();
  await w.locator('.mini-task[data-app="files"]').click();
  await page.keyboard.press("Control+ArrowRight");
  check("klavyeyle taşınıyor", await until(async () => (await bar())[1] === "files"), (await bar()).join(" "));
  // Gerçek çubukta fareyle, ilk yerine geri. Simge yerine kaymadan ölçülmez.
  await page.waitForTimeout(400);
  const a = await page.locator('.task[data-app="files"]').boundingBox(), b = await page.locator(`.task[data-app="${before[1]}"]`).boundingBox();
  const wins = await page.locator("section.win").count();
  await page.mouse.move(a.x + a.width / 2, a.y + 20); await page.mouse.down();
  await page.mouse.move(b.x + 2, b.y + 20, { steps: 10 }); await page.mouse.up();
  await page.waitForTimeout(400);
  check("görev çubuğunda sürükleyerek taşınıyor", (await bar()).join() === before.join(), (await bar()).join(" "));
  check("sürüklemek pencere açmıyor", (await page.locator("section.win").count()) === wins);
  await w.locator('.mini-task[data-app="packages"]').click();
  await w.getByRole("button", { name: "Çubuktan kaldır" }).click();
  check("kaldırılan simge çubukta yok", await until(async () => !(await bar()).includes("packages")));
  await page.locator(".task-more").click();
  check("üç noktada duruyor", await page.getByRole("menuitem", { name: "Paketler" }).isVisible());
  await page.keyboard.press("Escape");
});

await step("renk", async () => {
  await pick("Özel renk");
  await w.getByLabel("Renk tonu").fill("20");
  check("özel renk sunucu kaydına yazılıyor", await until(async () => (await profiles())[0].color?.startsWith("#")));
  check("masaüstü aynı renkte", (await page.evaluate(() => document.documentElement.style.getPropertyValue("--wall"))) === (await profiles())[0].color);
});

await step("yazı", async () => {
  const width = () => page.evaluate(() => innerWidth);
  const normal = await width();
  await pick("En büyük");
  check("yazı boyutu bütün ekranı büyütüyor", await until(async () => Math.abs(normal / (await width()) - 1.3) < 0.03), `${normal} → ${await width()}`);
  await page.waitForTimeout(400);
  const inside = await page.locator("section.win:visible").evaluateAll((all) => all.every((x) => x.getBoundingClientRect().right <= innerWidth + 1 && x.getBoundingClientRect().top >= 0));
  check("pencereler ekranda kalıyor", inside);
  await page.screenshot({ path: `${shots}/g-buyuk.png` });
  await pick("Normal");
  check("normale dönüyor", await until(async () => Math.abs((await width()) - normal) < 3), `${await width()}`);
});

await step("terminal", async () => {
  await page.locator('.task[title="Terminal"]').click();
  const rows = page.locator(".xterm-rows > div");
  await rows.first().waitFor();
  await page.waitForTimeout(700);
  const count = await rows.count();
  await page.locator('.task[title="Görünüm"]').click();
  for (let i = 0; i < 4; i++) await w.getByRole("button", { name: "Terminal yazısını büyüt" }).click();
  check("açık terminalde yazı büyüyor", await until(async () => (await rows.count()) < count), `${count} → ${await rows.count()} satır`);
});

await step("hareket", async () => {
  await pick("Kapalı");
  await page.locator('.task[title="Komut günlüğü"]').click();
  const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.("section.win") && a.playState === "running" && a.effect.getTiming().duration > 1).length);
  check("kapalıyken pencere canlandırılmıyor", moving === 0, String(moving));
});

await step("kalıcı", async () => {
  await login(page);
  const now = await look();
  check("yeniden açılınca tercihler duruyor", now.motion === "off" && now.off?.includes("packages") && !(await bar()).includes("packages"), JSON.stringify(now));
  await open();
  await w.getByRole("button", { name: "İlk haline döndür" }).click();
  check("sıfırlama her şeyi geri alıyor", await until(async () => (await bar()).includes("packages") && (await look()).theme === "system"));
  await w.getByRole("button", { name: "Sıfırlamayı geri al" }).click();
  check("sıfırlama geri alınıyor", await until(async () => (await look()).motion === "off"));
  await put("{bozuk");
  await login(page);
  check("bozuk kayıtla açılıyor", (await bar()).length > 5);
});

check("sayfada hata yok", problems.length === 0, problems.join(" | ").slice(0, 400));
await page.evaluate((all) => window.__TAURI_INTERNALS__.invoke("save_profiles", { profiles: all }), saved);
await put(own);
await page.reload();
await browser.close();
finish();
