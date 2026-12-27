// Güvenlik penceresi: yalnızca bakma, kurma, ayarlar, Telegram bağlama, kapatma, kaldırma.
// Kullanım: node dev/deneme/guvenlik-gorevi.mjs <görüntü klasörü> [adım,adım]
// Sunucuda python3 gerekir. Telegram yerine sunucuda çalışan bir sahtesi kullanılır; gerçek bir anahtar istemez.
// Kurulumda bütün hedefler dışarıda bırakılır: açık kapatmanın kendisi guvenlik-yukseltme.mjs ile denenir.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { attach, BOX, catchSites, check, finish, login, ssh, step } from "./ortak.mjs";

const shots = process.argv[2] ?? "dev/deneme/goruntuler";
mkdirSync(shots, { recursive: true });
const KEY = "123456:AAsahte-anahtar-denemede-kullanilir0";
const STATE = "/var/lib/terdesk/guvenlik";
const has = (p) => ssh(`[ -e ${p} ] && echo var || echo yok`).trim() === "var";
const config = () => JSON.parse(ssh("cat /etc/terdesk/guvenlik.json"));
const running = () => ssh("docker ps -q --no-trunc 2>/dev/null | sort; true");
const leftovers = () => ssh(`ls /usr/local/lib/terdesk/guvenlik.py /etc/terdesk/guvenlik.json /etc/terdesk/telegram.json /etc/systemd/system/guvenlik-terdesk* ${STATE}/rapor.json 2>/dev/null; true`).split("\n").filter((x) => x && !x.endsWith(".d") && !x.endsWith(":") && x !== "deneme.conf");

const { page, problems } = await attach();
const w = page.locator("section.win", { has: page.locator("header h2", { hasText: /^Güvenlik$/ }) });
const button = (name) => w.getByRole("button", { name, exact: true });
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await f()) return true; return false; };
const agree = async (name) => { await page.getByRole("dialog").getByRole("button", { name, exact: true }).click(); };
const shot = async (n) => { await page.waitForTimeout(350); await w.screenshot({ path: `${shots}/guvenlik-${n}.png` }); };
const tab = (name) => w.locator(".guard-tabs label", { hasText: name }).click();

// Sahte Telegram; sudo ortamı /etc/environment'tan okur.
execFileSync("docker", ["cp", fileURLToPath(new URL("sahte_telegram.py", import.meta.url)), `${BOX}:/root/sahte_telegram.py`]);
ssh(`systemctl stop sahte-telegram 2>/dev/null; systemctl reset-failed sahte-telegram 2>/dev/null; rm -f /root/start /root/mesajlar.txt; systemd-run -q --unit sahte-telegram python3 /root/sahte_telegram.py
sed -i /TERDESK_TELEGRAM_API/d /etc/environment; echo TERDESK_TELEGRAM_API=http://127.0.0.1:8089 >> /etc/environment
mkdir -p /etc/systemd/system/guvenlik-terdesk.service.d; printf '[Service]\\nEnvironment=TERDESK_TELEGRAM_API=http://127.0.0.1:8089\\n' > /etc/systemd/system/guvenlik-terdesk.service.d/deneme.conf; systemctl daemon-reload`);

await catchSites(page);
await login(page);
// Yönetici parolası ilk gerektiğinde bir kez sorulur.
await page.addLocatorHandler(page.getByRole("button", { name: "Yetki ver" }), async () => {
  await page.locator("dialog input[type=password], [role=dialog] input[type=password]").last().fill("terdesk-deneme");
  await page.getByRole("button", { name: "Yetki ver" }).click();
});
await page.locator('.task[title="Güvenlik"]').click();
await w.locator(".guard, .guard-intro").first().waitFor();

await step("bak", async () => {
  const before = running();
  await shot("giris");
  await button("Önce yalnızca bak").click();
  await w.locator(".guard-gap.looked-at").waitFor();
  await w.locator(".guard-wall").waitFor({ timeout: 300000 });
  await shot("bakis");
  check("Ubuntu duvarın temelinde", (await w.locator(".course.base .brick").innerText()).includes("Ubuntu"));
  check("bakmak sunucuya hiçbir şey yazmıyor", leftovers().length === 0, leftovers().join(" "));
  check("bakmak kapsayıcılara dokunmuyor", running() === before);
});

await step("kur", async () => {
  const before = running();
  await w.getByRole("button", { name: /^(Kendiliğinden kapansın|Kur)$/ }).click();
  await w.locator(".guard-setup").waitFor();
  check("ne yapmayacağı da yazıyor", (await w.locator(".guard-deal").innerText()).includes("sunucuyu yeniden başlatmaz"));
  check("onaydan önce bir şey kurulmuyor", leftovers().length === 0);
  for (const box of await w.locator(".guard-may input").all()) await box.uncheck({ force: true });
  await w.getByLabel("Ne zaman").selectOption("3");
  await shot("onay");
  await button("Onayla, kur ve şimdi çalıştır").click();
  await w.locator(".guard-tabs").waitFor({ timeout: 60000 });
  check("saat ve dışarıda bırakılanlar yazılıyor", config().hour === 3 && config().skip.length > 0 && config().on, JSON.stringify(config()).slice(0, 120));
  check("ayar dosyasını yalnız yönetici okuyor", ssh("stat -c '%a %U' /etc/terdesk/guvenlik.json").trim() === "600 root");
  check("her gece başlayacak", ssh("systemctl is-enabled guvenlik-terdesk.timer; systemctl is-active guvenlik-terdesk.timer").trim() === "enabled\nactive");
  check("ilk çalışma hemen başlıyor", await until(() => /active|activating/.test(ssh("systemctl is-active guvenlik-terdesk.service || true")) || has(`${STATE}/rapor.json`)));
  await shot("calisiyor");
  check("rapor geliyor", await until(async () => has(`${STATE}/rapor.json`) && (await button("Şimdi çalıştır").isEnabled()) && (await w.locator(".brick").count()) > 0, 300000));
  check("dışarıda bırakılana dokunulmuyor", running() === before);
  const words = await w.locator(".brick").allInnerTexts();
  check("dışarıda bırakılan ağır açık yeşil görünmüyor", !words.some((x) => /PostgreSQL 16\.3$/m.test(x) && /yok/.test(x)), words.filter((x) => x.includes("16.3")).join(" / ").replaceAll("\n", " "));
  await shot("durum");
});

await step("ayrinti", async () => {
  const cracked = w.locator(".brick.soon, .brick.open").first();
  const brick = (await cracked.count()) ? cracked : w.locator(".brick").first();
  await brick.click();
  const name = await brick.locator("b").innerText();
  check("tıklanan tuğlanın açıkları açılıyor", (await w.locator(".hole-group h4").first().innerText()) === name, name);
  if (await w.locator(".hole summary").count()) {
    await w.locator(".hole summary").first().click();
    check("açıkların adı ve bağlantısı var", /^(CVE|GHSA|USN|UBUNTU)-/.test(await w.locator(".hole-list li").first().innerText()));
  }
  await shot("ayrinti");
  await brick.click();
});

await step("telegram", async () => {
  await tab("Ayar");
  const key = w.getByLabel("Bot anahtarı");
  check("biçimi yanlış anahtar gönderilemiyor", await key.fill("anahtar").then(() => button("Bağlan").isDisabled()));
  await key.fill(`999999:${KEY.split(":")[1]}`);
  await button("Bağlan").click();
  check("kabul edilmeyen anahtar söyleniyor", await until(() => w.locator(".tg .error").isVisible(), 20000));
  await shot("telegram-hata");
  await key.fill(KEY);
  await button("Bağlan").click();
  await button("Telegram'da aç").waitFor({ timeout: 20000 });
  // Başlat'a basmak gerçek Telegram ister; o da taklit edilir.
  await button("Telegram'da aç").click();
  await w.locator(".tg code").waitFor();
  const sent = await w.locator(".tg code").innerText();
  const url = (await page.evaluate(() => window.__acilan ?? []))[0] ?? "";
  check("açılan bağlantı bu bota ve bu koda", url === `https://t.me/deneme_bot?start=${sent.replace("/start ", "")}`, url);
  await shot("telegram-bekliyor");
  check("Başlat'a basılmadan bağlanmıyor", !(await w.getByText("Mesajlar @deneme_bot").isVisible()));
  ssh(`printf %s '${sent}' > /root/start`);
  check("Başlat'a basılınca bağlanıyor", await until(() => w.getByText("Mesajlar @deneme_bot").isVisible(), 60000));
  await button("Deneme mesajı gönder").click();
  check("deneme mesajı doğru kişiye gidiyor", await until(() => /^\[42\]/m.test(ssh("cat /root/mesajlar.txt 2>/dev/null; true"))), "yabancı 666 idi");
  check("yabancıya mesaj gitmiyor", !ssh("cat /root/mesajlar.txt").includes("[666]"));
  check("anahtarı yalnız yönetici okuyor", ssh("stat -c '%a %U' /etc/terdesk/telegram.json").trim() === "600 root");
  check("anahtar durum dosyasında yok", !ssh(`cat ${STATE}/telegram`).includes("AAsahte"));
  const log = await page.evaluate(() => document.body.innerText + JSON.stringify({ ...localStorage }));
  check("anahtar pencerede ve bu bilgisayarda kalmıyor", !log.includes("AAsahte"));
  await shot("telegram");
  await button("Bağlantıyı kes").click();
  await agree("Bağlantıyı kes");
  check("bağlantı kesilince anahtar siliniyor", await until(() => !has("/etc/terdesk/telegram.json")));
});

await step("ayarlar", async () => {
  await tab("Ayar");
  await w.getByLabel("Ne zaman").selectOption("5");
  await w.locator("label", { hasText: "Yalnız yüksek ve kritik" }).click();
  await button("Kaydet").click();
  check("yeni saat zamanlayıcıya geçiyor", await until(() => config().hour === 5 && /05:/.test(ssh("systemctl cat guvenlik-terdesk.timer"))));
  check("derece kaydediliyor", config().level === "high");
  await w.locator(".look-row", { hasText: "Kendiliğinden kapat" }).locator("label").first().click();
  await agree("Kapat");
  check("tek düğme bütün kapatmayı durduruyor", await until(() => config().on === false));
  check("denetim yine her gece", ssh("systemctl is-enabled guvenlik-terdesk.timer").trim() === "enabled");
  await shot("ayarlar");
});

await step("eski betik", async () => {
  ssh("echo '# eski' >> /usr/local/lib/terdesk/guvenlik.py");
  await tab("Şimdi");
  await page.locator('.task[title="Güvenlik"]').click(); await page.locator('.task[title="Güvenlik"]').click();
  check("eskimiş betik söyleniyor", await until(() => w.getByText("sunucudakinden daha yeni").isVisible(), 30000));
  await w.locator(".banner", { hasText: "sunucudakinden daha yeni" }).getByRole("button").click();
  await button("Onayla ve uygula").click();
  check("güncelleyince uyarı kalkıyor", await until(async () => (await w.locator(".guard-tabs").isVisible()) && !(await w.getByText("sunucudakinden daha yeni").isVisible()), 30000));
});

await step("kaldir", async () => {
  await tab("Ayar");
  ssh(`install -d -m 700 ${STATE}/yedek && echo yedek > ${STATE}/yedek/deneme.sql.gz`);
  await button("Güvenlik denetimini kaldır").click();
  await agree("Kaldır");
  check("kaldırınca giriş ekranı dönüyor", await until(() => w.locator(".guard-intro, .guard > header").first().isVisible() && leftovers().length === 0, 30000), leftovers().join(" "));
  check("veritabanı yedekleri kalıyor", has(`${STATE}/yedek/deneme.sql.gz`));
  await shot("kaldirildi");
});

ssh(`rm -f ${STATE}/yedek/deneme.sql.gz /root/start /root/sahte_telegram.py; sed -i /TERDESK_TELEGRAM_API/d /etc/environment; systemctl stop sahte-telegram; rm -rf /etc/systemd/system/guvenlik-terdesk.service.d; systemctl daemon-reload; true`);
check("sayfa hatası yok", problems.length === 0, problems.join(" | "));
finish();
