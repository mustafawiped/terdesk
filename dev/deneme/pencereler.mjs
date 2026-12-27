// Pencereyi sürükleme, yaslama, boyutlandırma, küçültme; resim görüntüleyici; aynı anda iki sunucu.
import { attach, check, finish, login, ssh, step } from "./ortak.mjs";
const shots = process.argv[2];
const { page, problems } = await attach();
await login(page);
const near = (a, b) => Math.abs(a - b) <= 2;
const settle = () => page.waitForTimeout(350);
const drag = async (from, to) => {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
  await settle();
};
const task = (n) => page.locator(`.task[title="${n}"]:visible`);
const width = await page.evaluate(() => innerWidth);

// Alttan taşan pencereye yazınca tarayıcı masaüstünü kaydırmamalı.
await step("taşan pencere", async () => {
  await task("Terminal").click();
  const w = page.locator("section.win:visible").last();
  await w.locator(".xterm").waitFor();
  await page.waitForTimeout(1200);
  const a = await w.boundingBox();
  await drag([a.x + 250, a.y + 16], [a.x + 250, 560]);
  await w.locator(".xterm").click({ position: { x: 60, y: 20 } });
  await page.keyboard.type("seq 60\n");
  await page.waitForTimeout(600);
  await page.keyboard.type("echo deneme");
  await page.waitForTimeout(800);
  check("taşan pencere masaüstünü kaydırmıyor", (await page.evaluate(() => Math.max(...[...document.querySelectorAll("html, body, #root, .room, .desktop, .surface")].map((e) => e.scrollTop)))) === 0);
  await w.locator("header .x").click();
  const d = page.locator("dialog[open]");
  if (await d.isVisible()) await d.locator("button").last().click();
  await w.waitFor({ state: "detached" });
});

await step("pencere", async () => {
  await task("Komut günlüğü").click();
  const w = page.locator("section.win:visible");
  await w.waitFor();
  await settle();
  const a = await w.boundingBox();
  const grab = (b) => [b.x + 250, b.y + 16];
  await drag(grab(a), [a.x + 330, a.y + 66]);
  const b = await w.boundingBox();
  check("sürükleme", near(b.x, a.x + 80) && near(b.y, a.y + 50) && near(b.width, a.width), `${a.x},${a.y} → ${b.x},${b.y}`);
  await drag([b.x + b.width - 1, b.y + b.height - 1], [b.x + b.width - 101, b.y + b.height - 61]);
  const c = await w.boundingBox();
  check("köşeden boyutlandırma", near(c.width, b.width - 100) && near(c.height, b.height - 60) && near(c.x, b.x), `${b.width}x${b.height} → ${c.width}x${c.height}`);
  await drag(grab(c), [1, 400]);
  const l = await w.boundingBox();
  check("sola yaslama", near(l.x, 0) && near(l.width, width / 2));
  await drag(grab(l), [700, 300]);
  const back = await w.boundingBox();
  check("yaslı pencere çekilince eski boyutuna dönüyor", near(back.width, c.width) && near(back.height, c.height), `${back.width}x${back.height}`);
  await drag(grab(back), [width - 1, 400]);
  check("sağa yaslama", near((await w.boundingBox()).x, width / 2));
  await drag(grab(await w.boundingBox()), [900, 1]);
  check("yukarı çekince tam ekran", near((await w.boundingBox()).width, width));
  await w.locator("header").getByRole("button", { name: "Eski boyut" }).click();
  await task("Komut günlüğü").click();
  await settle();
  check("görev çubuğundan küçültme", (await page.locator("section.win:visible").count()) === 0);
  await task("Komut günlüğü").click();
  await w.waitFor();
  await w.locator("header .x").click();
  await settle();
  check("kapatma", (await page.locator("section.win").count()) === 0);
});

await step("resim", async () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  ssh(`echo ${png} | base64 -d > /home/deneme/yedekler/nokta.png; echo bozuk > /home/deneme/yedekler/bozuk.png; chown deneme: /home/deneme/yedekler/*.png`);
  try {
    await page.locator(".desk-icon", { hasText: "yedekler" }).dblclick();
    await page.locator('.file-row[data-name="nokta.png"]').dblclick();
    const img = page.locator("img.image-view");
    await img.waitFor();
    check("resim açılıyor", (await img.evaluate((i) => i.decode().then(() => i.naturalWidth))) === 1);
    await page.locator("section.win.active header .x").click();
    await page.locator('.file-row[data-name="bozuk.png"]').dblclick();
    await page.getByText("Bu dosya resim olarak açılamadı").waitFor();
    check("bozuk resimde açıklama var", true);
  } finally {
    ssh("rm -f /home/deneme/yedekler/nokta.png /home/deneme/yedekler/bozuk.png");
  }
});

await step("iki sunucu", async () => {
  const before = await page.locator("section.win:visible").count();
  await page.locator(".server-btn:visible").click();
  await page.getByRole("menuitem", { name: "Başka sunucuya bağlan" }).click();
  await page.locator(".server").first().click();
  await page.locator("input[type=password]").fill("terdesk-deneme");
  await page.getByRole("button", { name: "Bağlan", exact: true }).click();
  await page.locator(".desk-icon:visible").first().waitFor();
  check("ikinci masaüstü boş açılıyor", (await page.locator("section.win:visible").count()) === 0);
  await task("Sistem").click();
  await page.locator("section.win:visible .procs tbody tr").first().waitFor();
  await page.screenshot({ path: `${shots}/17-ikinci.png` });
  await page.locator(".server-btn:visible").click();
  await page.locator('[role^="menuitem"]').first().click();
  await settle();
  const now = await page.locator("section.win:visible").count();
  check("ilk masaüstüne dönünce pencereleri duruyor", now === before && before > 0, `${before} → ${now}`);
  await page.locator(".server-btn:visible").click();
  await page.getByRole("menuitem", { name: "Bağlantıyı kes" }).click();
  await settle();
  check("biri kesilince öbürü açık kalıyor", (await page.locator(".taskbar:visible").count()) === 1 && (await page.locator("section.win:visible .procs").count()) === 1);
});
check("hata yok", problems.length === 0, problems.join(" ; "));
finish();
