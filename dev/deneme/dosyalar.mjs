// Dosyalar + Düzenleyici: her adım arayüzden yapılır, sonucu sunucuda ayrıca denetlenir.
import { attach, check, finish, login, ssh, step as tryAll } from "./ortak.mjs";
const shots = process.argv[2];
const { page, problems } = await attach();

ssh("cd /home/deneme && rm -rf projeler/site/arşiv && chmod 664 projeler/site/README.md && printf 'satır bir\\r\\nsatır iki\\r\\n' > 'Belgeler ve notlar/windows satırları.txt'");
await login(page);
const win = (t) => page.locator("section.win", { has: page.locator("header h2", { hasText: t }) }).last();
const row = (w, n) => w.locator(`.file-row[data-name="${n}"]`);
const dialog = page.locator("dialog[open]");

await tryAll("dosya işlemleri", async () => {
  await page.locator(".desk-icon", { hasText: "projeler" }).dblclick();
  let w = win("projeler");
  await row(w, "site").dblclick();
  w = win("site");
  await row(w, "yayinla.sh").waitFor();
  check("çalıştırılabilir izinler görünüyor", (await row(w, "yayinla.sh").textContent()).includes("rwx"));
  check("şeritte gerçek komut var", (await w.locator(".strip-line code").textContent()).includes("find -H /home/deneme/projeler/site/"));
  await page.screenshot({ path: `${shots}/4-dosyalar.png` });

  const tuhaf = "yeni 'klasör' $(id)";
  await w.getByRole("button", { name: "Yeni klasör" }).click();
  await dialog.locator("input").fill(tuhaf);
  await dialog.getByRole("button", { name: "Oluştur" }).click();
  await w.getByText(tuhaf).waitFor();
  check("tırnaklı ad sunucuda birebir oluştu", ssh("ls /home/deneme/projeler/site").includes(tuhaf));

  await w.getByText(tuhaf).click();
  await w.locator(".file-list").press("F2");
  await dialog.locator("input").fill("arşiv");
  await dialog.getByRole("button", { name: "Yeniden adlandır" }).click();
  await row(w, "arşiv").waitFor();
  check("yeniden adlandırma", ssh("ls /home/deneme/projeler/site").includes("arşiv"));

  await row(w, "README.md").click();
  await w.locator(".file-list").press("Control+c");
  await w.locator(".file-list").press("Control+v");
  await row(w, "README (kopya).md").waitFor();
  check("kopya içeriği aynı", ssh("cd /home/deneme/projeler/site && cmp README.md 'README (kopya).md' && echo ayni").trim() === "ayni");

  await row(w, "README (kopya).md").click();
  await w.locator(".file-list").press("Control+x");
  await row(w, "arşiv").dblclick();
  w = win("arşiv");
  await w.getByText("Bu klasör boş").waitFor();
  await w.locator(".file-list").press("Control+v");
  await row(w, "README (kopya).md").waitFor();
  check("taşıma", ssh("ls /home/deneme/projeler/site/arşiv").trim() === "README (kopya).md");
  await w.getByRole("button", { name: "Üst klasör" }).click();
  w = win("site");

  await row(w, "arşiv").click();
  await w.locator(".file-list").press("Delete");
  check("silmeden önce komut gösteriliyor", (await dialog.locator(".command").textContent()).includes("rm -r -- '/home/deneme/projeler/site/arşiv'"));
  await page.screenshot({ path: `${shots}/5-sil.png` });
  await dialog.getByRole("button", { name: "Vazgeç" }).click();
  check("vazgeçince silinmiyor", ssh("ls /home/deneme/projeler/site").includes("arşiv"));
  await w.locator(".file-list").press("Delete");
  await dialog.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  await row(w, "arşiv").waitFor({ state: "detached" });
  check("silme", !ssh("ls /home/deneme/projeler/site").includes("arşiv"));

  await row(w, "README.md").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Özellikler" }).click();
  await dialog.getByLabel("Herkes, Okuma").uncheck();
  await page.screenshot({ path: `${shots}/6-ozellikler.png` });
  await dialog.getByRole("button", { name: "Kaydet" }).click();
  await dialog.waitFor({ state: "detached" });
  check("izin değiştirme", ssh("stat -c %a /home/deneme/projeler/site/README.md").trim() === "660" || ssh("stat -c %a /home/deneme/projeler/site/README.md").trim() === "640", ssh("stat -c %a /home/deneme/projeler/site/README.md").trim());
});

await tryAll("düzenleyici", async () => {
  await row(win("site"), "README.md").dblclick();
  const e = win("README.md");
  await e.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Yeni satır: ğüşiöç");
  check("kaydedilmemiş işareti", (await e.locator("header h2").textContent()).startsWith("●"));
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => ![...document.querySelectorAll(".win header h2")].some((h) => h.textContent.startsWith("●")));
  check("kaydetme", ssh("cat /home/deneme/projeler/site/README.md").endsWith("Yeni satır: ğüşiöç"));
  check("kaydetme izinleri koruyor", ["640", "660"].includes(ssh("stat -c %a /home/deneme/projeler/site/README.md").trim()));

  ssh("echo baskasi >> /home/deneme/projeler/site/README.md");
  await e.locator(".cm-content").click();
  await page.keyboard.type("x");
  await page.keyboard.press("Control+s");
  await dialog.getByText("Dosya sunucuda değişmiş").waitFor();
  await dialog.getByRole("button", { name: "Vazgeç" }).click();
  check("başkasının değişikliği ezilmiyor", ssh("cat /home/deneme/projeler/site/README.md").includes("baskasi"));
  await e.getByRole("button", { name: "Kapat" }).click();
  await dialog.getByText("kaydedilmedi").waitFor();
  await dialog.getByRole("button", { name: "Kaydetmeden kapat" }).click();
  await e.waitFor({ state: "detached" });
  check("kaydedilmemiş dosya uyarısı", true);
});

await tryAll("satır sonları", async () => {
  await page.locator(".desk-icon", { hasText: "Belgeler ve notlar" }).dblclick();
  await row(win("Belgeler ve notlar"), "windows satırları.txt").dblclick();
  const e = win("windows satırları.txt");
  await e.locator(".cm-content").click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("A");
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(700);
  check("CRLF satır sonları korunuyor", ssh("cat '/home/deneme/Belgeler ve notlar/windows satırları.txt'") === "Asatır bir\r\nsatır iki\r\n", JSON.stringify(ssh("cat '/home/deneme/Belgeler ve notlar/windows satırları.txt'")));
  await e.getByRole("button", { name: "Kapat" }).click();
  await win("Belgeler ve notlar").getByRole("button", { name: "Kapat" }).click();
  await page.locator(".desk-icon", { hasText: "latin1.dat" }).dblclick();
  await win("latin1.dat").getByText("UTF-8 metin değil").waitFor();
  check("ikili dosya bozulmasın diye açılmıyor", true);
  await win("latin1.dat").getByRole("button", { name: "Kapat" }).click();
});

await tryAll("yönetici", async () => {
  await page.locator('.task[title="Dosyalar"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Yeni pencere" }).click();
  const w = win("Ev");
  await w.locator(".file-list").press("Control+l");
  await w.locator(".path-input").fill("/root");
  await w.locator(".path-input").press("Enter");
  await win("root").getByText("Bu klasörü açma yetkin yok").waitFor();
  await win("root").getByRole("button", { name: "Yönetici olarak aç" }).click();
  await dialog.locator("input").fill("yanlis-parola");
  await dialog.getByRole("button", { name: "Yetki ver" }).click();
  await dialog.getByText("Parola yanlış").waitFor();
  check("yanlış sudo parolası reddediliyor", true);
  await dialog.locator("input").fill("terdesk-deneme");
  await dialog.getByRole("button", { name: "Yetki ver" }).click();
  await dialog.waitFor({ state: "detached" });
  const r = win("root");
  await r.locator(".admin-tag").waitFor();
  await r.getByRole("button", { name: "Gizli dosyalar" }).click();
  await row(r, ".bashrc").waitFor();
  check("/root yönetici olarak açılıyor", true);
  await r.getByRole("button", { name: "Kapat" }).click();

  // Yetkisiz açılan sistem dosyasını yönetici olarak kaydetme; parola dosyaya sızmamalı.
  ssh("printf 'a=1\\n' > /etc/terdesk-deneme.conf && chmod 644 /etc/terdesk-deneme.conf");
  await page.locator('.task[title="Dosyalar"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Yeni pencere" }).click();
  const h = win("Ev");
  await h.locator(".files aside button", { hasText: "/etc" }).click();
  const etc = win("etc");
  await etc.getByLabel("Bu klasörde ara").fill("terdesk-deneme");
  await row(etc, "terdesk-deneme.conf").dblclick();
  const e = win("terdesk-deneme.conf");
  await e.getByText("Salt okunur").waitFor();
  await e.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("b=2");
  await page.keyboard.press("Control+s");
  await dialog.getByRole("button", { name: "Yönetici olarak kaydet" }).click();
  await e.locator(".admin-tag").waitFor();
  const out = ssh("cat /etc/terdesk-deneme.conf; stat -c '%U %a' /etc/terdesk-deneme.conf");
  check("sudo ile kaydetme, içerik ve sahiplik doğru", out === "a=1\nb=2root 644\n" , JSON.stringify(out));
  check("sudo parolası dosyaya sızmıyor", !out.includes("deneme\n") && !out.includes("terdesk-girdi"));
  await page.screenshot({ path: `${shots}/7-duzenleyici.png` });
  await e.getByRole("button", { name: "Kapat" }).click();
  await etc.getByRole("button", { name: "Kapat" }).click();
});
// Listede yalnız görünen satırlar çizilir; klavyeyle gezerken seçim görünür kalmalı.
await tryAll("kalabalık klasör", async () => {
  ssh("mkdir -p /home/deneme/yedekler/kalabalik && cd /home/deneme/yedekler/kalabalik && seq -f 'd%04g.txt' 1 2000 | xargs touch");
  try {
    await login(page);
    await page.locator(".desk-icon", { hasText: "yedekler" }).dblclick();
    await row(win("yedekler"), "kalabalik").dblclick();
    const w = win("kalabalik");
    await row(w, "d0001.txt").click();
    check("yalnız görünen satırlar çiziliyor", (await w.locator(".file-row").count()) < 100, await w.locator(".file-row").count());
    const chosen = () => w.locator('.file-row[aria-selected="true"]');
    for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowDown");
    check("aşağı ok ile kayıyor", (await chosen().getAttribute("data-name")) === "d0061.txt" && (await w.locator(".file-row").first().getAttribute("data-name")) !== "d0001.txt");
    const seen = async () => { const [a, b] = [await chosen().boundingBox(), await w.boundingBox()]; return a.y >= b.y && a.y + a.height <= b.y + b.height; };
    check("seçim görünür kalıyor", await seen());
    for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowUp");
    check("yukarı ok ile dönüyor", (await chosen().getAttribute("data-name")) === "d0001.txt" && await seen());
    await page.keyboard.press("Alt+ArrowUp");
    await row(win("yedekler"), "kalabalik").waitFor();
    check("Alt+Yukarı üst klasöre çıkıyor", true);
  } finally {
    ssh("rm -rf /home/deneme/yedekler/kalabalik");
  }
});

// Yer yetmiyorsa asıl dosyaya hiç dokunulmamalı.
await tryAll("dolu disk", async () => {
  ssh("mkdir -p /mnt/dar && mount -t tmpfs -o size=64k tmpfs /mnt/dar && cd /mnt/dar && head -c 20000 /dev/zero | tr '\\0' a > asil && head -c 30000 /dev/zero > dolgu && chown deneme asil . && sha256sum asil > /tmp/asil.ozet");
  try {
    await login(page);
    const r = await page.evaluate(async () => {
      const sh = await import("/src/lib/shell.ts");
      const t = window.__TAURI_INTERNALS__;
      for (let s = 60; s > 0; s--) {
        const r = await t.invoke("exec", { session: s, command: sh.saveFile("/mnt/dar/asil", 40000, null), sudo: false, stdin: "b".repeat(40000), timeoutSecs: 10 }).catch(() => null);
        if (r) return r;
      }
    });
    check("dolu diskte kaydetme reddediliyor", r.code !== 0 && r.stderr.includes("No space left"), r.stderr.trim());
    check("dolu diskte asıl dosya duruyor", ssh("cd /mnt/dar && sha256sum -c /tmp/asil.ozet || true").includes("OK"));
  } finally {
    ssh("umount /mnt/dar; rmdir /mnt/dar; rm -f /tmp/asil.ozet");
  }
});

check("hata yok", problems.length === 0, problems.join(" ; "));
finish();
