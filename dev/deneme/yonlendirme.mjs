// Yönlendirme penceresi, gerçek Nginx ve gerçek kapsayıcılarla. Let's Encrypt'e gidilmez: certbot'un yerine, doğrulama
// dosyasını Nginx üzerinden gerçekten okutan ve kendi imzalı sertifika üreten bir betik konur.
// Kullanım: node dev/deneme/yonlendirme.mjs <görüntü klasörü> [adım,adım]
// Deneme sunucusunda docker.io, haproxy, curl, openssl ve busybox-static kurulu olmalı. Docker orada swarm'a geçirilir.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { attach, BOX, check, finish, login, ssh, step } from "./ortak.mjs";

const shots = process.argv[2] ?? "dev/deneme/goruntuler";
mkdirSync(shots, { recursive: true });
const feed = (path, text, mode = "644") => execFileSync("docker", ["exec", "-i", BOX, "sh", "-c", `cat > '${path}' && chmod ${mode} '${path}'`], { input: text });
const quiet = (c) => { try { return ssh(c); } catch { return ""; } };

feed("/usr/bin/certbot", `#!/bin/sh
echo "$@" >> /tmp/certbot.log
[ "$1" = delete ] && { while [ "$1" != --cert-name ]; do shift; done; rm -rf "/etc/letsencrypt/live/$2"; exit 0; }
[ -e /tmp/certbot-boz ] && { echo "Some challenges have failed." >&2; exit 1; }
ds=; while [ $# -gt 0 ]; do case "$1" in --cert-name) n=$2; shift;; -d) ds="$ds $2"; shift;; -w) w=$2; shift;; esac; shift; done
mkdir -p "$w/.well-known/acme-challenge" "/etc/letsencrypt/live/$n"
echo tamam > "$w/.well-known/acme-challenge/deneme"
for d in $ds; do [ "$(curl -s --resolve "$d:80:127.0.0.1" "http://$d/.well-known/acme-challenge/deneme")" = tamam ] || { echo "Some challenges have failed: $d" >&2; exit 1; }; done
openssl req -x509 -newkey rsa:2048 -nodes -days 90 -subj "/CN=$n" -keyout "/etc/letsencrypt/live/$n/privkey.pem" -out "/etc/letsencrypt/live/$n/fullchain.pem" 2>/dev/null
`, "755");
const ELLE = `# elle yazdım
server {
    listen 80;
    server_name elle.test;
    location / {
        proxy_pass http://127.0.0.1:8081; # panel
    }
    location /api/ { proxy_pass http://127.0.0.1:5000/v1/; }
}
`;
quiet("systemctl start docker; rm -f /etc/nginx/sites-enabled/zz-terdesk-* /etc/nginx/conf.d/00-terdesk.conf /etc/nginx/conf.d/bozuk.conf /etc/logrotate.d/terdesk-nginx /var/log/terdesk-nginx.log /tmp/certbot*; rm -rf /etc/letsencrypt/live; docker rm -f site panel icerde 2>/dev/null");
feed("/etc/nginx/sites-enabled/elle", ELLE);
ssh(`mkdir -p /tmp/k/bin && cp /bin/busybox /tmp/k/bin/ && (docker image inspect kutu >/dev/null 2>&1 || tar -C /tmp/k -c . | docker import - kutu >/dev/null);
for k in "site 3000" "panel 8081"; do set -- $k; docker run -d --name $1 -p $2:80 kutu /bin/busybox sh -c "mkdir -p /w && echo $1 > /w/index.html && exec /bin/busybox httpd -f -p 80 -h /w" >/dev/null; done;
docker run -d --name icerde --expose 9000 kutu /bin/busybox sleep 100000 >/dev/null; docker stop -t 0 panel >/dev/null;
systemctl reset-failed deneme-api 2>/dev/null; systemctl is-active -q deneme-api || systemd-run --unit deneme-api sh -c 'mkdir -p /srv/api && echo program > /srv/api/index.html && exec busybox httpd -f -p 5000 -h /srv/api' 2>/dev/null; systemctl reload nginx`);
feed("/etc/haproxy/haproxy.cfg", `global
    stats socket /run/haproxy/admin.sock mode 660 level admin
    user haproxy
    group haproxy
    daemon
defaults
    mode http
    timeout connect 5s
    timeout client 30s
    timeout server 30s
frontend dis
    bind *:8443
    acl magaza hdr(host) -i magaza.test www.magaza.test
    acl api path_beg /api
    use_backend api if magaza api
    use_backend web if magaza
    default_backend nginxe
backend web
    server w1 127.0.0.1:8085 check
backend api
    server a1 127.0.0.1:3000 check
    server a2 127.0.0.1:3999 check
backend nginxe
    server n 127.0.0.1:80 check
listen veritabani
    mode tcp
    bind *:15432
    server db 10.9.9.9:5432 check
`);
ssh(`systemctl restart haproxy; docker info --format '{{.Swarm.LocalNodeState}}' | grep -q ^active || docker swarm init >/dev/null;
docker service rm magaza_web >/dev/null 2>&1; docker service create -q --detach --name magaza_web --label com.docker.stack.namespace=magaza --replicas 3 -p 8085:80 kutu:latest /bin/busybox sh -c 'mkdir -p /w && echo magaza > /w/index.html && exec /bin/busybox httpd -f -p 80 -h /w' >/dev/null`);
for (let i = 0; i < 40 && quiet("docker service ls --filter name=magaza_web --format '{{.Replicas}}'").trim() !== "3/3"; i++) await new Promise((r) => setTimeout(r, 500));

const { browser, page, problems } = await attach();
await login(page);
const w = page.locator("section.win", { has: page.locator("header h2", { hasText: "Yönlendirme" }) }).last();
const dialog = page.locator("dialog[open]");
const button = (name, exact = true) => w.getByRole("button", { name, exact });
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(150)) if (await f()) return true; return false; };
const site = (name) => w.locator(".route-site", { hasText: name });
const node = (name) => w.locator(".route-node", { hasText: name });
const get = (name) => quiet(`curl -s --max-time 5 --resolve ${name}:80:127.0.0.1 http://${name}/`).trim();
const secure = (name) => quiet(`curl -sk --max-time 5 --resolve ${name}:443:127.0.0.1 https://${name}/`).trim();
const status = (name) => quiet(`curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 5 --resolve ${name}:80:127.0.0.1 http://${name}/a?b=1`).trim();
const file = (name) => `/etc/nginx/sites-enabled/zz-terdesk-${name}.conf`;
const confs = () => ssh("cat /etc/nginx/sites-enabled/* /etc/nginx/conf.d/* 2>/dev/null | md5sum");
const shot = (name) => page.screenshot({ path: `${shots}/y-${name}.png` });
const settled = () => until(async () => (await w.locator(".route-stage").isVisible()) || (await button("Haritaya dön").isVisible()), 60000);
/** Alan adı formunu doldurur ve onay ekranına gelir. */
const fill = async ({ name, port, https = false, www = false }) => {
  await button("Alan adı bağla").click();
  await w.getByLabel("Alan adı", { exact: true }).fill(name);
  if (port) await w.getByLabel("Ziyaretçileri nereye gitsin?").selectOption(String(port));
  await w.getByLabel(/HTTPS kullan/).setChecked(https);
  if (www) await w.getByLabel(/için de yanıt ver/).check();
  await button("Devam").click();
};

await page.locator('.task[title="Yönlendirme"]').click();
await dialog.getByText("sudo parolası").waitFor();
await dialog.locator("input").fill("terdesk-deneme");
await dialog.getByRole("button", { name: "Yetki ver" }).click();
await w.locator(".route-stage").waitFor();

await step("harita", async () => {
  check("elle yazılmış site ve varsayılan site görünüyor", (await site("elle.test").isVisible()) && (await site("Diğer adresler").last().isVisible()));
  check("durmuş kapsayıcı kapalı olarak işaretli", (await node("panel").textContent()).includes("kapalı") && (await node("panel").getAttribute("class")).includes("down"));
  check("alt yol ayrı hedefe gidiyor", (await site("elle.test").textContent()).includes("/api/") && (await node("busybox").isVisible()));
  await shot("1-harita");
});

await step("zincir", async () => {
  const gates = await w.locator(".route-gate").evaluateAll((all) => all.map((g) => [g.textContent, Number(/translate\(([\d.]+)/.exec(g.style.transform)?.[1] ?? 0)]));
  const at = (name) => gates.find(([text]) => text.startsWith(name));
  check("HAProxy, Nginx ve Swarm ayrı katmanlar", Boolean(at("HAProxy") && at("Nginx") && at("Docker Swarm")), gates.map(([text]) => text.slice(0, 12)).join(" / "));
  check("Nginx, HAProxy'nin bir basamak içinde", at("Nginx")?.[1] > at("HAProxy")?.[1], `${at("HAProxy")?.[1]} < ${at("Nginx")?.[1]}`);
  check("Swarm servisi kopyalarıyla görünüyor", (await node("magaza_web").textContent()).includes("3 kopya çalışıyor"), await node("magaza_web").textContent());
  check("yanıt vermeyen arka uç işaretli", await until(async () => (await node("10.9.9.9").textContent()).includes("yanıt vermiyor"), 20000));
  const ask = w.locator(".route-ask input"), said = w.locator(".route-detail");
  const steps = async (text) => { await ask.fill(text); await w.locator(".route-steps").waitFor(); await page.waitForTimeout(300); return said.textContent(); };
  const chain = await steps("baska.test:8443");
  check("adres HAProxy'den Nginx'e izleniyor", chain.indexOf("HAProxy") > 0 && chain.indexOf("Nginx") > chain.indexOf("HAProxy") && chain.includes("/var/www/html"), chain);
  const shop = await steps("magaza.test:8443/sepet");
  check("adres Swarm servisine varıyor", shop.includes("magaza_web") && quiet("curl -s -H 'Host: magaza.test' http://127.0.0.1:8443/").trim() === "magaza", shop);
  await shot("7-zincir");
  await ask.fill("zzz");
  check("bulunmayan yazı söyleniyor", await until(() => w.getByText("Burada zzz adında bir şey yok").isVisible(), 3000), await w.locator(".routes-body").textContent());
  await ask.fill("");
});

await step("bağlama", async () => {
  const before = confs();
  await fill({ name: "https://Yeni.test/sayfa", port: 3000, www: true });
  await w.getByText("çalışacakları onayla").waitFor();
  const seen = await w.locator(".wizard-body").textContent();
  check("DNS uyarısı ve yazılacak dosya onayda görünüyor", seen.includes("yeni.test için henüz DNS kaydı yok") && seen.includes("proxy_pass http://127.0.0.1:3000"));
  check("onaydan önce hiçbir ayar değişmedi", confs() === before);
  await shot("2-onay");
  await button("Onayla ve uygula").click();
  await settled();
  check("site haritada", await until(() => site("yeni.test").isVisible()));
  check("istek kapsayıcıya gidiyor", get("yeni.test") === "site" && get("www.yeni.test") === "site", get("yeni.test"));
  check("elle yazılmış dosya aynı", ssh("cat /etc/nginx/sites-enabled/elle") === ELLE);
  check("tanınmayan adresi hâlâ varsayılan site karşılıyor", get("bilinmeyen.test").includes("Welcome to nginx"));
});

await step("canlı trafik", async () => {
  quiet("for i in $(seq 12); do curl -s -o /dev/null -H 'Host: yeni.test' http://127.0.0.1/; done");
  check("istek sayısı haritada", await until(async () => /1[0-9] istek\/dk/.test(await site("yeni.test").textContent()), 12000), await site("yeni.test").textContent());
  check("akan çizgi var", await until(async () => (await w.locator(".wire.flow").count()) >= 2, 5000), await w.locator(".wire.flow").count());
  quiet("for i in 1 2 3; do curl -s -o /dev/null -H 'Host: elle.test' http://127.0.0.1/; done");
  check("sunucu hatası sayılıyor", await until(async () => (await site("elle.test").textContent()).includes("3 hata"), 12000));
  // Son sütun isteği yanıtlayan hedeftir, ziyaretçi değil.
  check("kayıtta yalnızca zaman, durum, site ve hedef var", ssh("cat /var/log/terdesk-nginx.log").trim().split("\n").every((l) => /^[\d.]+ \d{3} \S+ (-|127\.0\.0\.1:(3000|5000|8081))$/.test(l)), ssh("tail -1 /var/log/terdesk-nginx.log").trim());
  check("kayıt döndürme ayarı geçerli", !/error/i.test(ssh("logrotate -d /etc/logrotate.d/terdesk-nginx 2>&1")));
  await site("yeni.test").click();
  await shot("3-trafik");
});

await step("HTTPS", async () => {
  await fill({ name: "guvenli.test", port: 3000, https: true });
  await button("Onayla ve uygula").click();
  await settled();
  check("HTTPS çalışıyor", secure("guvenli.test") === "site");
  check("şifresiz istek HTTPS'e yönleniyor", status("guvenli.test") === "301 https://guvenli.test/a?b=1", status("guvenli.test"));
  check("sertifika süresi görünüyor", (await site("guvenli.test").click(), await until(async () => /sertifika 8[89] gün geçerli/.test(await w.locator(".route-detail").textContent()))));
  await shot("4-https");
  await w.locator(".route-detail").getByRole("button", { name: "Değiştir" }).click();
  await w.getByLabel("Ziyaretçileri nereye gitsin?").selectOption("5000");
  await button("Devam").click();
  await button("Onayla ve uygula").click();
  await settled();
  check("hedef değişti, sertifika yeniden istenmedi", secure("guvenli.test") === "program" && ssh("grep -c certonly /tmp/certbot.log").trim() === "1");
});

await step("sertifika hatası", async () => {
  ssh("touch /tmp/certbot-boz");
  await fill({ name: "olmaz.test", port: 3000, https: true });
  await button("Onayla ve uygula").click();
  await settled();
  check("hata anlatılıyor, site şifresiz açık", (await w.locator(".wizard-body").textContent()).includes("Site HTTPS olmadan açık") && get("olmaz.test") === "site");
  await shot("5-sertifika-hatasi");
  ssh("rm /tmp/certbot-boz");
  await button("Haritaya dön").click();
});

await step("elle yazılmış", async () => {
  await site("elle.test").click();
  const d = w.locator(".route-detail");
  check("elle yazılmış site kaldırılamaz", !(await d.getByRole("button", { name: /bağlantısını kes/ }).isVisible()) && (await d.textContent()).includes("Elle yazılmış"));
  await d.getByRole("button", { name: "Başka yere gönder" }).first().click();
  await d.getByLabel("Ziyaretçileri nereye gitsin?").selectOption("3000");
  await d.getByRole("button", { name: "Devam" }).click();
  await button("Onayla ve uygula").click();
  await settled();
  check("yalnızca hedef değişti", ssh("cat /etc/nginx/sites-enabled/elle") === ELLE.replace("127.0.0.1:8081", "127.0.0.1:3000") && get("elle.test") === "site");
});

await step("korumalar", async () => {
  await fill({ name: "elle.test", port: 3000 });
  check("kullanılan alan adı reddediliyor", (await w.getByRole("alert").textContent()).includes("zaten yanıt veriyor"));
  await w.getByLabel("Alan adı", { exact: true }).fill("a b;rm");
  await button("Devam").click();
  check("geçersiz ad reddediliyor", (await w.getByRole("alert").textContent()).includes("Bir alan adı yaz"));
  await button("Vazgeç").click();
  // Onay ekranı açıkken ayar başkası tarafından bozulursa: hata verir, yazdığını geri alır.
  await fill({ name: "bozuk.test", port: 3000 });
  await w.getByText("çalışacakları onayla").waitFor();
  feed("/etc/nginx/conf.d/bozuk.conf", "bu bir ayar degil;\n");
  await button("Onayla ve uygula").click();
  await settled();
  check("hatada dosya geri alındı, siteler açık", quiet(`ls ${file("bozuk.test")}`) === "" && get("yeni.test") === "site" && (await w.locator(".wizard-body").textContent()).includes("Önceki ayar geri kondu"));
  await button("Haritaya dön").click();
  check("bozuk ayar anlatılıyor", await until(() => w.getByText("Nginx'in ayarlarında hata var").isVisible()));
  await shot("6-bozuk");
  ssh("rm /etc/nginx/conf.d/bozuk.conf");
  await button("Yeniden dene").click();
  await w.locator(".route-stage").waitFor();
});

await step("kesme", async () => {
  for (const name of ["yeni.test", "guvenli.test"]) {
    await site(name).click();
    await button(`${name} bağlantısını kes`).click();
    await button("Onayla ve uygula").click();
    await settled();
  }
  check("dosyalar ve sertifika silindi", quiet(`ls ${file("yeni.test")} ${file("guvenli.test")} /etc/letsencrypt/live/guvenli.test`) === "" && get("yeni.test").includes("Welcome to nginx"));
  check("diğer siteler çalışıyor", get("elle.test") === "site" && ssh("systemctl is-active nginx").trim() === "active");
});

await step("kapsayıcıdan bağlama", async () => {
  await page.locator('.task[title="Docker"]').click();
  const d = page.locator("section.win", { has: page.locator("header h2", { hasText: "Docker" }) });
  await until(async () => { const b = d.getByRole("button", { name: "Yönetici olarak aç" }); if (await b.isVisible()) await b.click(); return d.locator(".item", { hasText: "site" }).first().isVisible(); });
  await d.locator(".item", { hasText: "site" }).first().click();
  await d.getByRole("button", { name: "Alan adı bağla" }).click();
  check("form kapsayıcı seçili açılıyor", await until(async () => (await w.getByLabel("Ziyaretçileri nereye gitsin?").inputValue().catch(() => "")) === "3000"));
});

check("sayfada hata yok", problems.length === 0, problems.join(" | ").slice(0, 400));
await browser.close();
finish();
