// İngilizce arayüz: dil seçici, Türkçe kalan metin ve sığmayan yazı. Her pencereyi açıp ekran görüntüsü alır.
import { attach, check, finish, login, ssh, step } from "./ortak.mjs";
const shots = process.argv[2];
const { page, problems } = await attach("tr");
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await f()) return true; return false; };

await page.reload();
await Promise.all([page.waitForNavigation(), page.locator(".lang select").selectOption("en")]);
await page.getByRole("button", { name: "Connect", exact: true }).waitFor();
check("seçici dili değiştiriyor", (await page.evaluate(() => document.documentElement.lang)) === "en");
await page.screenshot({ path: `${shots}/en-0-connect.png` });

/** Sunucudan gelen metinler (dosya adı, çıktı) Türkçe olabilir; yalnız arayüzün kendi yazılarına bakılır. */
const look = async (name) => {
  await page.waitForTimeout(400);
  const bad = await page.evaluate(() => {
    const own = "button, label, h1, h2, h3, h4, th, footer, header, .note, .banner, .tags, .empty, .task, dialog, .gauge, .lock, [role=tab]";
    const seen = [...document.querySelectorAll(own)].filter((e) => e.offsetParent && !e.closest(".desk-icon, .lang, .xterm, .code-screen, .cm-editor, .item, tbody"));
    const turkish = new Set(), cut = new Set();
    for (const e of seen) {
      for (const s of [e.innerText, e.title, e.getAttribute("aria-label")]) if (/[çğışöüÇĞİŞÖÜ]/.test(s ?? "")) turkish.add(s.slice(0, 80));
      if (e.matches("button, label, th, h3, h4, [role=tab]") && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) cut.add(`${e.innerText.slice(0, 40)} ${e.scrollWidth}>${e.clientWidth}`);
    }
    const pen = document.createElement("canvas").getContext("2d");
    for (const i of document.querySelectorAll("input[placeholder]")) {
      const s = getComputedStyle(i);
      pen.font = s.font;
      // Arama kutusunun sağında silme düğmesine yer kalmalı.
      const room = i.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - (i.type === "search" ? 16 : 0);
      if (i.offsetParent && pen.measureText(i.placeholder).width > room) cut.add(`${i.placeholder} (kutu ${Math.round(room)})`);
    }
    return { turkish: [...turkish], cut: [...cut] };
  });
  check(`${name}: Türkçe kalan yazı yok`, bad.turkish.length === 0, bad.turkish.join(" | "));
  check(`${name}: yazılar sığıyor`, bad.cut.length === 0, bad.cut.join(" | "));
  await page.screenshot({ path: `${shots}/en-${name}.png` });
};
await look("connect");
await login(page, "Connect");
await until(async () => !/^$/.test(await page.locator(".gauge").first().textContent()));
await page.waitForTimeout(3000);
await look("desktop");
await page.getByRole("button", { name: /Administrator|Admin|sudo/i }).first().click();
await page.locator("dialog[open]").waitFor();
await look("sudo");
await page.locator("dialog[open] input").fill("terdesk-deneme");
await page.locator("dialog[open] button").last().click();
await page.locator(".lock.on").waitFor();

for (const title of await page.locator(".task").evaluateAll((all) => all.map((b) => b.title))) {
  await step(title, async () => {
    await page.locator(`.task[title="${title}"]`).click();
    const w = page.locator("section.win").last();
    await w.waitFor();
    await page.waitForTimeout(2500);
    if (title === "Docker") {
      const admin = w.getByRole("button", { name: /administrator|admin/i });
      if (await admin.count()) { await admin.first().click(); await page.waitForTimeout(2500); }
      for (const tab of await w.getByRole("tab").allTextContents()) {
        await w.getByRole("tab", { name: tab }).click();
        await page.waitForTimeout(1200);
        const first = w.locator(".split-list .item").first();
        if (await first.count()) await first.click();
        await look(`docker-${tab.replace(/\W/g, "").toLowerCase()}`);
      }
    } else {
      const first = w.locator(".split-list .item").first();
      if (await first.count()) await first.click();
      await look(title.replace(/\W/g, "").toLowerCase());
    }
    await w.locator("header .x").first().click();
  });
}
ssh("true");
check("hata yok", problems.length === 0, problems.join(" ; "));
await page.evaluate(() => localStorage.setItem("terdesk.lang", "tr"));
finish();
