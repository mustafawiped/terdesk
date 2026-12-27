// Kod oturumları penceresi: Claude Code'u kurma, girişe gitme, oturum açma, kopunca sürmesi, bitirme, kaldırma.
// Kullanım: node dev/deneme/kod-oturumlari.mjs <görüntü klasörü> [adım,adım]
// Claude Code gerçekten indirilir (yaklaşık 300 MB). Hesap istemez: girişin yalnızca Anthropic'in sayfasına gittiğine bakılır.
import { mkdirSync } from "node:fs";
import { attach, catchSites, check, finish, login, ssh, step } from "./ortak.mjs";

const shots = process.argv[2] ?? "dev/deneme/goruntuler";
mkdirSync(shots, { recursive: true });
const as = (c) => ssh(`su deneme -c '${c.replaceAll("'", `'\\''`)}'`);
const alive = () => as("tmux -L terdesk list-sessions -F '#{session_name}|#{session_path}' 2>/dev/null; true").trim();
const HOME = "/home/deneme";

const { page, problems } = await attach();
const w = page.locator("section.win", { has: page.locator("header h2", { hasText: /^Kod oturumları$/ }) });
const button = (name) => w.getByRole("button", { name, exact: true });
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(250)) if (await f()) return true; return false; };
const agree = (name) => page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
const shot = async (n) => { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/kod-${n}.png` }); };
const terminal = () => page.locator("section.win", { has: page.locator(".xterm-host") }).last();
const text = async (l) => (await l.locator(".xterm-rows").innerText()).replaceAll("\u00a0", " ");
const shut = (l) => l.locator("header").getByRole("button", { name: "Kapat" }).click();

ssh(`mkdir -p "${HOME}/Kod Denemesi" && echo "# deneme" > "${HOME}/Kod Denemesi/README.md" && chown -R deneme: "${HOME}/Kod Denemesi"`);
await catchSites(page);
await login(page);
await page.addLocatorHandler(page.getByRole("button", { name: "Yetki ver" }), async () => {
  await page.locator("dialog input[type=password], [role=dialog] input[type=password]").last().fill("terdesk-deneme");
  await page.getByRole("button", { name: "Yetki ver" }).click();
});
await page.locator('.task[title="Kod oturumları"]').click();
await w.locator(".guard-intro, .code").first().waitFor({ timeout: 30000 });

await step("kur", async () => {
  await shot("giris");
  await button("Bu sunucuya kur").click();
  const shown = await w.locator(".steps").innerText();
  check("ne çalışacağı onaydan önce görünüyor", shown.includes("https://claude.ai/install.sh") && shown.includes("tmux"));
  check("onaydan önce sunucuya bir şey konmuyor", ssh(`ls ${HOME}/.local/bin/claude 2>/dev/null; true`).trim() === "");
  await shot("onay");
  await button("Onayla ve kur").click();
  await w.locator(".code, .error").first().waitFor({ timeout: 400000 });
  if (await w.locator(".wizard .error").count()) throw new Error(await w.locator(".wizard-body").innerText());
  check("Claude Code kuruldu", /\d+\.\d+/.test(as(`${HOME}/.local/bin/claude --version`)));
  check("dosyalar kişinin, yöneticinin değil", ssh(`stat -c %U ${HOME}/.local/bin/claude ${HOME}/.terdesk/kod/tmux.conf | sort -u`).trim() === "deneme");
  check("giriş yapılmadığını söylüyor", (await w.locator(".banner").innerText()).includes("henüz giriş yapılmadı"));
  await shot("hazir");
});

await step("giriş", async () => {
  await button("Giriş yap").click();
  const s = terminal();
  check("giriş Anthropic'in programında açılıyor", await until(async () => (await text(s)).includes("Paste code here")), await text(s));
  await shot("giris-yap");
  const link = await s.locator(".xterm-rows > div", { hasText: "https://claude.ai" }).first().boundingBox();
  await page.mouse.move(link.x + 60, link.y + link.height / 2);
  await page.waitForTimeout(400);
  await page.mouse.click(link.x + 60, link.y + link.height / 2);
  const ok = await until(async () => (await page.evaluate(() => window.__acilan?.length ?? 0)) > 0, 4000);
  const url = await page.evaluate(() => window.__acilan?.at(-1) ?? "");
  check("adres tek tıkla, bütün olarak tarayıcıya gidiyor", ok && url.startsWith("https://claude.ai/oauth/authorize?") && (await text(s)).includes(url), url.slice(0, 60));
  await shut(s);
  if (await until(() => page.getByRole("dialog").count(), 2000)) await agree("Yine de kapat");
});

await step("oturum", async () => {
  await w.getByLabel("Başka bir klasör").fill("/boyle/yok");
  await button("Burada başlat").click();
  check("olmayan klasör söyleniyor", await until(() => page.getByText("/boyle/yok diye bir klasör yok.").count()));
  await w.getByLabel("Başka bir klasör").fill("~/Kod Denemesi/");
  await button("Burada başlat").click();
  const s = terminal();
  check("oturum seçilen klasörde açıldı", await until(() => alive() === `kod-denemesi|${HOME}/Kod Denemesi`), alive());
  check("Claude Code pencerede", await until(async () => /Claude|theme|text style/i.test(await text(s))), (await text(s)).slice(0, 200));
  await shot("oturum");
  await shut(s);
  await page.waitForTimeout(800);
  check("pencere sormadan kapandı", (await page.getByRole("dialog").count()) === 0);
  check("pencere kapanınca oturum sürüyor", alive().startsWith("kod-denemesi"));
  await w.locator(".code-tiles li").waitFor({ timeout: 10000 });
  check("ekranı küçük olarak görünüyor", await until(async () => (await w.locator(".code-screen pre").innerText()).trim().length > 40));
  await shot("liste");
  const folders = await w.locator(".code-folders").innerText();
  check("klasör hatırlanıyor", folders.includes(`${HOME}/Kod Denemesi`), folders);
});

await step("klasör", async () => {
  // Claude Code'un hesapsız yazamadığı konuşma kaydının yerine boş bir dosya.
  const talks = `${HOME}/.claude/projects/-home-deneme-Kod-Denemesi`;
  as(`mkdir -p ${talks} && touch ${talks}/deneme.jsonl`);
  await page.locator(".desk-icon", { hasText: "Kod Denemesi" }).dblclick();
  const f = page.locator("section.win", { has: page.locator(".file-row") }).last();
  await f.locator(".file-row").first().waitFor();
  const box = await f.locator(".win-body").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 60, { button: "right" });
  await page.getByRole("menuitem", { name: "Claude Code'u burada aç" }).click();
  check("Dosyalar'dan gelince klasör öne çıkıyor", await until(async () => (await w.locator(".code-folders .wanted").innerText().catch(() => "")).includes("Kod Denemesi")));
  check("konuşması olan klasörde devam edilebiliyor", await until(() => w.locator(".code-folders .wanted").getByRole("button", { name: "Devam et" }).count()));
  as(`rm -r ${talks}`);
  // Kod oturumları penceresi üstünü örtüyor; tıklama yerine olay gönderilir.
  await f.locator("header").getByRole("button", { name: "Kapat" }).dispatchEvent("click");
});

await step("dön", async () => {
  await w.locator(".code-screen").first().click();
  const s = terminal();
  check("süren oturuma dönülüyor", await until(async () => /Claude|theme|text style/i.test(await text(s))));
  check("ikinci bir oturum açılmadı", alive().split("\n").length === 1, alive());
  // Alt satır: Claude Code'un yerine gelen tuşu gösteren bir program çalıştırılır.
  as("tmux -L terdesk new-session -d -s tus 'cat -v'");
  await until(async () => (await w.locator(".code-tiles li").count()) === 2);
  await shut(s);
  await w.getByRole("button", { name: "tus oturumunu aç" }).click();
  const k = terminal();
  await page.waitForTimeout(1500);
  await k.locator(".xterm-host").click();
  await page.keyboard.type("bir");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("iki");
  check("Shift+Enter bir kez alt satıra geçiyor", await until(async () => /bir\s*\n\s*bir\s*\n\s*iki/.test(await text(k)), 5000), JSON.stringify((await text(k)).slice(0, 80)));
  as("tmux -L terdesk kill-session -t =tus");
  check("biten oturumda yeniden bağlanma düğmesi çıkıyor", await until(() => k.getByRole("button", { name: "Yeniden bağlan" }).count()));
  await k.getByRole("button", { name: "Yeniden bağlan" }).click();
  check("bitmiş oturum yeniden yaratılmıyor", await until(async () => (await text(k)).includes("can't find session"), 6000), (await text(k)).slice(0, 120));
  await shut(k);
});

await step("kopma", async () => {
  ssh("pkill -KILL -u deneme sshd; true");
  await page.waitForTimeout(1500);
  check("bağlantı kopunca oturum sürüyor", alive().startsWith("kod-denemesi"), alive());
  await page.getByText("Sunucuyla bağlantı koptu").waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Yeniden bağlan" }).click();
  await page.getByText("Sunucuyla bağlantı koptu").waitFor({ state: "detached", timeout: 20000 });
  check("yeniden bağlanınca oturum listede", await until(() => w.locator(".code-tiles li").count(), 20000));
});

await step("kaldır", async () => {
  await w.locator(".code-tiles").getByRole("button", { name: "kod-denemesi oturumunu bitir" }).click();
  await agree("Oturumu bitir");
  check("oturum bitti", await until(() => alive() === ""), alive());
  await button("Sunucudan kaldır").click();
  await agree("Kaldır");
  await button("Bu sunucuya kur").or(button("Oturumları hazırla")).first().waitFor({ timeout: 30000 });
  check("program ve ayarı silindi", ssh(`ls -d ${HOME}/.local/bin/claude ${HOME}/.local/share/claude ${HOME}/.terdesk/kod 2>/dev/null; true`).trim() === "");
  check("konuşmaların klasörü duruyor", ssh(`ls -d ${HOME}/.claude`).trim() === `${HOME}/.claude`);
  check("TerDesk'in öteki dosyaları duruyor", ssh(`ls ${HOME}/.terdesk`).includes("projects"));
});

ssh(`rm -rf "${HOME}/Kod Denemesi"`);
check("beklenmeyen hata yok", problems.length === 0, problems.slice(0, 3).join(" | "));
finish();
