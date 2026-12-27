import { describe, expect, it } from "vitest";
import * as n from "./nginx";
import { SECTION } from "./shell";

const S = `${SECTION}\n`;
const MAIN = `user www-data;
events { worker_connections 768; }
http {
    access_log /var/log/nginx/access.log;
    include /etc/nginx/conf.d/*.conf;
    include /etc/nginx/sites-enabled/*;
}`;
const dump = (files: Record<string, string>) => Object.entries({ "/etc/nginx/nginx.conf": MAIN, ...files }).map(([f, text]) => `# configuration file ${f}:\n${text}\n`).join("");
const read = (files: Record<string, string>) => n.readSites(n.parseDump(dump(files)));
const on = "/etc/nginx/sites-enabled";
const out = (files: Record<string, string>, more: { facts?: string; boxes?: string; sockets?: string; wall?: string } = {}) =>
  [more.facts ?? "installed\nnginx version: nginx/1.24.0 (Ubuntu)\nactive\nipv6\n", dump(files), "", more.boxes ?? "", more.sockets ?? "", "203.0.113.7 172.17.0.1\n", more.wall ?? ""].join(S);
const box = (name: string, running: boolean, wanted: object, live: object, ip = "") => JSON.stringify([`/${name}`, running, wanted, live, { bridge: { IPAddress: ip } }]);
const nothing = S.repeat(5);

describe("Nginx ayarını okuma", () => {
  it("tırnak, açıklama, ${değişken} ve Lua bloğu ayraç sayılmaz", () => {
    const d = n.parseConf(`# server { }\nserver { # x\n  add_header X "a; } b"; set $a \${host}x; content_by_lua_block { if a then { b = "}" } end }\n  root /srv/a\\ b; }\nevents {}`);
    expect(d.map((x) => x.name)).toEqual(["server", "events"]);
    expect(d[0]!.block!.map((x) => [x.name, ...x.args])).toEqual([["add_header", "X", "a; } b"], ["set", "$a", "${host}x"], ["content_by_lua_block"], ["root", "/srv/a\\ b"]]);
  });

  it("Certbot'un düzenlediği site tek satır olur ve HTTPS'e zorladığı görülür", () => {
    const sites = read({
      [`${on}/site`]: `server {
    server_name ornek.com www.ornek.com;
    location / { proxy_pass http://127.0.0.1:3000; }
    location /api/ { proxy_pass http://localhost:8080/; }
    location ~ /\\.ht { deny all; }
    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/ornek.com/fullchain.pem;
}
server {
    if ($host = www.ornek.com) { return 301 https://$host$request_uri; }
    if ($host = ornek.com) { return 301 https://$host$request_uri; }
    listen 80;
    server_name ornek.com www.ornek.com;
    return 404;
}`,
    });
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ names: ["ornek.com", "www.ornek.com"], https: true, forced: true, ports: [80, 443], cert: "/etc/letsencrypt/live/ornek.com/fullchain.pem", managed: null });
    expect(sites[0]!.rules.map((r) => [r.path, r.target.kind === "proxy" && r.target.to])).toEqual([["/", [{ host: "127.0.0.1", port: 3000 }]], ["/api/", [{ host: "localhost", port: 8080 }]]]);
  });

  it("upstream, adlandırılmış yer, klasör, varsayılan site ve ayrı dosyadan include", () => {
    const sites = read({
      "/etc/nginx/conf.d/up.conf": "upstream uygulama { least_conn; server 127.0.0.1:4001; server 127.0.0.1:4002 backup; }",
      [`${on}/a`]: "server { listen 80; server_name a.com; access_log off; location / { proxy_pass http://uygulama; } }",
      [`${on}/b`]: "server { listen 80; server_name b.com; root /srv/b; location / { try_files $uri @app; } location @app { include snippets/p.conf; } }",
      [`${on}/default`]: "server { listen 80 default_server; listen [::]:80 default_server; server_name _; root /var/www/html; location / { try_files $uri $uri/ =404; } }",
      "/etc/nginx/snippets/p.conf": "proxy_pass http://10.0.0.5:9000;",
    });
    expect(sites.map((s) => [s.names[0] ?? "", s.fallback, s.counted, s.rules[0]!.target.text])).toEqual([
      ["a.com", false, false, "http://uygulama"], ["b.com", false, true, "http://10.0.0.5:9000"], ["", true, true, "/var/www/html"],
    ]);
    expect(sites[0]!.rules[0]!.target).toMatchObject({ to: [{ port: 4001 }, { port: 4002 }] });
  });

  it("nereye gittiği belli olmayan hedef tahmin edilmez", () => {
    const [s] = read({ [`${on}/a`]: "server { server_name a.com; location / { proxy_pass http://$arka; } location /s { proxy_pass http://unix:/run/a.sock; } }" });
    expect(s!.rules.map((r) => r.target)).toEqual([{ kind: "proxy", text: "http://$arka", to: [], edit: null }, { kind: "proxy", text: "http://unix:/run/a.sock", to: [], edit: null }]);
  });
});

describe("hedefin sahibi", () => {
  const live = { "3000/tcp": [{ HostIp: "0.0.0.0", HostPort: "3000" }, { HostIp: "::", HostPort: "3000" }], "9229/tcp": null };
  const r = n.parseRouting(out({}, {
    boxes: [box("web", true, {}, live, "172.17.0.2"), box("panel", false, { "80/tcp": [{ HostIp: "", HostPort: "8081" }] }, {}), box("terdesk-kutu", true, {}, { "80/tcp": [{ HostIp: "", HostPort: "8090" }] })].join("\n"),
    sockets: 'LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=1,fd=6))\nLISTEN 0 4096 0.0.0.0:3000 0.0.0.0:* users:(("docker-proxy",pid=2,fd=4))\nLISTEN 0 511 *:5000 *:* users:(("node",pid=9,fd=18))\nLISTEN 0 5 127.0.0.1:5432 0.0.0.0:* users:(("postgres",pid=8,fd=5))\n',
  }));
  const project = JSON.stringify({ v: 1, name: "kutu", dir: "/home/d/kutu", kind: "container", label: "Docker", port: 8090, inner: 80 });
  const w = n.world(r, project + "\n" + nothing);

  it("çalışan ve durmuş kapsayıcı, program, uzak adres, boş kapı", () => {
    const who = (host: string, port: number) => { const e = n.whoIs({ host, port }, w); return [e.kind, e.name, e.up]; };
    expect(who("127.0.0.1", 3000)).toEqual(["container", "web", true]);
    expect(who("172.17.0.2", 3000)).toEqual(["container", "web", true]);
    expect(who("localhost", 8081)).toEqual(["container", "panel", false]);
    expect(who("203.0.113.7", 5000)).toEqual(["program", "node", true]);
    expect(who("127.0.0.1", 8090)).toEqual(["project", "kutu", true]);
    expect(who("10.9.9.9", 80)).toEqual(["remote", "10.9.9.9", null]);
    expect(who("127.0.0.1", 4444)[0]).toBe("nobody");
    expect(r.boxes[0]).toMatchObject({ hidden: [9229] });
  });
  it("seçeneklerde altyapı servisleri yok, projeler başta", () => {
    expect(n.choices(w).map((c) => [c.name, c.port, c.up])).toEqual([["kutu", 8090, true], ["panel", 8081, false], ["web", 3000, true], ["node", 5000, true]]);
  });
  it("Nginx yokken kapıyı tutan söylenir; güvenlik duvarı", () => {
    const other = n.parseRouting(["", "", "", box("traefik", true, {}, { "80/tcp": [{ HostPort: "80" }] }), 'LISTEN 0 1 *:80 *:* users:(("docker-proxy",pid=1,fd=1))', "", ""].join(S));
    expect(other).toMatchObject({ installed: false, rival: "traefik" });
    const wall = (rows: string) => n.parseRouting(out({}, { wall: `Status: active\n\nTo                         Action      From\n--                         ------      ----\n${rows}` })).blocked;
    expect(wall("22/tcp                     ALLOW       Anywhere\n")).toBe(true);
    expect(wall("Nginx Full                 ALLOW       Anywhere\n")).toBe(false);
    expect(wall("80,443/tcp                 ALLOW       Anywhere\n")).toBe(false);
    expect(n.parseRouting(out({}, { wall: "Status: inactive\n" })).blocked).toBe(false);
  });
});

describe("yazılan ayar", () => {
  const r = n.parseRouting(out({}));
  const wish = (over: Partial<n.Wish> = {}): n.Wish => ({ names: ["ornek.com", "www.ornek.com"], port: 3000, https: false, email: "", ...over });

  it("yazdığını geri okur; elle değişince artık onun değildir", () => {
    for (const https of [false, true]) {
      const plan = n.planSite(wish({ https }), r, null);
      const next = n.parseRouting(out({ [plan.file]: plan.text.trimEnd() }));
      expect(next.sites).toHaveLength(1);
      expect(next.sites[0]).toMatchObject({ names: ["ornek.com", "www.ornek.com"], https, forced: https, managed: { port: 3000, https } });
      expect(next.sites[0]!.rules).toHaveLength(1);
      expect(n.isOurs(next.sites[0]!, next)).toBe(true);
      const touched = n.parseRouting(out({ [plan.file]: plan.text.replace("100m", "5m") }));
      expect(n.isOurs(touched.sites[0]!, touched)).toBe(false);
    }
  });
  it("sertifika, şifresiz site açıldıktan sonra istenir; ikinci değişiklikte yeniden istenmez", () => {
    const plan = n.planSite(wish({ https: true, email: "a@b.co" }), r, null);
    expect(plan.steps.map((s) => s.id)).toEqual(["common", "install-certbot", "site", "certificate", "https"]);
    expect(plan.steps[2]!.command).not.toContain("listen 443");
    expect(plan.steps[3]!.command).toContain("-d ornek.com -d www.ornek.com");
    const next = n.parseRouting(out({ [n.COMMON]: "", [plan.file]: plan.text.trimEnd() }));
    expect(n.planSite(wish({ https: true, port: 4000 }), next, next.sites[0]!).steps.map((s) => s.id)).toEqual(["site"]);
  });
  it("yeni dosya en sonda okunur; bilinmeyen düzende yazılmaz", () => {
    expect(n.placeFor("a.com", r.files)).toBe(`${on}/zz-terdesk-a.com.conf`);
    expect(n.placeFor("a.com", new Map([["/etc/nginx/nginx.conf", "http { include conf.d/*.conf; }"]]))).toBe("/etc/nginx/conf.d/zz-terdesk-a.com.conf");
    expect(n.placeFor("a.com", new Map([["/etc/nginx/nginx.conf", "http { }"]]))).toBeNull();
  });
  it("sürüme ve IPv6'ya göre dinleme satırları", () => {
    const m = { names: ["a.com"], port: 1, https: true };
    expect(n.siteFile(m, { version: [1, 18, 0], ipv6: false })).toContain("listen 443 ssl http2;");
    expect(n.siteFile(m, { version: [1, 18, 0], ipv6: false })).not.toContain("[::]");
    expect(n.siteFile(m, { version: [1, 28, 0], ipv6: true })).toContain("listen [::]:443 ssl;\n    http2 on;");
  });
  it("elle yazılmış dosyada yalnızca adres değişir", () => {
    const text = "server {\n  # benim notum\n  server_name a.com;\n  location /api/ { proxy_pass http://127.0.0.1:3000/v1/; } # son\n}";
    const [s] = read({ [`${on}/a`]: text });
    const x = s!.rules.find((q) => q.path === "/api/")!.target;
    expect(x.kind === "proxy" && n.retarget(text, x.edit!.at, 5050)).toBe(text.replace("127.0.0.1:3000", "127.0.0.1:5050"));
  });
  it("alan adı: yapıştırılan adres, Türkçe harf, geçersizler", () => {
    expect(n.domain(" https://Ornek.com/sayfa?x=1 ")).toBe("ornek.com");
    expect(n.domain("çiçek.com.tr")).toMatch(/^xn--[a-z0-9-]+\.com\.tr$/);
    for (const bad of ["", "ornek", "a b.com", "*.ornek.com", "1.2.3.4", "a.com;return", "-a.com", "a.com:8080", "a..com"]) expect(n.domain(bad), bad).toBeNull();
  });
  it("aynı ad ikinci kez bağlanamaz", () => {
    const sites = read({ [`${on}/a`]: "server { server_name a.com b.com; }" });
    expect(n.takenBy(["b.com"], sites, null)).toBe(sites[0]);
    expect(n.takenBy(["b.com"], sites, sites[0]!)).toBeNull();
  });
});

it("trafik, sertifika ve DNS çıktıları", () => {
  expect(n.publicAddress(["10.0.0.4", "172.17.0.1", "203.0.113.7"], "x")).toBe("203.0.113.7");
  expect(n.publicAddress(["192.168.1.5", "fe80::1"], "sunucu.ev")).toBe("sunucu.ev");
  expect(n.parseTraffic("")).toBeNull();
  expect(n.parseTraffic("on\nornek.com 127.0.0.1:3000 9 0\nornek.com 127.0.0.1:3999 3 3\n_ - 4 0\n")!.sites).toEqual(new Map([["ornek.com", { count: 12, errors: 3 }], ["", { count: 4, errors: 0 }]]));
  expect(n.parseCerts("/a/b.pem\tnotAfter=Mar 11 08:00:00 2027 GMT\n/yok.pem\t\n")).toEqual(new Map([["/a/b.pem", Date.UTC(2027, 2, 11, 8)]]));
  expect(n.parseDns("a.com 203.0.113.7\nb.com 198.51.100.1\nyok.com\nsunucu.ev 198.51.100.1\n", ["203.0.113.7"]).map((d) => d.here)).toEqual([true, true, false]);
});
