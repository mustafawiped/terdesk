import { describe, expect, it } from "vitest";
import * as a from "./assistant";

describe("asistanın araçları", () => {
  it("değişiklik yapan tek araç plandır", () => {
    const names = a.TOOLS.map((x) => x.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => /write|edit|run|exec|delete|restart|install|command/.test(n))).toEqual([]);
    expect(names).toContain("propose_plan");
  });

  it("geçerli adımları olduğu gibi alır", () => {
    expect(a.checkAction({ type: "service", action: "restart", name: "nginx.service" })).toEqual({ type: "service", action: "restart", name: "nginx.service" });
    expect(a.checkAction({ type: "command", command: " ls -la ", title: "" })).toEqual({ type: "command", title: "ls -la", command: "ls -la", sudo: false });
    expect(a.checkAction({ type: "connect_domain", domain: "a.com", port: 3000 })).toEqual({ type: "connect_domain", domain: "a.com", port: 3000, https: false, www: false });
  });

  it("komuta sızabilecek ya da eksik adımları reddeder", () => {
    for (const s of [
      null, {}, { type: "toString" }, { type: "service", action: "restart", name: "--now" }, { type: "service", action: "restart", name: "a; rm -rf /" },
      { type: "service", action: "mask", name: "ssh" }, { type: "container", action: "remove", name: "-f" }, { type: "container", action: "remove", name: "$(id)" },
      { type: "install_packages", packages: [] }, { type: "install_packages", packages: ["-o=x"] }, { type: "install_packages", packages: ["nginx; id"] },
      { type: "write_file", path: "etc/x", content: "" }, { type: "write_file", path: "/etc/x" }, { type: "edit_file", path: "/a", old_text: "", new_text: "" },
      { type: "connect_domain", domain: "a.com", port: "3000" }, { type: "connect_domain", domain: "a.com", port: 70000 }, { type: "command", command: "  " },
    ]) expect(() => a.checkAction(s), JSON.stringify(s)).toThrow();
  });
});

describe("gizli bilgiler", () => {
  it("anahtar ve parola dosyalarını tanır", () => {
    for (const p of [
      "/etc/shadow", "/etc/shadow-", "/etc/gshadow", "/etc/sudoers.d/x", "/root/.ssh/id_ed25519", "/home/a/.ssh/anahtarim", "/etc/ssh/ssh_host_rsa_key", "/etc/letsencrypt/live/a.com/privkey.pem",
      "/etc/letsencrypt/archive/a.com/privkey1.pem", "/etc/ssl/private/site.key", "/home/a/.netrc", "/home/a/.pgpass", "/root/.docker/config.json", "/root/.aws/credentials",
      "/home/a/.git-credentials", "/etc/nginx/.htpasswd", "/home/a/.bash_history", "/proc/1/environ", "/dev/sda",
    ]) expect(a.isSecretFile(p), p).toBe(true);
    for (const p of ["/etc/passwd", "/etc/nginx/nginx.conf", "/home/a/.ssh/authorized_keys", "/home/a/.ssh/config", "/home/a/.ssh/id_ed25519.pub", "/etc/letsencrypt/live/a.com/fullchain.pem", "/srv/keyboard.js"])
      expect(a.isSecretFile(p), p).toBe(false);
  });

  it(".env dosyasında yalnızca adlar kalır", () => {
    for (const p of ["/srv/a/.env", "/srv/.env.production", "/srv/prod.env"]) expect(a.isEnvFile(p), p).toBe(true);
    for (const p of ["/srv/environment.ts", "/srv/env"]) expect(a.isEnvFile(p), p).toBe(false);
    expect(a.hideValues("# not\nPORT=3000\nexport DB = 'x y'\nBOS=\n")).toBe("# not\nPORT=[hidden]\nexport DB =[hidden]\nBOS=[hidden]\n");
    expect(a.hideValues("K=\"-----BEGIN\nMIIabc==\nSON\"\nA=1\ngarip satir")).toBe("K=[hidden]\n[hidden]\n[hidden]\nA=[hidden]\n[hidden]");
  });

  it("gizlenen yerin işareti dosyaya geri yazılmaz", () => {
    const secrets = [{ name: "DB_PASSWORD", value: "cokgizli" }];
    expect(a.placeholder("password=[hidden]", "password=abc", [])).toBe("[hidden]");
    expect(a.placeholder("x: \"[key]\"", "", [])).toBe("[key]");
    expect(a.placeholder("[private key]", "", [])).toBe("[private key]");
    expect(a.placeholder("db [DB_PASSWORD]", "db cokgizli", secrets)).toBe("[DB_PASSWORD]");
    expect(a.placeholder("const v = satir[key];\n[hidden] { display: none }", "", secrets)).toBeNull();
    expect(a.placeholder("a = [key]", "b = [key]", [])).toBeNull();
  });

  it("grep çıktısındaki ve iç içe yazılmış parolalar da gider", () => {
    for (const line of ["2:parola = cokgizli", "/srv/a.conf:12:db_password=cokgizli", "a.yml-3-token: cokgizli", "| secret=cokgizli", "<b>password: cokgizli", '["password": "cokgizli"]', "[db]password=cokgizli"])
      expect(a.outgoing(line, []), line).not.toContain("cokgizli");
  });

  it("bilinen değerler gider, uzun metnin istenen ucu kalır", () => {
    expect(a.outgoing("baglan cokgizli", [{ name: "DB_PASSWORD", value: "cokgizli" }])).toBe("baglan [DB_PASSWORD]");
    const long = `bas${"x".repeat(20000)}son`;
    expect(a.outgoing(long, [], "end")).toMatch(/^\[6006 characters left out\]\nx+son$/);
    expect(a.outgoing(long, [])).toMatch(/^basx+\n\[6006 characters left out\]$/);
  });

  it("yalnızca kullanıcının andığı alan adları sorulur", () => {
    expect(a.domainsIn("Elfiy.dev ve https://www.örnek.com/yol adresini bağla.")).toEqual(["elfiy.dev", "www.örnek.com"]);
    expect(a.mayLookUp("elfiy.dev", ["elfiy.dev"])).toBe(true);
    expect(a.mayLookUp("api.elfiy.dev", ["elfiy.dev"])).toBe(true);
    expect(a.mayLookUp("gizli.saldirgan.com", ["elfiy.dev"])).toBe(false);
    expect(a.mayLookUp("notelfiy.dev", ["elfiy.dev"])).toBe(false);
  });
});

it("ekranı ve önde duran pencereyi anlatır", () => {
  expect(a.describeScreen([])).toBe("No window is open.");
  expect(a.describeScreen([
    { id: 3, app: "services", title: "Servisler", front: true, minimized: false, path: null, selected: ["nginx çalışıyor"] },
    { id: 1, app: "files", title: "log", front: false, minimized: true, path: "/var/log", selected: [] },
  ])).toBe('window 3: services, "Servisler", IN FRONT, selected: "nginx çalışıyor"\nwindow 1: files, "log", path /var/log, minimized');
});
