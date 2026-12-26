// Tümünü güncelleme, yarım kurulum uyarısı ve sunucuyu gerçekten yeniden başlatma. Test sunucusu kapanıp açılır.
import { execFileSync } from "node:child_process";
import { attach, check, finish, login, ssh, step } from "./ortak.mjs";
const { page, problems } = await attach();
await login(page);
const win = (t) => page.locator("section.win", { has: page.locator("header h2", { hasText: t }) }).last();
const dialog = page.locator("dialog[open]");
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(300)) if (await f()) return true; return false; };
const w = win("Güncellemeler");
const open = async () => { await page.locator('.task[title="Güncellemeler"]').click(); await w.locator("h3").waitFor(); };

// Bekleyen güncelleme olsun diye iki paket eski sürüme alınır; Ubuntu'nun kendi güncelleyicisi araya girmesin.
ssh("systemctl stop apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service 2>/dev/null; dpkg --configure -a >/dev/null; rm -f /run/reboot-required*");
ssh("DEBIAN_FRONTEND=noninteractive apt-get install -y --allow-downgrades login=1:4.13+dfsg1-4ubuntu3 passwd=1:4.13+dfsg1-4ubuntu3 >/dev/null 2>&1");

await step("tümü", async () => {
  await open();
  // Başka bir kurulum sürüyormuş gibi kilit altı saniye tutulur.
  ssh(`systemd-run -q perl -e 'open(F, "+<", "/var/lib/dpkg/lock-frontend"); my $p = pack("s s x4 q q i x4", 1, 0, 0, 0, 0); fcntl(F, 6, $p) or die; sleep 9'`);
  await w.getByRole("button", { name: "Tümünü güncelle" }).click();
  const t = win("Sistem güncelleniyor");
  const text = () => t.locator(".xterm-rows").textContent();
  await until(async () => /password/i.test(await text()));
  await page.keyboard.type("terdesk-deneme\n");
  check("kilit varken bekliyor", await until(async () => /Waiting for cache lock/i.test(await text()), 6000));
  await until(async () => /\[Y\/n\]/.test(await text()), 15000);
  await page.keyboard.type("y\n");
  check("hepsi güncellendi", await until(async () => /Tamamlandı/.test(await text()), 60000) && !ssh("apt list --upgradable 2>/dev/null").includes("upgradable from"));
  await t.locator("header .x").click();
  check("pencere güncel diyor", await until(async () => (await w.textContent()).includes("Her şey güncel")));
  await w.locator("header .x").click();
});

await step("yarım", async () => {
  ssh("sed -i '/^Package: less$/,/^$/s/^Status: .*/Status: install ok half-configured/' /var/lib/dpkg/status");
  await open();
  await w.getByRole("button", { name: "Tamamla" }).click();
  const t = win("Yarım kurulum tamamlanıyor");
  await until(async () => /password/i.test(await t.locator(".xterm-rows").textContent()));
  await page.keyboard.type("terdesk-deneme\n");
  check("yarım kurulum tamamlandı", await until(() => ssh("dpkg --audit").trim() === "", 15000));
  await t.locator("header .x").click();
  check("uyarı kalktı", await until(async () => !(await w.textContent()).includes("Yarıda kalmış")));
  await w.locator("header .x").click();
});

await step("yeniden başlatma", async () => {
  await open();
  await w.getByRole("button", { name: "Yeniden başlat" }).click();
  await dialog.getByRole("button", { name: "Yeniden başlat" }).click();
  await page.waitForTimeout(700);
  if (await dialog.getByText("sudo parolası").isVisible()) {
    await dialog.locator("input").fill("terdesk-deneme");
    await dialog.getByRole("button", { name: "Yetki ver" }).click();
  }
  const state = () => execFileSync("docker", ["inspect", "-f", "{{.State.Running}}", "terdesk-test"], { encoding: "utf8" }).trim();
  check("sunucu kapandı", await until(() => state() === "false", 30000));
  await page.getByText("Sunucuyla bağlantı koptu").waitFor({ timeout: 20000 });
  check("kopma bildiriliyor", true);
  // Kapsayıcıdaki systemd kendini yeniden açamaz; gerçek sunucunun açılışı burada taklit edilir.
  execFileSync("docker", ["start", "terdesk-test"]);
  await until(() => { try { return ssh("systemctl is-active ssh").trim() === "active"; } catch { return false; } }, 15000);
  await page.getByRole("button", { name: "Yeniden bağlan" }).click();
  await page.locator(".offline").waitFor({ state: "detached", timeout: 15000 });
  check("açılınca yeniden bağlanıldı", true);
});
const real = problems.filter((p) => !/disconnected/i.test(p));
check("hata yok", real.length === 0, real.join(" ; "));
finish();
