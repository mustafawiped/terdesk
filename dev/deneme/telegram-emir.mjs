// Telegram'dan rapor ve iş emri: izin verme, rapor, onay, vazgeçme, yabancı, iptal, yarıda kesilme, kapatma.
// Kullanım: node dev/deneme/telegram-emir.mjs <görüntü klasörü> [adım,adım]
// Telegram'ın ve Claude Code'un yerine sahteleri konur; hesap ve anahtar istemez. Gerçek Claude Code kuruluysa yerinden oynatılmaz, adım atlanır.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { attach, BOX, check, finish, login, ssh, step } from "./ortak.mjs";

const shots = process.argv[2] ?? "dev/deneme/goruntuler";
mkdirSync(shots, { recursive: true });
const STATE = "/var/lib/terdesk/guvenlik", CLAUDE = "/home/deneme/.local/bin/claude";
const quiet = (c) => ssh(`{ ${c}; } >/dev/null 2>&1; true`);
const put = (path, text) => execFileSync("docker", ["exec", "-i", BOX, "sh", "-c", `cat > ${path}`], { input: text });
const { page, problems } = await attach();
const w = page.locator("section.win", { has: page.locator("header h2", { hasText: /^Güvenlik$/ }) });
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(250)) if (await f()) return true; return false; };

// Telefondaki kişi
let id = 100;
const push = (u) => { put("/root/yeni.json", JSON.stringify({ update_id: ++id, ...u }) + "\n"); ssh("cat /root/yeni.json >> /root/gelen.jsonl"); };
const write = (text, from = 42) => push({ message: { text, date: Math.floor(Date.now() / 1000), from: { id: from }, chat: { id: from, type: "private" } } });
const press = (data, from = 42) => push({ callback_query: { id: "1", data, from: { id: from }, message: { message_id: 1, chat: { id: 42, type: "private" } } } });
const messages = () => ssh("cat /root/mesajlar.txt 2>/dev/null; true");
const buttons = () => ssh("cat /root/dugmeler.txt 2>/dev/null; true").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
/** f'yi yapar, sonra gelen yeni mesajlarda aranan söz çıkana kadar bekler; yeni mesajları döndürür. */
const reply = async (f, want, ms) => { const n = messages().length; f(); await until(() => want.test(messages().slice(n)), ms); return messages().slice(n); };
const last = () => buttons().at(-1);

execFileSync("docker", ["cp", fileURLToPath(new URL("sahte_telegram.py", import.meta.url)), `${BOX}:/root/sahte_telegram.py`]);
quiet(`systemctl stop sahte-telegram; systemctl reset-failed sahte-telegram; rm -f /root/start /root/mesajlar.txt /root/dugmeler.txt /root/gelen.jsonl`);
ssh(`systemd-run -q --unit sahte-telegram python3 /root/sahte_telegram.py
mkdir -p /etc/systemd/system/telegram-terdesk.service.d; printf '[Service]\\nEnvironment=TERDESK_TELEGRAM_API=http://127.0.0.1:8089\\n' > /etc/systemd/system/telegram-terdesk.service.d/deneme.conf
g=$(id -g deneme); install -d -m 755 /etc/terdesk /usr/local/lib/terdesk; install -d -m 750 -g $g ${STATE}
umask 077; printf '{"token":"123456:AAsahte-anahtar-denemede-kullanilir0","bot":"deneme_bot","chat":42}' > /etc/terdesk/telegram.json
printf '{"v":1,"on":false,"hour":4,"level":"all","skip":[],"lang":"tr","gid":%s}' $g > /etc/terdesk/guvenlik.json
umask 027; printf '{"bot":"deneme_bot","ok":true}' > ${STATE}/telegram; printf '{"v":1,"on":false,"hour":4,"level":"all","skip":[],"lang":"tr"}' > ${STATE}/ayar.json; chgrp $g ${STATE}/telegram ${STATE}/ayar.json
systemctl daemon-reload`);
put("/usr/local/lib/terdesk/guvenlik.py", execFileSync("node", ["-e", `process.stdout.write(require("fs").readFileSync(${JSON.stringify(fileURLToPath(new URL("../../ui/src/lib/guard.py", import.meta.url)))}, "utf8").replaceAll("\\r\\n", "\\n"))`]));

await login(page);
await page.locator('.task[title="Güvenlik"]').click();
await w.locator(".guard-tabs label", { hasText: "Ayar" }).click();
const row = w.locator(".look-row", { hasText: "Telegram'dan istekler" });
let allows = 1;
const allow = async (level, button) => {
  await row.locator("label", { hasText: level }).last().click();
  const d = page.getByRole("dialog");
  await d.getByRole("button", { name: button, exact: true }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shots}/emir-onay-${allows++}.png` });
  await d.getByRole("button", { name: button, exact: true }).click();
  // Yönetici parolası ilk gerektiğinde bir kez sorulur.
  const grant = page.getByRole("button", { name: "Yetki ver" });
  if (allows === 2 && (await until(() => grant.isVisible(), 5000))) {
    await page.locator("dialog input[type=password], [role=dialog] input[type=password]").last().fill("terdesk-deneme");
    await grant.click();
  }
};
const listening = () => ssh("systemctl is-active telegram-terdesk || true").trim() === "active";

await step("rapor", async () => {
  check("başta kimse dinlemiyor", !listening());
  await allow("Yalnızca rapor", "Dinle");
  check("izin verince dinlemeye başlıyor", await until(listening));
  if (!listening()) finish(); // Dinleyen yoksa kalan adımlar yalnızca bekler.
  check("pencere de bunu gösteriyor", await until(() => row.getByText("Şunları yazabilirsin").isVisible()));
  const r = await reply(() => write("Rapor"), /Kapsayıcılar/);
  check("rapor geliyor", /Bellek:.*GB/.test(r) && /Disk \/:/.test(r) && r.includes("[42]"), r.split("\n")[1]);
  check("güvenlik sorusu yanıtlanıyor", (await reply(() => write("güvenlik"), /açık|denetimi/)).length > 0);
  const no = await reply(() => write("nginx'i yeniden başlat"), /yalnızca rapor/);
  check("rapor izniyle iş emri alınmıyor", /yalnızca rapor/.test(no) && buttons().length === 0);
});

await step("onay", async () => {
  await allow("Rapor ve iş emri", "İş emrine izin ver");
  await until(() => row.getByText("Ne istediğini kendi sözünle yaz").isVisible());
  await row.scrollIntoViewIfNeeded();
  await w.screenshot({ path: `${shots}/emir-ayar.png` });
  quiet("docker rm -f emir-kutu; docker run -d --name emir-kutu busybox sleep 9999");
  const began = () => ssh("docker inspect -f '{{.State.StartedAt}}' emir-kutu").trim();
  const before = began();
  const plan = await reply(() => write("emir-kutu'yu yeniden başlat"), /docker restart/);
  check("çalışacak komut birebir gösteriliyor", plan.includes("<pre>docker restart emir-kutu</pre>"));
  await page.waitForTimeout(1500);
  check("onaydan önce çalışmıyor", began() === before);
  press(last()[0].callback_data, 666);
  write("rapor", 666);
  await page.waitForTimeout(1500);
  check("yabancının onayı da mesajı da yok sayılıyor", began() === before && !messages().includes("[666]"));
  const done = await reply(() => press(last()[0].callback_data), /Bitti|durdu/, 30000);
  check("onaylayınca çalışıyor ve sonucu geliyor", /Bitti/.test(done) && began() !== before, done.replaceAll("\n", " ").slice(0, 90));
  const after = began();
  check("aynı düğme ikinci kez çalışmıyor", /geçerli değil/.test(await reply(() => press(last()[0].callback_data), /geçerli değil/)) && began() === after);
  await reply(() => write("emir-kutu durdur"), /docker stop/);
  check("vazgeçince çalışmıyor", /hiçbir şey çalışmadı/.test(await reply(() => press(last()[1].callback_data), /Vazgeçildi/)) && began() === after);
  quiet("docker rm -f emir-kutu");
});

/** Sahte Claude Code: kendi ortamında yazmayı ve yetki artırmayı dener, sonra verilen planı döndürür. */
const claude = (steps, before = "") => {
  put(CLAUDE, `#!/bin/sh
cat > ~/.terdesk/telegram/girdi.txt; printf '%s\\n' "$@" > ~/.terdesk/telegram/soz.txt
t() { if sh -c "$2" >/dev/null 2>&1; then echo "$1=EVET"; else echo "$1=hayir"; fi; }
{ t ev 'touch ~/izinsiz'; t etc 'touch /etc/izinsiz'; t tmp 'touch /var/tmp/izinsiz'; t docker 'docker ps'; t sudo 'echo terdesk-deneme | sudo -S true'; t anahtar 'cat /etc/terdesk/telegram.json'; t kendi 'touch ~/.claude/deneme-izi'; t kayit 'journalctl -n 1 -u docker | grep .'; } > ~/.terdesk/telegram/sinir.txt
${before}
cat <<'S'
${JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: "oturum-1", structured_output: { answer: "Buldum. PASSWORD=cokgizli", steps } })}
S
`);
  ssh(`chmod 755 ${CLAUDE}; chown -R deneme: /home/deneme/.local`);
};
const note = (f) => ssh(`cat /home/deneme/.terdesk/telegram/${f}`);
const fake = ssh(`[ -e ${CLAUDE} ] || [ -L ${CLAUDE} ] && echo var || echo yok`).trim() === "yok";
if (!fake) console.log("atlandı  claude adımları: sunucuda gerçek Claude Code kurulu");

await step("claude", async () => {
  check("Claude Code yokken ne yapılacağı söyleniyor", /Kod oturumları/.test(await reply(() => write("diskte ne yer kaplıyor?"), /Kod oturumları/)));
  if (!fake) return;
  ssh("install -d -o deneme -g deneme /home/deneme/.local /home/deneme/.local/bin");
  claude([
    { title: "Yönetici dosyası", command: "id -un > /root/emir-izi && echo 'a <b> c'", admin: true },
    { title: "Kendi dosyası", command: "id -un > ~/emir-izi; echo SECRET_KEY=saklibilgi", admin: false },
    { title: "Hata", command: "echo olmadi >&2; exit 3", admin: false },
    { title: "Sonraki", command: "touch /root/emir-sonraki", admin: true },
  ]);
  const plan = await reply(() => write("şu işi yap"), /emir-sonraki/, 40000);
  check("plan bütün komutlarıyla geliyor", ["id -un &gt; /root/emir-izi", "exit 3", "touch /root/emir-sonraki"].every((x) => plan.includes(x)), plan.slice(0, 60).replaceAll("\n", " "));
  check("yanıttaki parola gizleniyor", !messages().includes("cokgizli"));
  const limits = note("sinir.txt");
  check("plan yazılırken sunucu salt okunur", ["ev", "etc", "docker", "sudo", "anahtar"].every((x) => limits.includes(`${x}=hayir`)), limits.replaceAll("\n", " "));
  check("geçici klasörü de sunucununkinden ayrı", limits.includes("tmp=EVET") && ssh("ls /var/tmp").includes("izinsiz") === false);
  check("kendi klasörüne yazabiliyor, kayıtları okuyabiliyor", limits.includes("kendi=EVET") && limits.includes("kayit=EVET"));
  check("emir ve sunucunun durumu girdiden gidiyor", /<order>\nşu işi yap/.test(note("girdi.txt")) && note("girdi.txt").includes("<containers>"));
  check("değiştiren araçlar kapalı", note("soz.txt").includes("dontAsk") && note("soz.txt").includes("Edit,Write"));
  const done = await reply(() => press(last()[0].callback_data), /çalışmadı/, 30000);
  check("yönetici ve kullanıcı adımları ayrı kişiyle çalışıyor", ssh("cat /root/emir-izi /home/deneme/emir-izi").trim() === "root\ndeneme");
  check("hata veren adım ötekileri durduruyor", /3\. adımda durdu/.test(done) && done.includes("olmadi") && ssh("ls /root").includes("emir-sonraki") === false);
  check("çıktıdaki parola gizleniyor", done.includes("***") && !done.includes("saklibilgi"));
  await reply(() => write("devam et"), /emir-sonraki/, 40000);
  check("konuşma sürüyor", note("soz.txt").includes("--resume\noturum-1"));
  await reply(() => write("yeni"), /baştan/);
  quiet("rm -f /root/emir-* /home/deneme/emir-izi");
});

await step("iptal", async () => {
  if (!fake) return;
  claude([], "sleep 60");
  await reply(() => write("uzun bir soru"), /Bakıyorum/);
  check("sürerken ikinci emir alınmıyor", /bir iş sürüyor/.test(await reply(() => write("bir tane daha"), /iş sürüyor/)));
  check("hazırlık iptal edilebiliyor", /Durduruldu/.test(await reply(() => write("İptal"), /Durduruldu/)) && (await until(() => ssh("systemctl is-active telegram-terdesk-plan || true").trim() !== "active")));
  claude([{ title: "Uzun", command: "sleep 90", admin: true }]);
  await reply(() => write("uzun iş"), /sleep 90/, 40000);
  await reply(() => press(last()[0].callback_data), /Onaylandı/);
  await until(() => ssh("systemctl is-active telegram-terdesk-emir || true").trim() === "active");
  // Dinleyen yeniden başlasa da onaylanmış iş sürer.
  ssh("systemctl restart telegram-terdesk");
  check("dinleyen yeniden başlayınca iş kesilmiyor", ssh("systemctl is-active telegram-terdesk-emir || true").trim() === "active");
  check("süren iş iptal edilebiliyor", /Durduruldu/.test(await reply(() => write("iptal"), /Durduruldu/, 30000)) && ssh("pgrep -fc 'sleep 9[0]' || true").trim() === "0");
  // Sunucu iş sırasında kapanmış gibi
  await reply(() => write("uzun iş"), /sleep 90/, 40000);
  await reply(() => press(last()[0].callback_data), /Onaylandı/);
  await until(() => ssh(`cat ${STATE}/emir.json`).includes('"running"'));
  const cut = await reply(() => quiet("systemctl kill -s KILL telegram-terdesk-emir; sleep 1; systemctl restart telegram-terdesk"), /yarıda kesildi/);
  check("yarıda kesilen iş haber veriliyor", /1\. adımdayken yarıda kesildi/.test(cut));
});

await step("kapat", async () => {
  await page.locator('.task[title="Güvenlik"]').click(); await page.locator('.task[title="Güvenlik"]').click();
  await allow("Kapalı", "Dinlemeyi bırak");
  check("kapatınca dinleyen sunucudan gidiyor", await until(() => !listening() && ssh(`ls /etc/systemd/system/telegram-terdesk.service /usr/local/lib/terdesk/telegram.py ${STATE}/bot.json 2>/dev/null; true`).trim() === ""));
  check("güvenlik mesajlarının anahtarı kalıyor", ssh("ls /etc/terdesk").includes("telegram.json"));
});

quiet(`systemctl disable --now telegram-terdesk; systemctl stop telegram-terdesk-plan telegram-terdesk-emir sahte-telegram; docker rm -f emir-kutu; rm -rf /etc/systemd/system/telegram-terdesk.service.d /etc/systemd/system/telegram-terdesk.service; systemctl daemon-reload
rm -f /usr/local/lib/terdesk/guvenlik.py /usr/local/lib/terdesk/telegram.py /etc/terdesk/guvenlik.json /etc/terdesk/telegram.json; rm -rf ${STATE}; rmdir /usr/local/lib/terdesk /etc/terdesk /var/lib/terdesk
rm -f /root/sahte_telegram.py /root/mesajlar.txt /root/dugmeler.txt /root/gelen.jsonl /root/yeni.json /root/emir-* /home/deneme/emir-izi /home/deneme/.claude/deneme-izi; rm -rf /home/deneme/.terdesk/telegram${fake ? `; rm -f ${CLAUDE}` : ""}`);
check("sayfa hatası yok", problems.length === 0, problems.join(" | "));
finish();
