// Terminal, Sistem, Servisler, Paketler, Docker, dosya aktarımı, günlük ve kopan bağlantı.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attach, check, finish, login, ssh, step } from "./ortak.mjs";
const shots = process.argv[2];
const { page, problems } = await attach();
await login(page);
const win = (t) => page.locator("section.win", { has: page.locator("header h2", { hasText: t }) }).last();
const app = (n) => page.locator(`.task[title="${n}"]`).click();
const dialog = page.locator("dialog[open]");
const sudo = async () => {
  await page.waitForTimeout(700);
  if (await dialog.getByText("sudo parolası").isVisible()) {
    await dialog.locator("input").fill("terdesk-deneme");
    await dialog.getByRole("button", { name: "Yetki ver" }).click();
  }
};
const close = (w) => w.locator("header .x").click();
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(150)) if (await f()) return true; return false; };

await step("terminal", async () => {
  await app("Terminal");
  const w = win(/deneme@web-01|Terminal/);
  await w.locator(".xterm").click();
  await until(async () => (await w.locator(".xterm-rows").textContent()).includes("$"));
  await page.keyboard.type("echo toplam=$((40+2)) ğüş > /tmp/t; stty size >> /tmp/t; cat /tmp/t\n");
  check("terminalde komut çalışıyor", await until(() => ssh("cat /tmp/t 2>/dev/null || true").includes("toplam=42 ğüş")));
  const before = ssh("tail -1 /tmp/t").trim();
  await w.locator("header").dblclick({ position: { x: 300, y: 15 } });
  await page.waitForTimeout(500);
  await page.keyboard.type("stty size > /tmp/t2\n");
  await until(() => ssh("cat /tmp/t2 2>/dev/null || true") !== "");
  check("pencere büyüyünce terminal de büyüyor", ssh("cat /tmp/t2").trim() !== before, `${before} → ${ssh("cat /tmp/t2").trim()}`);
  await w.locator("header").dblclick({ position: { x: 300, y: 15 } });
  await page.screenshot({ path: `${shots}/8-terminal.png` });
  await page.keyboard.type("exit\n");
  await w.getByRole("button", { name: "Yeni oturum aç" }).waitFor();
  check("oturum kapanınca yenisi açılabiliyor", true);
  await close(w);
  ssh("rm -f /tmp/t /tmp/t2");
});

await step("sistem", async () => {
  ssh("(setsid sh -c 'exec -a terdesk-yuk sleep 999' >/dev/null 2>&1 &) ; (setsid su deneme -c 'exec sleep 888' >/dev/null 2>&1 &); sleep 0.3");
  await app("Sistem");
  const w = win("Sistem");
  await w.getByLabel("Süreçlerde ara").fill("sleep 888");
  const target = w.locator(".procs tbody tr", { hasText: "deneme" }).last();
  await target.waitFor();
  await target.click();
  await w.getByRole("button", { name: "Süreci kapat" }).click();
  await dialog.getByRole("button", { name: "Kapat", exact: true }).click();
  check("süreç kapatma", await until(() => ssh("pgrep -u deneme -f 'sleep 888' || true").trim() === ""));
  await w.getByLabel("Süreçlerde ara").fill("");
  await page.waitForTimeout(6500);
  await w.locator(".chart svg").first().hover({ position: { x: 150, y: 20 } });
  await page.screenshot({ path: `${shots}/9-sistem.png` });
  await close(w);
});

await step("servisler", async () => {
  await app("Servisler");
  const w = win("Servisler");
  await w.locator(".item", { hasText: "nginx" }).click();
  await w.getByRole("button", { name: "Durdur" }).click();
  check("durdurma komutu gösteriliyor", (await dialog.locator(".command").textContent()).includes("sudo systemctl stop -- nginx.service"));
  await dialog.getByRole("button", { name: "Durdur" }).click();
  await sudo();
  check("servis durduruldu", await until(() => ssh("systemctl is-active nginx || true").trim() === "inactive"));
  await w.getByRole("button", { name: "Başlat", exact: true }).click();
  check("servis başlatıldı", await until(() => ssh("systemctl is-active nginx || true").trim() === "active"));
  await w.getByLabel("Açılışta başlat").click();
  await dialog.getByRole("button", { name: "Açılıştan çıkar" }).click();
  check("açılıştan çıkarma", await until(() => ssh("systemctl is-enabled nginx || true").trim() === "disabled"));
  await w.getByLabel("Açılışta başlat").click();
  check("açılışa ekleme", await until(() => ssh("systemctl is-enabled nginx || true").trim() === "enabled"));
  if (await w.getByText("Tüm kayıtları").isVisible()) await w.getByText("Tüm kayıtları").click();
  check("servis kayıtları", await until(async () => /nginx/i.test(await w.locator(".log-view pre").textContent())));
  await w.locator(".item", { hasText: /^ssh/ }).click();
  await w.getByRole("button", { name: "Yeniden başlat" }).click();
  check("ssh için ayrıca uyarı var", (await dialog.textContent()).includes("uzaktan giremezsin"));
  await dialog.getByRole("button", { name: "Vazgeç" }).click();
  await page.screenshot({ path: `${shots}/10-servisler.png` });
  await close(w);
});

await step("paketler", async () => {
  await app("Paketler");
  const w = win("Paketler");
  await w.getByRole("tab", { name: "Yeni paket" }).click();
  await w.getByLabel("Paket ara").fill("sl");
  await w.getByRole("button", { name: "Ara", exact: true }).click();
  await w.locator(".item").first().waitFor();
  check("aranan ad en üstte", (await w.locator(".item b").first().textContent()) === "sl");
  await page.screenshot({ path: `${shots}/11-paketler.png` });
  await w.locator(".item").first().getByRole("button", { name: "Kur" }).click();
  const t = win("sl kuruluyor");
  const screen = () => t.locator(".xterm-rows").textContent();
  await until(async () => /password/i.test(await screen()));
  await page.keyboard.type("terdesk-deneme\n");
  if (await until(async () => /\[Y\/n\]|Tamamlandı/.test(await screen()), 6000) && /\[Y\/n\]/.test(await screen())) await page.keyboard.type("y\n");
  check("paket terminalde kuruldu", await until(() => ssh("dpkg -s sl 2>/dev/null | grep -c 'ok installed' || true").trim() === "1", 25000));
  await until(async () => (await screen()).includes("Tamamlandı"), 8000);
  await close(t);
  check("kurulan paket listede", await until(async () => (await w.locator(".item").first().textContent()).includes("Kurulu")));
  ssh("apt-get remove -y sl >/dev/null 2>&1");
  await close(w);
});

await step("docker", async () => {
  await app("Docker");
  const w = win("Docker");
  await w.getByText("Docker'ı kullanma yetkin yok").waitFor();
  await w.getByRole("button", { name: "Yönetici olarak aç" }).click();
  await sudo();
  await w.locator(".item", { hasText: "selam" }).click();
  check("kapsayıcı kayıtları", await until(async () => (await w.locator(".log-view pre").textContent()).includes("merhaba")));
  await page.screenshot({ path: `${shots}/12-docker.png` });
  await w.getByRole("button", { name: "Yeniden başlat" }).click();
  check("kapsayıcı yeniden başlıyor", await until(async () => (await w.locator(".log-view pre").textContent()).split("merhaba").length > 2, 25000));
  await close(w);
});

await step("aktarım", async () => {
  const file = join(tmpdir(), "terdesk büyük 'dosya'.bin");
  const data = randomBytes(24 * 1024 * 1024);
  writeFileSync(file, data);
  const sha = createHash("sha256").update(data).digest("hex");
  await page.locator('.task[title="Dosyalar"]').click();
  const w = win("Ev");
  await w.locator('.file-row[data-name="yedekler"]').dblclick();
  const y = win("yedekler");
  await y.locator('.file-row[data-name="veri.bin"]').waitFor();
  const box = await y.locator(".file-list").boundingBox();
  const drop = () => page.evaluate(([paths, x, yy]) => window.__olay["tauri://drag-drop"]({ payload: { paths, position: { x: x * devicePixelRatio, y: yy * devicePixelRatio } } }),
    [[file], box.x + box.width / 2, box.y + box.height - 30]);
  const remote = `/home/deneme/yedekler/terdesk büyük '\\''dosya'\\''.bin`;
  await drop();
  check("bırakılan dosya birebir yüklendi", await until(() => ssh(`sha256sum '${remote}' 2>/dev/null || true`).startsWith(sha), 30000));
  await y.getByText("terdesk büyük").waitFor();
  await drop();
  await dialog.getByText("zaten var").waitFor();
  await dialog.getByRole("button", { name: "Vazgeç" }).click();
  check("üzerine yazmadan önce soruyor", true);

  const down = join(tmpdir(), "terdesk-inen.bin");
  rmSync(down, { force: true });
  await page.evaluate((p) => (window.__sec.save = p), down);
  await y.getByText("terdesk büyük").click({ button: "right" });
  await page.getByRole("menuitem", { name: "İndir" }).click();
  await until(() => existsSync(down), 30000);
  check("indirilen dosya birebir aynı", createHash("sha256").update(readFileSync(down)).digest("hex") === sha);

  const tar = join(tmpdir(), "terdesk-inen.tar.gz");
  rmSync(tar, { force: true });
  await page.evaluate((p) => (window.__sec.save = p), tar);
  await y.getByRole("button", { name: "Üst klasör" }).click();
  await win("Ev").locator('.file-row[data-name="projeler"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Arşiv olarak indir" }).click();
  await until(() => existsSync(tar), 15000);
  check("klasör arşiv olarak indi", readFileSync(tar).subarray(0, 2).toString("hex") === "1f8b");

  // İptal: yarım dosya ne sunucuda ne burada kalmalı.
  const big = join(tmpdir(), "terdesk-iptal.bin");
  writeFileSync(big, Buffer.alloc(900 * 1024 * 1024));
  await page.evaluate(async ([p]) => {
    const sh = await import("/src/lib/shell.ts");
    const id = "iptal-deneme";
    const t = window.__TAURI_INTERNALS__;
    const session = window.__son ?? 0;
    window.__iptal = null;
    const all = Array.from({ length: 40 }, (_, i) => i + 1).reverse();
    for (const s of all) {
      const ok = await t.invoke("exec", { session: s, command: "true", sudo: false, stdin: null, timeoutSecs: 5 }).then(() => true, () => false);
      if (!ok) continue;
      t.invoke("upload", { session: s, id, localPath: p, command: sh.receive("/home/deneme/yedekler/iptal.bin", 900 * 1024 * 1024), sudo: false })
        .then(() => (window.__iptal = "bitti"), (e) => (window.__iptal = e.kind));
      setTimeout(() => t.invoke("cancel_transfer", { id }), 700);
      break;
    }
  }, [big]);
  const result = await until(() => page.evaluate(() => window.__iptal), 20000) && (await page.evaluate(() => window.__iptal));
  await page.waitForTimeout(1500);
  check("iptal edilen yükleme iz bırakmıyor", result === "cancelled" && !ssh("ls -a /home/deneme/yedekler").includes("iptal"), `${result}; ${ssh("ls -a /home/deneme/yedekler").trim().replaceAll("\n", " ")}`);
  for (const f of [file, down, tar, big]) rmSync(f, { force: true });
  ssh(`rm -f '${remote}'`);
  await close(win("Ev"));
});

await step("günlük", async () => {
  await app("Komut günlüğü");
  const w = win("Komut günlüğü");
  const text = await w.locator(".rows").textContent();
  check("günlükte komutlar var, parola yok", text.includes("find -H") && !text.includes("terdesk-deneme"));
  await page.screenshot({ path: `${shots}/13-gunluk.png` });
  await close(w);
});

await step("kopma", async () => {
  ssh("pkill -KILL -u deneme sshd || pkill -KILL -f 'sshd: deneme' || true");
  await page.getByText("Sunucuyla bağlantı koptu").waitFor();
  await page.screenshot({ path: `${shots}/14-kopma.png` });
  await page.getByRole("button", { name: "Yeniden bağlan" }).click();
  await page.locator(".offline").waitFor({ state: "detached" });
  await app("Dosyalar");
  await win("Ev").locator('.file-row[data-name="projeler"]').waitFor();
  check("kopan bağlantı yeniden kuruldu", true);
  await close(win("Ev"));
});
check("hata yok", problems.length === 0, problems.join(" ; "));
finish();
