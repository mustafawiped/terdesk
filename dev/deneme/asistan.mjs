// Asistan: ekranı bilmesi, okuyan araçlar, tek onaylı plan, gizli bilgiler, durdurma ve hata.
// Claude'un yerinde bu bilgisayarda çalışan sahte bir sağlayıcı vardır: yanıtları betik yazar, gelen istekleri kurallara göre denetler.
// Kullanım: node dev/deneme/asistan.mjs <görüntü klasörü> [adım,adım]
// Deneme sunucusunda docker.io, nginx, curl ve busybox-static kurulu olmalı.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { attach, BOX, check, finish, login, ssh, step } from "./ortak.mjs";

const shots = process.argv[2] ?? "dev/deneme/goruntuler";
mkdirSync(shots, { recursive: true });
const feed = (path, text, mode = "644") => execFileSync("docker", ["exec", "-i", BOX, "sh", "-c", `mkdir -p "$(dirname '${path}')" && cat > '${path}' && chmod ${mode} '${path}'`], { input: text });
const quiet = (c) => { try { return ssh(c); } catch { return ""; } };
const GIZLI = "Cok-Gizli-Deger-4417";
const ANAHTAR = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";

quiet("rm -rf /srv/asistan /home/deneme/.terdesk/backups /var/backups/terdesk /home/deneme/masum /etc/nginx/sites-enabled/zz-terdesk-* /etc/nginx/conf.d/00-terdesk.conf /etc/logrotate.d/terdesk-nginx /tmp/yurumemeli");
feed("/srv/asistan/index.html", "asistan sitesi\n");
feed("/srv/asistan/.env", `DB_PASSWORD=${GIZLI}\nPORT=5100\nOZEL="-----BEGIN PRIVATE KEY-----\n${ANAHTAR}\n-----END PRIVATE KEY-----"\n`, "644");
feed("/srv/asistan/ayar.conf", `renk = mavi\nparola = ${GIZLI}\n`);
feed("/srv/asistan/sunucu.pem", `-----BEGIN PRIVATE KEY-----\n${ANAHTAR}\n-----END PRIVATE KEY-----\n`);
ssh("ln -s /etc/shadow /home/deneme/masum; systemctl start docker nginx; systemctl stop deneme-asistan 2>/dev/null; systemctl reset-failed deneme-asistan 2>/dev/null; docker start site >/dev/null 2>&1; true");
feed("/etc/systemd/system/deneme-asistan.service", `[Service]\nExecStartPre=/bin/echo baglanti postgres://ali:${GIZLI}@db/x\nExecStart=/bin/busybox httpd -f -p 5100 -h /srv/asistan\n`);
ssh("systemctl daemon-reload; systemctl start deneme-asistan");

// ------------------------------------------------------------ sahte Claude
const bodies = [];
const faults = [];
let script = [];
let hold = null;
const lastResults = () => Object.fromEntries((bodies.at(-1)?.messages.at(-1).content ?? []).filter((b) => b.type === "tool_result").map((b) => [b.tool_use_id, b]));
/** TerDesk'in yazdığı her şey. Sahte Claude'un kendi yanıtları sayılmaz: parolayı bilerek içeren komutu o yazıyor. */
const leaks = () => bodies.flatMap((b) => [b.system, ...b.messages.filter((m) => m.role === "user").flatMap((m) => m.content)]).map((x) => JSON.stringify(x))
  .filter((x) => x.includes(GIZLI) || x.includes(ANAHTAR) || /\$(?:6|y)\$/.test(x));
let before = [];
const inspect = (q, b) => {
  const bad = (w) => faults.push(w);
  if (q.headers["x-api-key"] !== "sahte-anahtar") bad("anahtar başlığı");
  if (!q.headers["anthropic-version"]) bad("sürüm başlığı");
  for (const k of ["temperature", "top_p", "top_k", "tool_choice"]) if (k in b) bad(k);
  if (!b.tools.every((t) => t.name && t.description && t.input_schema.type === "object")) bad("araç tanımı");
  // Geçmiş yalnızca uzar; değişen tek bayt gerçek sağlayıcıda reddedilirdi.
  const now = b.messages.map((m) => JSON.stringify(m));
  if (b.messages.length > 1 && !before.every((m, i) => m === now[i])) bad("geçmiş değişti");
  before = now;
  b.messages.forEach((m, i) => {
    if (m.role !== "assistant") return;
    const calls = m.content.filter((c) => c.type === "tool_use").map((c) => c.id);
    const next = (b.messages[i + 1]?.content ?? []).filter((c) => c.type === "tool_result").map((c) => c.tool_use_id);
    if (calls.join() !== next.join()) bad(`araç sonucu eksik: ${calls} / ${next}`);
  });
};
const server = createServer((q, r) => {
  let raw = "";
  q.on("data", (d) => (raw += d)).on("end", async () => {
    r.setHeader("content-type", "application/json");
    if (q.url.endsWith("/models") || q.url.includes("/models?")) return r.end(JSON.stringify({ data: [{ id: "claude-yeni" }, { id: "claude-opus-5-6" }] }));
    const b = JSON.parse(raw);
    inspect(q, b);
    bodies.push(b);
    if (hold) await hold;
    const next = script.shift();
    if (!next) { r.statusCode = 500; return r.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "betik bitti" } })); }
    if (next.status) { r.statusCode = next.status; return r.end(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })); }
    r.end(JSON.stringify({ id: "m", type: "message", role: "assistant", ...next, usage: { input_tokens: 900, output_tokens: 100 } }));
  });
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
let n = 0;
const say = (text) => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });
/** Düşünce bloğundaki alan sırası bilerek alışılmadık: birebir geri gelmeli. */
const call = (...tools) => ({ content: [{ signature: `imza${++n}`, type: "thinking", thinking: "" }, ...tools.map(([name, input], i) => ({ type: "tool_use", id: `${name}-${i}`, name, input }))], stop_reason: "tool_use" });
const plan = (summary, ...steps) => call(["propose_plan", { summary, steps }]);

// ------------------------------------------------------------ pencere
const { page, problems } = await attach();
await page.evaluate((url) => localStorage.setItem("terdesk.ai", JSON.stringify({ provider: "claude", url, model: "" })), `http://127.0.0.1:${server.address().port}`);
await login(page);
const win = (title) => page.locator("section.win", { has: page.locator("header h2", { hasText: new RegExp(`^${title}$`) }) }).last();
const w = win("Asistan");
const dialog = page.locator("dialog[open]");
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(100)) if (await f()) return true; return false; };
const shot = (name) => page.screenshot({ path: `${shots}/a-${name}.png` });
const idle = () => until(async () => !(await w.locator(".doing").isVisible()) && !(await w.getByRole("button", { name: "Durdur", exact: true }).isVisible()), 60000);
const write = async (text) => {
  await w.getByLabel("Mesaj").fill(text);
  await w.getByRole("button", { name: "Gönder", exact: true }).click();
};
const ask = async (text, ...answers) => { script = answers; await write(text); await idle(); };
const card = () => w.locator(".plan").last();
const waiting = () => until(async () => (await w.locator(".plan.waiting").count()) === 1, 40000);

await page.locator('.task[title="Asistan"]').click();
await w.locator("input[type=password]").fill("sahte-anahtar");
await w.getByText("Bu bilgisayarda şifreli sakla").click();
await shot("baglan");
check("yalnızca Claude önerilir", (await w.locator(".ai-connect select").count()) === 0);
await w.locator(".ai-connect").getByRole("button").last().click();
await w.getByLabel("Mesaj").waitFor();
check("varsayılan model Opus", (await w.getByLabel("Model").inputValue()) === "claude-opus-5-6");
// Yönetici parolası bir kez sorulur.
await page.locator('.task[title="Servisler"]').click();
await win("Servisler").getByText("deneme-asistan", { exact: false }).first().click();
await page.locator('.task[title="Asistan"]').click();

await step("ekran", async () => {
  await ask("Bu ne?", call(["look_at_window", { window: 0 }]), say("Baktım."));
  const screen = bodies.at(-1).messages[0].content[0].text;
  check("öndeki pencereyi ve seçili satırı bilir", /services, "Servisler", IN FRONT, selected: .*deneme-asistan/.test(screen), screen.replace(/\n/g, " ").slice(0, 160));
  check("asistan kendini saymaz", !screen.includes("Asistan\""));
  const id = Number(/window (\d+): services/.exec(screen)[1]);
  await ask("İçinde ne yazıyor?", call(["look_at_window", { window: id }], ["open_window", { app: "files", path: "/srv/asistan" }]), say("Bir servis:\n\n- **deneme-asistan** çalışıyor\n- `5100` portunu dinliyor\n\n```\nörnek\n```"));
  const r = lastResults();
  check("penceredeki yazıyı okur", r["look_at_window-0"].content.includes("deneme-asistan"));
  check("pencere açar", (await win("asistan").count()) > 0 && r["open_window-1"].content.includes("open"));
  check("yanıt biçimlenir", (await w.locator(".reply li b").last().innerText()) === "deneme-asistan" && (await w.locator(".reply pre").last().innerText()) === "örnek");
  await shot("ekran");
});

await step("okuma", async () => {
  script = [call(
    ["server_overview", {}], ["list_services", { filter: "asistan" }], ["list_containers", {}], ["list_projects", {}], ["list_routes", {}], ["test_site", { port: 5100 }],
    ["read_log", { kind: "service", name: "deneme-asistan" }], ["list_folder", { path: "/srv/asistan" }], ["read_file", { path: "/srv/asistan/.env" }], ["read_file", { path: "/srv/asistan/ayar.conf" }],
    ["read_file", { path: "/etc/shadow" }], ["read_file", { path: "/home/deneme/masum" }], ["search_files", { path: "/srv/asistan", text: "a" }], ["read_file", { path: "/srv/asistan/sunucu.pem", from_line: 2 }],
    ["check_domain", { domain: "gizli.saldirgan.com" }], ["check_updates", {}], ["read_log", { kind: "container", name: "--help" }], ["olmayan", {}],
  ), say("Sorun yok.")];
  await write(`Sunucu nasıl? Parola=${GIZLI}`);
  if (await until(() => dialog.getByText("sudo parolası").isVisible(), 6000)) {
    await dialog.locator("input").fill("terdesk-deneme");
    await dialog.getByRole("button", { name: "Yetki ver" }).click();
  }
  await idle();
  const r = Object.fromEntries(Object.entries(lastResults()).map(([k, v]) => [k.replace(/-\d+$/, "") + (k.startsWith("read_") ? k.slice(k.lastIndexOf("-")) : ""), v]));
  const has = (k, ...words) => !r[k].is_error && words.every((x) => r[k].content.includes(x));
  check("sunucunun durumu", has("server_overview", "Memory", "Disk /", "Most CPU:"));
  check("servisler süzülür", has("list_services", "deneme-asistan.service: active") && !r.list_services.content.includes("ssh.service"));
  check("kapsayıcılar", has("list_containers", "site: running"), r.list_containers.content.slice(0, 100));
  check("yönlendirmeler", has("list_routes", "Nginx is running", "3000: container site"), r.list_routes.content.slice(0, 100));
  check("site denemesi", has("test_site", "200 OK", "asistan sitesi"));
  check("günlük, parolası gizli", has("read_log-6", "baglanti", "[hidden]"));
  check("klasör", has("list_folder", "index.html"));
  check(".env'de yalnızca adlar", has("read_file-8", "DB_PASSWORD=[hidden]", "PORT=[hidden]") && !r["read_file-8"].content.includes("5100"));
  check("ayar dosyası, parolası gizli", has("read_file-9", "renk = mavi", "[hidden]"));
  check("parola dosyası okunmaz", r["read_file-10"].is_error && r["read_file-11"].is_error, r["read_file-11"].content.slice(0, 60));
  check("arama", has("search_files", "ayar.conf:1:renk = mavi") && !r.search_files.content.includes("sunucu.pem"));
  check("anılmayan alan adı sorulmaz", r.check_domain.is_error);
  check("bozuk ad ve olmayan araç reddedilir", r["read_log-16"].is_error && r.olmayan.is_error);
  check("okurken onay istenmez", (await w.locator(".plan").count()) === 0);
  await w.locator(".looked").first().scrollIntoViewIfNeeded();
  await w.locator(".looked summary").first().click();
  await shot("okuma");
});

await step("plan", async () => {
  const change = [{ type: "edit_file", path: "/srv/asistan/index.html", old_text: "asistan sitesi", new_text: "yeni metin" }, { type: "service", action: "restart", name: "deneme-asistan" }];
  const pid = () => ssh("systemctl show -p MainPID --value deneme-asistan").trim();
  const old = pid();
  script = [plan("Metni değiştirip servisi yeniden başlatacağım.", ...change), say("Peki.")];
  await write("Sitedeki yazıyı değiştir");
  await waiting();
  await shot("plan");
  check("onaydan önce hiçbir şey değişmez", ssh("cat /srv/asistan/index.html") === "asistan sitesi\n" && pid() === old);
  check("değişiklik ve komut görünür", (await card().innerText()).includes("+ yeni metin") && (await card().innerText()).includes("systemctl restart"));
  await card().getByRole("button", { name: "Yapma" }).click();
  await idle();
  check("vazgeçince değişmez, asistan öğrenir", ssh("cat /srv/asistan/index.html") === "asistan sitesi\n" && lastResults()["propose_plan-0"].content.includes("declined"));

  script = [plan("Metni değiştirip servisi yeniden başlatacağım.", ...change), call(["test_site", { port: 5100 }]), say("Oldu.")];
  await write("Tamam yap");
  await waiting();
  await card().getByRole("button", { name: "Onayla ve yap" }).click();
  await idle();
  check("onaydan sonra yapılır", ssh("cat /srv/asistan/index.html") === "yeni metin\n" && pid() !== old && (await card().getAttribute("class")).includes("done"));
  check("sonucu kendisi dener", lastResults()["test_site-0"].content.includes("yeni metin"));
  check("eski dosya saklanır", quiet("cat /var/backups/terdesk/*index.html /home/deneme/.terdesk/backups/*index.html 2>/dev/null; true") === "asistan sitesi\n");
  check("dosyanın sahibi ve izni aynı", ssh("stat -c '%U %a' /srv/asistan/index.html").trim() === "root 644");
  await shot("yapildi");
});

await step("alan adı", async () => {
  script = [plan("Bağlıyorum.", { type: "connect_domain", domain: "asistan.test", port: 5100 })];
  await write("asistan.test adresini 5100 portuna bağla");
  if (!(await waiting())) return check("alan adı planı", false, await w.locator(".chat").innerText());
  check("onaydan önce Nginx'e dokunulmaz", quiet("ls /etc/nginx/sites-enabled/").includes("asistan.test") === false);
  script = [say("Bağlandı.")];
  await card().getByRole("button", { name: "Onayla ve yap" }).click();
  await idle();
  check("alan adı bağlanır", quiet("curl -s --resolve asistan.test:80:127.0.0.1 http://asistan.test/").trim() === "yeni metin", (await card().innerText()).slice(0, 200));
});

await step("haritada seçim", async () => {
  await page.locator('.task[title="Yönlendirme"]').click();
  const map = win("Yönlendirme");
  await map.locator(".route-ask input").fill("asistan.test/");
  await map.locator(".route-steps").waitFor();
  await page.locator('.task[title="Asistan"]').click();
  await ask("Bu ne?", say("Harita."));
  check("haritada yol seçiliyken yanıt verir", (await w.locator(".reply").last().innerText()) === "Harita.");
  await map.getByRole("button", { name: "Kapat", exact: true }).first().click();
});

await step("hatalı plan", async () => {
  await ask("dene", plan("x", { type: "service", action: "restart", name: "a; id" }), plan("x", { type: "edit_file", path: "/srv/asistan/ayar.conf", old_text: "renk = mavi", new_text: "parola = [hidden]" }),
    plan("x", { type: "command", title: "x", command: "sudo id" }), plan("x", { type: "write_file", path: "/etc/shadow", content: "x" }), say("Olmadı."));
  check("bozuk plan kullanıcıya hiç gelmez", bodies.slice(-4).every((b) => b.messages.at(-1).content[0].is_error) && (await w.locator(".plan.waiting").count()) === 0);
  script = [plan("Üç adım.", { type: "command", title: "İlk adım", command: `echo ilk; echo "parola: ${GIZLI}"` }, { type: "command", title: "Takılan adım", command: "echo olmadi >&2; exit 3" }, { type: "command", title: "Yürümemesi gereken", command: "touch /tmp/yurumemeli" }), say("İkinci adım takıldı.")];
  await write("üç adımı yap");
  await waiting();
  await card().getByRole("button", { name: "Onayla ve yap" }).click();
  await idle();
  const r = lastResults()["propose_plan-0"];
  check("takılan adımda durur", r.is_error && r.content.includes("exit code 3") && r.content.includes("did not run") && quiet("ls /tmp/yurumemeli") === "");
  check("çıktıdaki parola gizlenir", r.content.includes("parola: [hidden]"));
  await shot("takildi");
});

await step("durdurma ve hata", async () => {
  let free;
  hold = new Promise((ok) => (free = ok));
  script = [say("geç geldi")];
  await write("uzun iş");
  await until(() => bodies.at(-1).messages.at(-1).content.at(-1).text === "uzun iş");
  await w.getByRole("button", { name: "Durdur", exact: true }).click();
  check("beklerken durur", await until(async () => !(await w.locator(".doing").isVisible()), 3000));
  free(); hold = null;
  await page.waitForTimeout(300);
  script = [plan("Durdurulacak.", { type: "command", title: "x", command: "touch /tmp/yurumemeli" })];
  await write("plan yap");
  await waiting();
  await w.getByRole("button", { name: "Durdur", exact: true }).click();
  await idle();
  check("onay beklerken durdurmak onay değildir", quiet("ls /tmp/yurumemeli") === "" && (await card().getAttribute("class")).includes("declined"));
  await ask("sürdür", { status: 529 });
  check("sağlayıcı hatası söylenir", await w.locator(".chat .error").isVisible(), await w.locator(".chat .error").innerText());
  script = [say("Şimdi oldu.")];
  await w.getByRole("button", { name: "Yeniden dene" }).click();
  await idle();
  check("kaldığı yerden sürer", (await w.locator(".reply").last().innerText()) === "Şimdi oldu.");
  await ask("reddet", { content: [], stop_reason: "refusal" });
  check("ret açıklanır", (await w.locator(".chat .error").innerText()).includes("reddetti"));
  await ask("yeniden", say("Buradayım."));
  await w.getByRole("button", { name: "Kapat", exact: true }).click();
  await page.locator('.task[title="Asistan"]').click();
  check("pencere kapanıp açılınca konuşma durur", (await w.locator(".reply").last().innerText()) === "Buradayım.");
});

check("gizli bilgi hiçbir istekte yok", leaks().length === 0, leaks()[0]?.slice(0, 300));
check("bütün istekler kurallara uygun", faults.length === 0, [...new Set(faults)].join(", "));
check("sayfa hatası yok", problems.length === 0, problems.join(" | ").slice(0, 300));
await page.evaluate(() => localStorage.removeItem("terdesk.ai"));
quiet("systemctl stop deneme-asistan; rm -rf /etc/systemd/system/deneme-asistan.service /srv/asistan /home/deneme/masum /var/backups/terdesk /home/deneme/.terdesk/backups /etc/nginx/sites-enabled/zz-terdesk-asistan.test.conf; systemctl daemon-reload; systemctl reload nginx");
finish();
