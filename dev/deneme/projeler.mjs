// Projeler: klasörü bırakmak, onay, çalıştırma, durdurma, güncelleme, hata ve yapay zekâ önerisi, kaldırma.
// Yapay zekâ bu bilgisayarda çalışan sahte bir sağlayıcıdır; ona giden metin ayrıca denetlenir.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { attach, BOX, check, finish, login, ssh, step } from "./ortak.mjs";
const shots = process.argv[2];
const { page, problems } = await attach();

const root = mkdtempSync(join(tmpdir(), "terdesk-proje-"));
const put = (name, files) => {
  for (const [path, text] of Object.entries(files)) {
    const to = join(root, name, path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
  return join(root, name);
};
const site = (text) => `const http = require("http");
const ms = require("ms");
const fs = require("fs");
fs.appendFileSync("veri.db", "acildi\\n");
console.log("basladi " + ms("1s"));
http.createServer((q, r) => r.end(${JSON.stringify(text)})).listen(process.env.PORT, "0.0.0.0");
`;
const GIZLI = "Cok-Gizli-Deger-4417";
const ALT = "Alt-Klasor-Degeri-5528";
const node = put("Deneme Sitesi", {
  "package.json": JSON.stringify({ name: "deneme", version: "1.0.0", scripts: { start: "node server.js" }, dependencies: { ms: "2.1.3" } }),
  "server.js": site("bir"), "eski.txt": "silinecek", "araclar.js": "tek dosya", "parca/a.js": "a", "parca/b.js": "b", "veri.db": "ilk\n", "ğüş ı'.txt": "x", ".env": `API_KEY=${GIZLI}\n`,
  "node_modules/ms/index.js": "gitmemeli",
});
const bozuk = put("bozuk", {
  "main.py": `import os, sys\nprint("anahtar ${GIZLI} ${ALT}", flush=True)\nif os.environ.get("MOD") != "tamam":\n    sys.exit("MOD tanimli degil")\nfrom http.server import HTTPServer, SimpleHTTPRequestHandler\nHTTPServer(("0.0.0.0", int(os.environ["PORT"])), SimpleHTTPRequestHandler).serve_forever()\n`,
  "README.md": `Python sitesi. Parola: ${GIZLI}\n`, ".env": `DB_PASSWORD=${GIZLI}\n`, "ayar/prod.env": `BAGLANTI=${ALT}\n`,
});

// Yarım kalmış bir önceki denemeden kalanlar. İndirilen Node durur.
ssh("docker rm -f terdesk-kutu 2>/dev/null; for n in deneme-sitesi bozuk kurulum kutu; do systemctl disable --now terdesk-$n 2>/dev/null; rm -rf /etc/systemd/system/terdesk-$n.service /home/deneme/.terdesk/projects/$n; done; systemctl daemon-reload; rm -rf '/home/deneme/Deneme Sitesi' /home/deneme/bozuk /home/deneme/kurulum /home/deneme/kutu");

const kurulum = put("kurulum", { "package.json": JSON.stringify({ name: "k", version: "1.0.0", scripts: { build: "echo uzun is; sleep 456", start: "node x.js" } }), "x.js": "" });
const kutu = put("kutu", { Dockerfile: "FROM busybox\nCOPY index.html /www/\nEXPOSE 8080\nCMD httpd -f -p 8080 -h /www\n", "index.html": "kutudan" });

// ------------------------------------------------------------ sahte sağlayıcı
const asked = [];
let answer = {};
const ai = createServer((q, r) => {
  let body = "";
  q.on("data", (d) => (body += d)).on("end", () => {
    r.setHeader("content-type", "application/json");
    if (q.url.endsWith("/models")) return r.end(JSON.stringify({ data: [{ id: "sahte-model" }] }));
    asked.push(body);
    r.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] }));
  });
});
await new Promise((ok) => ai.listen(0, "127.0.0.1", ok));

await login(page);
const w = page.locator("section.win", { has: page.locator("header h2", { hasText: "Projeler" }) }).last();
const dialog = page.locator("dialog[open]");
const button = (name, exact = true) => w.getByRole("button", { name, exact });
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await f()) return true; return false; };
const quiet = (c) => { try { return ssh(c); } catch { return ""; } };
/** sudo sorarsa yanıtlar; sormazsa beklemez. */
const sudo = async () => {
  if (await until(() => dialog.getByText("sudo parolası").isVisible(), 1500)) {
    await dialog.locator("input").fill("terdesk-deneme");
    await dialog.getByRole("button", { name: "Yetki ver" }).click();
  }
};
const drop = async (path) => {
  const box = await page.locator(".home").boundingBox();
  await page.evaluate(([p, x, y]) => window.__olay["tauri://drag-drop"]({ payload: { paths: [p], position: { x: x * devicePixelRatio, y: y * devicePixelRatio } } }),
    [path, box.x + box.width - 20, box.y + box.height - 60]);
};
const state = () => w.locator(".tags span").first().textContent({ timeout: 1000 }).then((s) => s.trim(), () => "");
/** Kurulum bitene kadar bekler; araya giren sudo sorusunu yanıtlar. Kurulum hata verdiyse süreyi doldurmaz. */
const settle = async (want, ms = 240000) => {
  await until(async () => {
    if (await dialog.getByText("sudo parolası").isVisible()) await sudo();
    const failed = await w.locator("header .error").isVisible();
    return (failed || (await state()) === want) && (await button("Güncelle").isVisible());
  }, ms);
  return (await state()) === want;
};
/** Kapı bu bilgisayara açılmışsa buradan, açılmamışsa sunucunun içinden ama dış adresiyle sorulur: yalnız kendine açılan proje yanıt vermez. */
const get = async (port) => {
  if (!published.includes(`:${port}->`)) return quiet(`curl -s -m 2 "http://$(hostname -I | cut -d' ' -f1):${port}/"`);
  try { return await (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) })).text(); } catch { return ""; }
};
const published = execFileSync("docker", ["ps", "--filter", `name=^${BOX}$`, "--format", "{{.Ports}}"], { encoding: "utf8" });
// Projeler 3000'den başlayarak kapı alır; orada başka denemenin kapsayıcısı varsa betik boyunca durur.
const inTheWay = quiet("docker ps --filter publish=3000 --format '{{.Names}}'").split("\n").filter(Boolean);
if (inTheWay.length) ssh(`docker stop ${inTheWay.join(" ")}`);
const log = () => w.locator(".log-view pre").textContent();
const pid = (name) => quiet(`systemctl show -p MainPID --value terdesk-${name}`).trim();

await step("yükleme ve çalıştırma", async () => {
  await page.locator('.task[title="Projeler"]').click();
  await drop(node);
  await w.getByText("Deneme Sitesi: Node.js projesi").waitFor();
  const seen = await w.locator(".wizard-body").textContent();
  check("node_modules gönderilmeyecek, .env söyleniyor", seen.includes("node_modules") && seen.includes(".env"));
  await page.screenshot({ path: `${shots}/p1-tanima.png` });
  await button("Devam").click();
  await w.getByText("çalışacakları onayla").waitFor();
  check("onaydan önce sunucuya bir şey gitmedi", ssh("ls -A /home/deneme; ls -A /home/deneme/.terdesk 2>/dev/null || true").includes("Deneme Sitesi") === false);
  await page.screenshot({ path: `${shots}/p2-onay.png` });
  await button("Onayla ve çalıştır").click();
  check("proje kurulup çalıştı", await settle("Çalışıyor"), await state());
  check("dışarıdan açılıyor", await until(async () => (await get(3000)) === "bir"));
  const files = ssh("cd '/home/deneme/Deneme Sitesi' && ls -A && stat -c '%a' .env && cat node_modules/ms/index.js | head -c 60");
  check(".env yalnızca sahibine açık, node_modules sunucuda kuruldu", files.includes("\n600\n") && !files.includes("gitmemeli"));
  check("tuhaf dosya adı birebir", files.includes("ğüş ı'.txt"));
  check("servis kullanıcının yetkisiyle çalışıyor", ssh(`ps -o user= -p ${pid("deneme-sitesi")}`).trim() === "deneme");
  check("kayıt görünüyor", await until(async () => (await log()).includes("basladi")));
  await page.screenshot({ path: `${shots}/p3-calisiyor.png` });
});

const pick = async (name) => {
  if (!(await w.isVisible())) await page.locator('.task[title="Projeler"]').click();
  await w.locator(".item", { hasText: name }).click();
};

await step("durdurma ve yeniden başlatma", async () => {
  await pick("deneme-sitesi");
  const first = pid("deneme-sitesi");
  await button("Yeniden başlat").click();
  await sudo();
  check("yeniden başlatınca süreç değişti", await until(() => ![first, "0", ""].includes(pid("deneme-sitesi"))));
  check("yeniden başlayınca açılıyor", await until(async () => (await get(3000)) === "bir"));
  await until(async () => (await state()) === "Çalışıyor");
  await button("Durdur").click();
  await dialog.getByRole("button", { name: "Durdur" }).click();
  await sudo();
  check("durdu", await until(async () => (await state()) === "Kapalı"), await state());
  check("durunca kapı kapandı, açılışta da başlamaz", (await get(3000)) === "" && quiet("systemctl is-enabled terdesk-deneme-sitesi || true").trim() === "disabled");
  await button("Başlat").click();
  await sudo();
  check("yeniden başlatıldı ve açılışa eklendi", await until(async () => (await get(3000)) === "bir") && ssh("systemctl is-enabled terdesk-deneme-sitesi").trim() === "enabled");
});

await step("güncelleme", async () => {
  await pick("deneme-sitesi");
  await until(async () => (await state()) === "Çalışıyor");
  writeFileSync(join(node, "server.js"), site("iki"));
  writeFileSync(join(node, "yeni-dosya.txt"), "yeni");
  writeFileSync(join(node, "veri.db"), "yerelde de degisti\n");
  rmSync(join(node, "eski.txt"));
  // Dosyayken klasör, klasörken dosya olan yollar.
  rmSync(join(node, "araclar.js"));
  rmSync(join(node, "parca"), { recursive: true });
  put("Deneme Sitesi", { "araclar.js/index.js": "artik klasor", parca: "artik dosya" });
  await button("Güncelle").click();
  await w.getByText("Projeyi güncelle").waitFor();
  const seen = await w.locator(".wizard-body").textContent();
  check("yalnızca değişenler listeleniyor", seen.includes("4 yeni ya da değişmiş") && seen.includes("Burada sildiğin 4 dosya") && seen.includes("eski.txt"));
  check("sunucuda değişen veri dosyası soruluyor", seen.includes("Bunlar sunucuda da değişmiş") && seen.includes("veri.db"));
  await page.screenshot({ path: `${shots}/p4-guncelleme.png` });
  await button("Onayla ve güncelle").click();
  check("güncellenen proje çalışıyor", await until(async () => { if (await dialog.getByText("sudo parolası").isVisible()) await sudo(); return (await get(3000)) === "iki"; }, 90000));
  const files = ssh("cd '/home/deneme/Deneme Sitesi' && ls && cat veri.db");
  check("silinen gitti, yeni geldi, veri dosyasına dokunulmadı", !files.includes("eski.txt") && files.includes("yeni-dosya.txt") && files.includes("acildi") && !files.includes("yerelde"));
  check("dosya ile klasör yer değiştirebiliyor", quiet("cd '/home/deneme/Deneme Sitesi' && cat araclar.js/index.js parca").includes("artik klasorartik dosya"));
  await settle("Çalışıyor", 60000);
});

await step("kurulum hatası ve durdurma", async () => {
  if (!(await w.isVisible())) await page.locator('.task[title="Projeler"]').click();
  await drop(kurulum);
  await w.getByText("kurulum: Node.js projesi").waitFor();
  await button("Devam").click();
  await button("Onayla ve çalıştır").click();
  await button("Kurulumu durdur").waitFor();
  check("kurulum sürerken kaydı akıyor", await until(async () => (await log()).includes("uzun is")));
  await button("Kurulumu durdur").click();
  check("durdurulan kurulum söyleniyor", await until(async () => (await w.textContent()).includes("adımında durduruldu")));
  check("durdurulan iş sunucuda da bitti, servis kurulmadı", await until(() => !quiet("ps -eo args").includes("sleep 456")) && !quiet("ls /etc/systemd/system").includes("terdesk-kurulum"));
  await button("Komutları değiştir").click();
  await w.getByLabel("Kurulum komutları, her satıra bir tane").fill("echo ilk adim\nfalse\necho gelmemeli");
  await button("Devam").click();
  await button("Onayla ve çalıştır").click();
  check("hata veren kurulum adımı söyleniyor", await until(async () => (await w.textContent()).includes("koduyla bitti")));
  const text = await until(async () => (await log()).includes("ilk adim")) && (await log());
  check("sonraki komutlar çalışmadı", text && !text.includes("gelmemeli"));
  await page.screenshot({ path: `${shots}/p7-kurulum-hatasi.png` });
});

await step("hata ve yapay zekâ", async () => {
  await page.locator(".home").waitFor();
  if (!(await w.isVisible())) await page.locator('.task[title="Projeler"]').click();
  await drop(bozuk);
  await w.getByText("bozuk: tanınmadı").waitFor();
  await w.locator(".ai select").first().selectOption({ label: "Başka bir sağlayıcı" });
  await w.locator(".ai input").first().fill(`http://127.0.0.1:${ai.address().port}`);
  await button("Bağlan").click();
  answer = { label: "Python", summary: "Python sitesi", can_run: true, cwd: "", packages: ["python3"], node: 0, setup: [], start: "python3 main.py", port: 3001, env: [], questions: [] };
  await button("Komutları öner").click();
  await w.locator(".advice", { hasText: "Python sitesi" }).waitFor();
  check("öneri forma geldi, sunucuya bir şey gitmedi", (await w.getByLabel("Başlatma komutu").inputValue()) === "python3 main.py" && !ssh("ls /home/deneme").split("\n").includes("bozuk"));
  await page.screenshot({ path: `${shots}/p5-oneri.png` });
  await button("Devam").click();
  await button("Onayla ve çalıştır").click();
  check("çöken proje çalışmıyor diye görünüyor", await settle("Hata verdi", 180000), await state());
  check("kayıtta neden yazıyor", await until(async () => (await log()).includes("MOD tanimli degil")));
  answer = { ...answer, cause: "MOD değişkeni eksik", start: "MOD=tamam python3 main.py" };
  await button("Nedenini bul ve düzeltme öner").click();
  await w.locator(".advice", { hasText: "MOD değişkeni eksik" }).waitFor();
  check("düzeltme onaysız çalışmadı", (await get(3001)) === "" && !ssh("cat /home/deneme/.terdesk/projects/bozuk/start.sh").includes("MOD=tamam"));
  await page.screenshot({ path: `${shots}/p6-duzeltme.png` });
  await button("Devam").click();
  await button("Onayla ve çalıştır").click();
  check("düzeltmeden sonra çalışıyor", await until(async () => { if (await dialog.getByText("sudo parolası").isVisible()) await sudo(); return (await get(3001)) !== ""; }, 60000));
  check("yapay zekâya günlük gitti", asked.length === 2 && asked[1].includes("MOD tanimli degil"), asked.length);
  check("yapay zekâya gizli değer, ev klasörü ve adres gitmedi", asked.every((a) => !a.includes(GIZLI) && !a.includes(ALT) && !a.includes("/home/deneme") && !a.includes("127.0.0.1")));
});

// Sunucuda Docker yoksa onu da kurar, o yüzden ilk seferi birkaç dakika sürebilir.
await step("docker", async () => {
  if (!(await w.isVisible())) await page.locator('.task[title="Projeler"]').click();
  await drop(kutu);
  await w.getByText("kutu: Dockerfile projesi").waitFor();
  await button("Devam").click();
  await button("Onayla ve çalıştır").click();
  check("kapsayıcı kurulup çalıştı", await settle("Çalışıyor", 280000), await state());
  check("kapsayıcı dışarıdan açılıyor", await until(async () => (await get(8080)) === "kutudan"));
  await page.screenshot({ path: `${shots}/p8-docker.png` });
  await button("Durdur").click();
  await dialog.getByRole("button", { name: "Durdur" }).click();
  check("kapsayıcı durdu", await until(async () => (await state()) === "Kapalı", 30000), await state());
  await button("Başlat").click();
  check("kapsayıcı yeniden başladı", await until(async () => (await get(8080)) === "kutudan"));
  await until(async () => (await state()) === "Çalışıyor");
  writeFileSync(join(kutu, "index.html"), "yeni kutudan");
  await button("Güncelle").click();
  await button("Onayla ve güncelle").click();
  check("kapsayıcı güncellendi", await until(async () => (await get(8080)) === "yeni kutudan", 90000));
  await settle("Çalışıyor", 30000);
});

await step("kaldırma", async () => {
  for (const name of ["deneme-sitesi", "bozuk", "kurulum", "kutu"]) {
    if (!quiet("ls /home/deneme/.terdesk/projects").includes(name)) continue;
    await pick(name);
    await until(() => button(`${name} projesini kaldır`).isEnabled());
    await button(`${name} projesini kaldır`).click();
    await dialog.getByRole("button", { name: "Kaldır" }).click();
    await sudo();
    check(`${name} kaldırıldı`, await until(() => !quiet("ls /home/deneme/.terdesk/projects; ls /etc/systemd/system").includes(name)));
  }
  check("projenin dosyaları duruyor", ssh("ls '/home/deneme/Deneme Sitesi'").includes("server.js"));
});

check("hata yok", problems.length === 0, problems.join(" ; "));
ai.close();
if (inTheWay.length) quiet(`docker start ${inTheWay.join(" ")}`);
rmSync(root, { recursive: true, force: true });
finish();
