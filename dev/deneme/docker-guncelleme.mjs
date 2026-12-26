// Docker sekmeleri ve Linux güncellemeleri, gerçek komutlarla.
import { attach, check, finish, login, ssh, step } from "./ortak.mjs";
const shots = process.argv[2];
const { page, problems } = await attach();
await login(page);
const win = (t) => page.locator("section.win", { has: page.locator("header h2", { hasText: t }) }).last();
const app = (n) => page.locator(`.task[title="${n}"]`).click();
const dialog = page.locator("dialog[open]");
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await f()) return true; return false; };
const typeSudo = async (t) => {
  await until(async () => /password/i.test(await t.locator(".xterm-rows").textContent()), 8000);
  await page.keyboard.type("terdesk-deneme\n");
};
const done = (t, ms) => until(async () => /Tamamlandı/.test(await t.locator(".xterm-rows").textContent()), ms);
const unlock = async () => {
  await page.getByRole("button", { name: /Yönetici yetkisi kapalı/ }).click();
  await dialog.locator("input").fill("terdesk-deneme");
  await dialog.getByRole("button", { name: "Yetki ver" }).click();
  await page.locator(".lock.on").waitFor();
};
await unlock();

await step("docker", async () => {
  await app("Docker");
  const w = win("Docker");
  await w.getByRole("button", { name: "Yönetici olarak aç" }).click();
  await w.locator(".item", { hasText: "selam" }).click();
  check("kapsayıcının işlemci ve belleği görünüyor", await until(async () => /Bellek [\d,]+ [KMG]?B/.test(await w.locator(".split-detail .tags").textContent()), 12000));
  await page.screenshot({ path: `${shots}/20-kapsayici.png` });

  await w.getByRole("tab", { name: "İmajlar" }).click();
  await w.locator(".item", { hasText: "busybox" }).click();
  check("çalışan imaj işaretli", (await w.locator(".split-list .item", { hasText: "busybox" }).textContent()).includes("Çalışıyor: selam"));
  check("kullanılan imaj silinemiyor", await w.locator(".split-detail").getByRole("button", { name: "Sil", exact: true }).isDisabled());

  await w.getByLabel("İndirilecek imaj").fill("hello-world; id");
  await w.getByRole("button", { name: "İndir", exact: true }).click();
  await page.getByText("geçerli bir imaj adı değil").waitFor();
  check("geçersiz imaj adı çalıştırılmıyor", true);
  await w.getByLabel("İndirilecek imaj").fill("hello-world:latest");
  await w.getByRole("button", { name: "İndir", exact: true }).click();
  const t = win("hello-world:latest indiriliyor");
  await typeSudo(t);
  check("imaj terminalde indi", await done(t, 25000) && ssh("docker images -q hello-world").trim() !== "");
  await t.locator("header .x").click();
  await w.locator(".split-list .item", { hasText: "hello-world" }).waitFor();

  await w.locator(".split-list .item", { hasText: "busybox" }).click();
  await w.getByRole("button", { name: "Kapsayıcı başlat" }).click();
  await w.getByLabel("Ad", { exact: true }).fill("deneme-web");
  await w.getByLabel("Kapılar").fill("80 80");
  await w.getByRole("button", { name: "Başlat", exact: true }).click();
  await w.getByText("kapı olarak okunamadı").waitFor();
  await w.getByLabel("Kapılar").fill("127.0.0.1:8088:80");
  await w.getByLabel("Ortam değişkenleri").fill("NOT=iki kelime $HOME");
  await w.getByLabel("Birimler").fill("deneme-birim:/data");
  await page.screenshot({ path: `${shots}/21-imaj.png` });
  await w.getByRole("button", { name: "Başlat", exact: true }).click();
  await w.locator(".split-detail h3", { hasText: "deneme-web" }).waitFor({ timeout: 15000 });
  const made = ssh(`docker inspect --format '{{json .Config.Env}} {{json .HostConfig.PortBindings}} {{.HostConfig.RestartPolicy.Name}}' deneme-web`);
  check("imajdan kapsayıcı başladı, ayarlar birebir", made.includes("NOT=iki kelime $HOME") && made.includes('"HostIp":"127.0.0.1","HostPort":"8088"') && made.includes("unless-stopped"), made.trim());

  await w.getByRole("tab", { name: "Birimler" }).click();
  const vol = w.locator(".item", { hasText: "deneme-birim" });
  check("birimi kimin kullandığı görünüyor", await until(async () => (await vol.textContent()).includes("Kullanan: deneme-web")));
  check("kullanılan birim silinemiyor", await vol.getByRole("button", { name: /birimini sil/ }).isDisabled());
  await page.screenshot({ path: `${shots}/22-birim.png` });
  await w.locator(".item", { hasText: "deneme-veri" }).getByRole("button", { name: /birimini sil/ }).click();
  const erase = dialog.getByRole("button", { name: "Kalıcı olarak sil" });
  check("birim adı yazılmadan silinmiyor", await erase.isDisabled());
  await dialog.locator("input").fill("deneme-veri");
  await erase.click();
  check("birim silindi", await until(() => !ssh("docker volume ls -q").includes("deneme-veri")));

  ssh("docker network create deneme-ag >/dev/null; docker stop -t 1 deneme-web >/dev/null");
  await w.getByRole("tab", { name: "Ağlar" }).click();
  await w.locator(".item", { hasText: "deneme-ag" }).getByRole("button").click();
  await dialog.getByRole("button", { name: "Sil" }).click();
  check("ağ silindi", await until(() => !ssh("docker network ls --format '{{.Name}}'").includes("deneme-ag")));

  await w.getByRole("tab", { name: "Temizlik" }).click();
  await until(async () => (await w.locator(".cleanup .item", { hasText: "Kapsayıcılar" }).textContent()).includes("1 tanesi kapalı"));
  await page.screenshot({ path: `${shots}/23-temizlik.png` });
  await w.getByRole("button", { name: "Kapalıları sil" }).click();
  check("silinecekler adıyla sayılıyor", (await dialog.textContent()).includes("deneme-web"));
  await dialog.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  check("kapalı kapsayıcı temizlendi, çalışan duruyor", await until(() => ssh("docker ps -a --format '{{.Names}}'").trim() === "selam"));
  await until(async () => !(await w.getByRole("button", { name: "Kullanılmayanları sil" }).isDisabled()));
  await w.getByRole("button", { name: "Kullanılmayanları sil" }).click();
  await dialog.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  check("kullanılmayan imaj temizlendi, kullanılan duruyor", await until(() => { const i = ssh("docker images --format '{{.Repository}}'"); return !i.includes("hello-world") && i.includes("busybox"); }));
  ssh("docker volume rm deneme-birim >/dev/null; docker volume create deneme-veri >/dev/null");
  await w.locator("header .x").click();
});

await step("güncelleme", async () => {
  const badge = page.locator('.task[title="Güncellemeler"] .badge');
  await badge.waitFor({ timeout: 15000 });
  const real = Number(ssh("apt-get -s upgrade --with-new-pkgs | grep -c '^Inst .* \\['").trim());
  check("rozet gerçek sayıyı gösteriyor", Number(await badge.textContent()) === real, `${await badge.textContent()} / ${real}`);
  await app("Güncellemeler");
  const w = win("Güncellemeler");
  await w.locator(".item").first().waitFor();
  await page.screenshot({ path: `${shots}/24-guncelleme.png` });

  await w.locator("header").getByRole("button", { name: "Denetle" }).click();
  let t = win("Güncellemeler denetleniyor");
  await typeSudo(t);
  check("liste yenilendi", await done(t, 30000));
  await t.locator("header .x").click();
  check("yenilenme zamanı görünüyor", await until(async () => (await w.locator("header").last().textContent()).includes("az önce yenilendi")));

  const name = await w.locator(".item b").first().evaluate((b) => b.firstChild.textContent);
  await w.locator(".item").first().getByRole("button", { name: "Güncelle" }).click();
  t = win(`${name} güncelleniyor`);
  await typeSudo(t);
  await until(async () => /\[Y\/n\]|Tamamlandı/.test(await t.locator(".xterm-rows").textContent()), 6000);
  if (/\[Y\/n\]/.test(await t.locator(".xterm-rows").textContent())) await page.keyboard.type("y\n");
  check("tek paket güncellendi", await done(t, 40000) && !ssh("apt list --upgradable 2>/dev/null").includes(`${name}/`), name);
  await t.locator("header .x").click();
  check("rozet kendiliğinden azaldı", await until(async () => real === 1 ? (await badge.count()) === 0 : Number(await badge.textContent()) < real));

  ssh("mv /etc/apt/apt.conf.d/docker-disable-periodic-update /root/");
  const auto = w.locator("footer > div", { hasText: "Otomatik güvenlik" });
  ssh(`printf 'APT::Periodic::Unattended-Upgrade "0";\\n' > /etc/apt/apt.conf.d/20auto-upgrades`);
  await w.locator("header .x").click();
  await app("Güncellemeler");
  await auto.getByRole("button", { name: "Aç" }).click();
  await dialog.getByRole("button", { name: "Aç" }).click();
  check("otomatik güncelleme açıldı", await until(() => ssh("apt-config dump APT::Periodic::Unattended-Upgrade").includes('"1"')) && await until(async () => (await auto.textContent()).includes("her gün")));
  await w.locator("footer > div", { hasText: "Ubuntu 24.04" }).getByRole("button", { name: "Denetle" }).click();
  await w.getByText("Ubuntu 26.04").waitFor({ timeout: 30000 });
  await w.getByRole("button", { name: "Yükselt" }).click();
  check("sürüm yükseltme ad yazılmadan başlamıyor", await dialog.getByRole("button", { name: "Yükseltmeyi başlat" }).isDisabled());
  await dialog.getByRole("button", { name: "Vazgeç" }).click();

  ssh("touch /run/reboot-required; echo linux-image-6.8.0-90-generic > /run/reboot-required.pkgs");
  await w.locator("header .x").click();
  await app("Güncellemeler");
  await w.locator(".banner").waitFor();
  await page.screenshot({ path: `${shots}/25-yeniden.png` });
});
check("hata yok", problems.length === 0, problems.join(" ; "));
finish();
