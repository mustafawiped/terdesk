// Anahtarla giriş, değişen sunucu kimliği, sudo kuralı değişse bile parolanın sızmaması, koyu tema görüntüsü.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { attach, check, finish, login, ssh, step, PORT } from "./ortak.mjs";
const shots = process.argv[2];
const { page, problems } = await attach();
// Uygulama başka bir veri klasörüyle açıldıysa aynı TERDESK_DATA_DIR burada da verilmeli.
const data = process.env.TERDESK_DATA_DIR ?? fileURLToPath(new URL("../.veri", import.meta.url));
const known = join(data, "known_hosts");
const dir = mkdtempSync(join(tmpdir(), "terdesk-"));
const button = () => page.getByRole("button", { name: "Bağlan", exact: true }).click();

await step("sudo sızıntısı", async () => {
  await login(page);
  await page.getByRole("button", { name: /Yönetici yetkisi kapalı/ }).click();
  await page.locator("dialog[open] input").fill("terdesk-deneme");
  await page.getByRole("button", { name: "Yetki ver" }).click();
  await page.locator(".lock.on").waitFor();
  // TerDesk parolayı gönderirken sudo artık sormuyor: parola satırı dosyaya düşmemeli.
  ssh("echo 'deneme ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/zz-deneme; chmod 440 /etc/sudoers.d/zz-deneme");
  const code = await page.evaluate(async () => {
    const sh = await import("/src/lib/shell.ts");
    const t = window.__TAURI_INTERNALS__;
    for (let s = 60; s > 0; s--) {
      const r = await t.invoke("exec", { session: s, command: sh.saveFile("/etc/terdesk-sizinti", 5, ""), sudo: true, stdin: "temiz", timeoutSecs: 10 }).catch(() => null);
      if (r) return r.code;
    }
  });
  await page.waitForTimeout(300);
  const text = ssh("cat /etc/terdesk-sizinti 2>/dev/null || true");
  ssh("rm -f /etc/sudoers.d/zz-deneme /etc/terdesk-sizinti");
  check("sudo parola istemeyi bıraksa da dosyaya yalnız içerik yazılıyor", text === "temiz", `${JSON.stringify(text)}, kod ${code}`);
});

await step("koyu tema", async () => {
  await page.emulateMedia({ colorScheme: "dark" });
  await login(page);
  await page.locator('.task[title="Sistem"]').click();
  await page.waitForTimeout(16000);
  await page.locator('.task[title="Dosyalar"]').click();
  await page.locator(".file-row").nth(1).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/15-koyu.png` });
  await page.emulateMedia({ colorScheme: null });
});

await step("anahtar", async () => {
  const key = join(dir, "anahtar");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "gizli-parola", "-f", key]);
  ssh(`mkdir -p /home/deneme/.ssh; echo '${readFileSync(`${key}.pub`, "utf8").trim()}' > /home/deneme/.ssh/authorized_keys; chown -R deneme:deneme /home/deneme/.ssh; chmod 700 /home/deneme/.ssh; chmod 600 /home/deneme/.ssh/authorized_keys`);
  await page.reload();
  await page.locator(".server").first().click();
  await page.getByText("Anahtar dosyası").click();
  await page.getByLabel(/Özel anahtar/).fill(key);
  await button();
  await page.getByText("Bu anahtar parolayla korunuyor").waitFor();
  check("parolalı anahtarda parola isteniyor", true);
  await page.getByLabel("Anahtar parolası").fill("yanlis");
  await button();
  await page.getByText("yanlış olabilir").waitFor();
  await page.getByLabel("Anahtar parolası").fill("gizli-parola");
  await button();
  await page.locator(".desk-icon").first().waitFor();
  check("anahtarla giriş", true);
  // Kayıt sonraki testler için parolaya dönsün.
  const file = join(data, "servers.json");
  const all = JSON.parse(readFileSync(file, "utf8"));
  check("kayıtta parola yok", !readFileSync(file, "utf8").includes("gizli-parola"));
  writeFileSync(file, JSON.stringify(all.map((p) => ({ ...p, auth: "password", keyPath: "" }))));
});

await step("kimlik", async () => {
  const good = readFileSync(known, "utf8");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(dir, "sahte")]);
  const [type, body] = readFileSync(join(dir, "sahte.pub"), "utf8").split(" ");
  writeFileSync(known, `[127.0.0.1]:${PORT} ${type} ${body}\n`);
  try {
    await page.reload();
    await page.locator(".server").first().click();
    await page.locator("input[type=password]").fill("terdesk-deneme");
    await button();
    await page.getByText("Sunucunun kimliği değişmiş").waitFor();
    await page.screenshot({ path: `${shots}/16-kimlik.png` });
    check("değişen kimlikte bağlanmıyor, onay düğmesi de yok", (await page.getByRole("button", { name: /onayla/ }).count()) === 0 && (await page.locator(".taskbar").count()) === 0);
  } finally {
    writeFileSync(known, good);
  }
});
check("hata yok", problems.length === 0, problems.join(" ; "));
finish();
