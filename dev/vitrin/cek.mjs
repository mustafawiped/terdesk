// README görüntülerini örnek sunucudan çeker. Pencereler, komutlar ve arıza gerçektir; yalnızca asistanın cümlelerini
// Claude yerine bu betik yazar, okuduğu ve değiştirdiği her şey sunucuda gerçekten olur.
// Kullanım: node dev/vitrin/cek.mjs <çıktı klasörü> [adım,adım] [en|tr]   (adımlar: bağlan, proje, masaüstü, docker, güvenlik, film)
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { attach, login, step, finish } from "../deneme/ortak.mjs";

const out = resolve(process.argv[2]), lang = process.argv[4] ?? "en", tr = lang === "tr";
mkdirSync(out, { recursive: true });
const L = (en, turkish) => (tr ? turkish : en);
const box = (c) => execFileSync("docker", ["exec", "terdesk-vitrin", "sh", "-c", c], { encoding: "utf8" });
const { page, problems } = await attach(lang);
const wait = (ms) => page.waitForTimeout(ms);
const win = (title) => page.locator("section.win", { has: page.locator("header h2", { hasText: new RegExp(`^${title}$`) }) }).last();
const task = (title) => page.locator(`.task[title="${title}"]`);
const shot = (name) => page.screenshot({ path: join(out, `${name}${tr ? ".tr" : ""}.png`) });
const closeAll = async () => { while (await page.locator("section.win").count()) await page.locator("section.win").last().getByRole("button", { name: L("Close", "Kapat"), exact: true }).click(); };
const until = async (f, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await f()) return true; return false; };
/** Yönetici parolası sorulursa yanıtlar. */
const admin = async (ms = 4000) => {
  const d = page.locator("dialog[open]", { has: page.locator("input[type=password]") });
  if (!(await until(() => d.isVisible(), ms))) return;
  await d.locator("input").fill("terdesk-deneme");
  await d.locator("button").last().click();
};

await step("bağlan", async () => {
  await page.reload();
  await page.getByLabel(L("Server address", "Sunucu adresi")).fill("127.0.0.1");
  await page.getByLabel("Port").fill("2297");
  await page.getByLabel(L("User", "Kullanıcı")).fill("demo");
  await page.getByLabel(L("Display name", "Görünen ad")).fill("web-01");
  await page.locator("input[type=password]").last().fill("terdesk-deneme");
  await page.getByRole("button", { name: L("Connect", "Bağlan"), exact: true }).click();
  await page.getByRole("button", { name: L(/fingerprint and connect/i, /onayla ve bağlan/) }).click();
  await page.locator(".desk-icon").first().waitFor();
});

// Asistanın karşısında duran sağlayıcı: sıradaki yanıtı verir.
const replies = [];
const ai = createServer((q, r) => {
  q.resume().on("end", async () => {
    r.setHeader("content-type", "application/json");
    if (q.url.includes("/models")) return r.end(JSON.stringify({ data: [{ id: "claude-opus-5-6" }] }));
    await new Promise((ok) => setTimeout(ok, 900));
    r.end(JSON.stringify({ id: "m", type: "message", role: "assistant", ...replies.shift(), usage: { input_tokens: 1900, output_tokens: 160 } }));
  });
});
await new Promise((ok) => ai.listen(0, "127.0.0.1", ok));
const say = (text) => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });
const call = (...tools) => ({ content: tools.map(([name, input], i) => ({ type: "tool_use", id: `${name}-${i}`, name, input })), stop_reason: "tool_use" });

await page.evaluate((url) => localStorage.setItem("terdesk.ai", JSON.stringify({ provider: "claude", url, model: "" })), `http://127.0.0.1:${ai.address().port}`);
await login(page, L("Connect", "Bağlan"));
await wait(2500);

await step("proje", async () => {
  await closeAll();
  const dir = join(out, "blog");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "blog", private: true, scripts: { start: "node server.js" } }, null, 2));
  writeFileSync(join(dir, "server.js"), 'require("http").createServer((q, r) => r.end("<h1>Blog</h1>")).listen(process.env.PORT || 3000, () => console.log("Blog is ready"));\n');
  const home = await page.locator(".home").boundingBox();
  await page.evaluate(([p, x, y]) => window.__olay["tauri://drag-drop"]({ payload: { paths: [p], position: { x: x * devicePixelRatio, y: y * devicePixelRatio } } }), [dir, home.x + home.width - 20, home.y + home.height - 60]);
  const w = win(L("Projects", "Projeler"));
  await w.getByRole("button", { name: L("Continue", "Devam"), exact: true }).click({ timeout: 20000 });
  await wait(800);
  await shot("projects");
});

await step("masaüstü", async () => {
  await closeAll();
  await page.locator(".desk-icon", { hasText: "website" }).dblclick();
  await win("website").getByText("deploy.sh").first().click();
  await task("Terminal").click();
  const term = win("demo@web-01.*");
  await term.waitFor();
  const from = await term.locator("header h2").boundingBox();
  await page.mouse.move(from.x + 150, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 440, from.y + 110, { steps: 12 });
  await page.mouse.up();
  await term.locator(".xterm").click();
  await wait(1200);
  await page.keyboard.type("docker ps --format '{{.Names}}: {{.Status}}'; systemctl is-active nginx\n", { delay: 5 });
  await wait(1500);
  await shot("desktop");
});

await step("docker", async () => {
  await closeAll();
  await task("Docker").click();
  await admin();
  const w = win("Docker");
  const ask = w.getByRole("button", { name: L(/administrator/i, /yönetici/i) });
  if (await until(() => ask.first().isVisible(), 4000)) { await ask.first().click(); await admin(); }
  await w.getByText("shop-web").first().click();
  await wait(2500);
  await shot("docker");
});

await step("güvenlik", async () => {
  await closeAll();
  await task(L("Security", "Güvenlik")).click();
  const w = win(L("Security", "Güvenlik"));
  await w.getByRole("button", { name: L("Just look first", "Önce yalnızca bak"), exact: true }).click();
  await admin();
  await w.getByText("shop-db").first().click({ timeout: 90000 });
  await wait(1500);
  await shot("security");
});

/** Sayfayı kare kare kaydeder; kareler ve süreleri ffmpeg'in okuyacağı listeye yazılır. */
const record = async (name, act) => {
  const dir = join(out, tr ? `${name}.tr` : name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const cdp = await page.context().newCDPSession(page), frames = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = `${String(frames.length).padStart(5, "0")}.png`;
    writeFileSync(join(dir, file), Buffer.from(data, "base64"));
    frames.push({ file, at: metadata.timestamp });
    void cdp.send("Page.screencastFrameAck", { sessionId });
  });
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  const start = Date.now() / 1000;
  await act();
  const end = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  writeFileSync(join(dir, "liste.txt"), frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.01, (frames[i + 1]?.at ?? end) - f.at).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1).file}'\n`);
  console.log(`${name}: ${frames.length} kare, ${(end - start).toFixed(1)} sn`);
};

await step("film", async () => {
  // Arızayı yeniden kurar: önceki çekimde asistan düzeltmiş olabilir.
  box(`grep -q '24,' /srv/shop-api/config.json || sed -i 's/"pageSize": 24/"pageSize": 24,/' /srv/shop-api/config.json; systemctl restart shop-api; true`);
  await closeAll();
  const routing = win(L("Routing", "Yönlendirme")), w = win(L("Assistant", "Asistan"));
  await task(L("Assistant", "Asistan")).click();
  if (await until(() => w.locator("input[type=password]").isVisible(), 3000)) {
    await w.locator("input[type=password]").fill("ornek");
    await w.locator(".ai-connect label.check").click();
    await w.locator(".ai-connect").getByRole("button").last().click();
  }
  await w.getByLabel(L("Message", "Mesaj")).waitFor();
  await w.getByRole("button", { name: L("Minimize", "Küçült") }).click();
  await task(L("Routing", "Yönlendirme")).click();
  await admin();
  await routing.locator(".route-stage").waitFor({ timeout: 30000 });
  await page.evaluate(() => {
    const c = document.createElement("div");
    c.id = "imlec";
    c.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2v20l5.2-4.6L10.6 26l4-1.7-3.4-8.2H19z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    c.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transition:transform .55s cubic-bezier(.3,.1,.2,1);transform:translate(700px,560px)";
    document.body.append(c);
  });
  const go = async (target) => {
    const b = await target.boundingBox();
    await page.evaluate(([x, y]) => { document.getElementById("imlec").style.transform = `translate(${x}px,${y}px)`; }, [b.x + Math.min(b.width / 2, 160), b.y + b.height / 2]);
    await wait(650);
  };
  const press = async (target) => { await go(target); await target.click(); };
  await wait(1500);

  await record("film", async () => {
    await wait(1400);
    const address = routing.locator(".route-ask input");
    await press(address);
    await page.keyboard.type("shop.example.com/api", { delay: 45 });
    await wait(2600);
    await shot("routing-path");
    await press(task(L("Assistant", "Asistan")));
    await wait(500);
    replies.push(
      call(["list_routes", {}], ["read_log", { kind: "service", name: "shop-api" }], ["read_file", { path: "/srv/shop-api/config.json" }]),
      call(["propose_plan", {
        summary: L("The shop's API stops at startup: its config.json has a comma after the last line. I will remove it and start the service again.", "Dükkânın API'si açılırken duruyor: config.json'da son satırın ardında fazladan bir virgül var. Onu silip servisi yeniden başlatacağım."),
        steps: [{ type: "edit_file", path: "/srv/shop-api/config.json", old_text: '"pageSize": 24,', new_text: '"pageSize": 24' }, { type: "service", action: "restart", name: "shop-api" }],
      }]),
      call(["test_site", { port: 4000 }]),
      say(L("Fixed. The API answers on port 4000 again.", "Düzeldi. API 4000 numaralı portta yeniden yanıt veriyor.")),
    );
    await press(w.getByLabel(L("Message", "Mesaj")));
    await page.keyboard.type(L("Why does this address not work?", "Bu adres neden çalışmıyor?"), { delay: 35 });
    await page.keyboard.press("Enter");
    const yes = w.locator(".plan").last().getByRole("button").first();
    await w.locator(".plan.waiting").waitFor({ timeout: 40000 });
    await wait(3200);
    await shot("assistant");
    await press(yes);
    await w.getByText(L("Fixed.", "Düzeldi.")).waitFor({ timeout: 40000 });
    await wait(1800);
    await press(w.getByRole("button", { name: L("Minimize", "Küçült") }));
    await press(routing.getByRole("button", { name: L("Refresh", "Yenile") }));
    await until(async () => !(await routing.locator(".route-node.down").count()), 20000);
    await wait(3200);
  });
  await page.evaluate(() => document.getElementById("imlec").remove());
  await shot("routing-fixed");
});

if (problems.length) console.log(problems.join("\n"));
finish();
