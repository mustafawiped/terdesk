import { describe, expect, it, vi } from "vitest";
import * as p from "./parse";
import * as sh from "./shell";
import { bytes, duration, matches, percent, when } from "./format";
import { locale } from "../i18n";
import { active, emptyWm, frame, wm, type WmState } from "./wm";

// Dil modül yüklenirken seçilir; hoisted, içe aktarmalardan önce çalışır.
vi.hoisted(() => vi.stubGlobal("navigator", { languages: ["tr-TR"] }));

const S = `${sh.SECTION}\n`;

describe("kabuk metinleri", () => {
  it("özel karakterleri tek tırnakla etkisizleştirir", () => {
    expect(sh.q("/etc/hosts")).toBe("/etc/hosts");
    expect(sh.q("Belgeler ve notlar")).toBe("'Belgeler ve notlar'");
    expect(sh.q("tek'tırnak $HOME `id`")).toBe(`'tek'\\''tırnak $HOME \`id\`'`);
    expect(sh.q("-rf")).toBe("'-rf'");
    expect(sh.q("")).toBe("''");
    expect(sh.q("a\nb")).toBe("'a\nb'");
  });
  it("yolları çözer", () => {
    expect(sh.resolve("/a/b", "/home/x", "../c/./d")).toBe("/a/c/d");
    expect(sh.resolve("/a", "/home/x", "~/y")).toBe("/home/x/y");
    expect(sh.resolve("/a", "/h", "/../..")).toBe("/");
    expect(sh.dirname("/etc")).toBe("/");
    expect(sh.join("/", "etc")).toBe("/etc");
  });
  it("kök ve hemen altını hayati sayar", () => {
    expect(["/", "/etc", "/usr/"].every(sh.isVital)).toBe(true);
    expect(sh.isVital("/home/x")).toBe(false);
  });
  it("kopyaya boş ad bulur", () => {
    expect(sh.freeName("a.txt", new Set())).toBe("a.txt");
    expect(sh.freeName("a.txt", new Set(["a.txt", "a (kopya).txt"]))).toBe("a (kopya 2).txt");
    expect(sh.freeName(".env", new Set([".env"]))).toBe(".env (kopya)");
  });
  it("paket aramasında özel karakterler düz metindir", () => {
    expect(sh.searchPackages("g++")).toBe("apt-cache search -- 'g\\+\\+'");
  });
  it("kapsayıcı başlatma komutu", () => {
    const base = { image: "nginx:1", name: "", ports: [], env: [], mounts: [], restart: false };
    expect(sh.containerRun(base)).toBe("docker run -d nginx:1");
    expect(sh.containerRun({ ...base, name: "web", restart: true, ports: ["8080:80"], env: ["A=b c; reboot"], mounts: ["veri:/data"] }))
      .toBe("docker run -d --name web --restart unless-stopped -p 8080:80 -e 'A=b c; reboot' -v veri:/data nginx:1");
    expect(sh.isImage("ghcr.io/a/b:1@sha256:ff")).toBe(true);
    expect(sh.isImage("-v x")).toBe(false);
  });
  it("paket adına kabuk karakteri sızdırmaz", () => {
    expect(sh.isPackage("libstdc++6")).toBe(true);
    expect(sh.isPackage("x; reboot")).toBe(false);
  });
});

describe("çözücüler", () => {
  it("dosya listesi: satır sonu ve sekme içeren adlar", () => {
    const row = (...f: string[]) => f.map((x) => `${x}\0`).join("");
    const out =
      row("d", "d", "755", "ali", "ali", "4096", "1700000000.5", "yeni\nsatır\t.d", "") +
      row("l", "d", "777", "ali", "ali", "5", "1.0", "kısayol", "/srv") +
      row("l", "N", "777", "ali", "ali", "5", "1.0", "kırık", "/yok") +
      row("s", "s", "0", "root", "root", "0", "1.0", "soket", "");
    const e = p.parseList(out);
    expect(e.map((x) => [x.name, x.kind, x.link])).toEqual([
      ["yeni\nsatır\t.d", "dir", null],
      ["kısayol", "dir", "/srv"],
      ["kırık", "broken", "/yok"],
      ["soket", "other", null],
    ]);
    expect(p.parseList("")).toEqual([]);
    expect(p.modeText("4755")).toBe("rwxr-xr-x");
  });
  it("sistem ölçümleri", () => {
    const s = p.parseStats(
      "cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 100 0 50 800 50 0 0 0 0 0\n" + S +
        "MemTotal:  1000 kB\nMemFree: 100 kB\nMemAvailable:  400 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n" + S +
        "0.10 0.20 0.30 1/200 999\n3600.5 7000.0\n" + S +
        "Filesystem Type 1-blocks Used Available Capacity Mounted on\n/dev/sda1 ext4 1000 250 750 25% /\ntmpfs tmpfs 10 0 10 0% /run\noverlay overlay 1000 250 750 25% /var/lib/docker/overlay2/x/merged\n/dev/sdb1 ext4 500 100 400 20% /mnt/yedek disk\n" + S +
        "Inter-|   Receive\n face |bytes\n  lo: 5 0 0 0 0 0 0 0 5 0\neth0: 700 1 0 0 0 0 0 0 300 1\ndocker0: 9 0 0 0 0 0 0 0 9 0\n" + S +
        "14:05 +03\n",
    );
    expect(s.memUsed).toBe(600 * 1024);
    expect(s.disks.map((d) => d.mount)).toEqual(["/", "/mnt/yedek disk"]);
    expect([s.rx, s.tx, s.clock, s.uptime]).toEqual([700, 300, "14:05 +03", 3600.5]);
    expect(p.usage(s.cpu, { busy: s.cpu.busy + 25, total: s.cpu.total + 100 })).toBe(25);
    expect(p.usage(undefined, s.cpu)).toBe(0);
  });
  it("süreçler: adında parantez olan program", () => {
    const { list, total } = p.parseProcesses(
      "42 (tuhaf) ad)) S 1 42 42 0 -1 0 0 0 0 0 7 3 0 0 20 0\n" + S + "     42 ali  2048   65 /usr/bin/tuhaf --x  y\n" + S + "cpu  10 0 0 90 0 0 0 0\n",
    );
    expect(list).toEqual([{ pid: 42, user: "ali", rss: 2048 * 1024, age: 65, command: "/usr/bin/tuhaf --x  y", ticks: 10 }]);
    expect(total).toBe(100);
  });
  it("servisler: iki listeyi birleştirir", () => {
    const s = p.parseServices(
      "nginx.service loaded active running A high performance web server\nyok.service not-found inactive dead yok.service\n" + S +
        "nginx.service enabled enabled\ngetty@.service enabled enabled\nkapali.service disabled enabled\n",
    );
    expect(s).toEqual([
      { unit: "kapali.service", active: "inactive", sub: "dead", description: "", startup: "disabled" },
      { unit: "nginx.service", active: "active", sub: "running", description: "A high performance web server", startup: "enabled" },
    ]);
  });
  it("paketler", () => {
    expect(p.parseInstalled("ii \tbash\t5.2\t7000\tGNU shell\nrc \teski\t1\t5\tkalıntı\n").map((x) => x.name)).toEqual(["bash"]);
    expect(p.parseSearch("nginx-light - küçük - hızlı\n")[0]).toMatchObject({ name: "nginx-light", summary: "küçük - hızlı" });
  });
  it("docker", () => {
    const c = p.parseContainers(
      JSON.stringify({ ID: "a1", Names: "web", Image: "nginx", State: "running", Status: "Up 2 hours", Ports: "0.0.0.0:80->80/tcp, [::]:80->80/tcp, 443/tcp", Labels: "x=1,com.docker.compose.project=site" }) + "\n",
    );
    expect(c[0]).toMatchObject({ name: "web", ports: "0.0.0.0:80->80/tcp", project: "site", status: "Çalışıyor, 2 saat", volumes: [] });
  });
  it("docker: kapsayıcının imajı, birimleri ve ağları", () => {
    const c = p.parseContainers(`${JSON.stringify({ ID: "a1", Names: "db" })}\n${sh.SECTION}\na1|sha256:ff|veri yedek |bridge site_net \n`);
    expect(c[0]).toMatchObject({ imageId: "sha256:ff", volumes: ["veri", "yedek"], networks: ["bridge", "site_net"] });
  });
  it("docker: durum ve boyut yazıları", () => {
    expect(p.dockerStatus("Up About a minute (healthy)")).toBe("Çalışıyor, yaklaşık 1 dakika, sağlıklı");
    expect(p.dockerStatus("Up Less than a second")).toBe("Çalışıyor, 1 saniyeden az");
    expect(p.dockerStatus("Exited (137) 3 weeks ago")).toBe("3 hafta önce kapandı (kod 137)");
    expect(p.dockerStatus("Removal In Progress")).toBe("Removal In Progress");
    expect(p.dockerSize("6.724MB (100%)")).toBe("6,7 MB");
    expect(p.dockerSize("424KiB / 7.611GiB")).toBe("424 KB");
    expect(p.dockerSize("N/A")).toBe("");
  });
  it("docker: imajlar", () => {
    const row = (o: object) => JSON.stringify({ ID: "sha256:1", CreatedAt: "2026-05-13 02:21:49 +0000 UTC", Size: "6.71MB", ...o });
    const i = p.parseImages([row({ Repository: "busybox", Tag: "latest" }), row({ Repository: "<none>", Tag: "<none>" }), row({ Repository: "nginx", Tag: "<none>" })].join("\n"));
    expect(i.map((x) => x.ref)).toEqual(["busybox:latest", "", "nginx"]);
    expect(i[0]!.created).toBe(Date.UTC(2026, 4, 13, 2, 21, 49) / 1000);
    expect(p.parseImageConfig('{"Entrypoint":["/e.sh"],"Cmd":["nginx","-g"],"ExposedPorts":{"80/tcp":{}}}\n')).toEqual({ ports: ["80/tcp"], volumes: [], command: "/e.sh nginx -g" });
    expect(p.parseVolumeSizes("null\n").size).toBe(0);
  });
  it("güncellemeler: hangisi gerçekten kurulacak", () => {
    const S = `${sh.SECTION}\n`;
    const u = p.parseUpdates([
      "Listing...\nlibc6/noble-updates,noble-security 2.39-2 amd64 [upgradable from: 2.39-1]\nlibc6/noble-updates 2.39-2 i386 [upgradable from: 2.39-1]\nsnapd/noble-updates 2.66 amd64 [upgradable from: 2.63]\n",
      "Inst libc6 [2.39-1] (2.39-2 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64]) []\nInst libc6:i386 [2.39-1] (2.39-2 Ubuntu:24.04/noble-updates [i386])\nInst linux-image-6.8.0-90-generic (6.8.0-90.91 Ubuntu:24.04/noble-updates [amd64])\n2 upgraded, 1 newly installed, 0 to remove and 1 not upgraded.\n",
      "Remv libncurses6 [6.4]\n",
      "yes\nlinux-base\n",
      "1000\n400\n",
      "busy\n",
      'APT::Periodic "";\nAPT::Periodic::Unattended-Upgrade "1";\nii \n',
      "/usr/bin/do-release-upgrade\n",
      "4600\n",
    ].join(S));
    expect(u.list.map((x) => [x.name, x.arch, x.security, x.ready])).toEqual([["libc6", "amd64", true, true], ["libc6", "i386", false, true], ["snapd", "amd64", false, false]]);
    expect(u).toMatchObject({ added: ["linux-image-6.8.0-90-generic"], orphans: ["libncurses6"], reboot: true, rebootFor: ["linux-base"], age: 3600, busy: true, interrupted: false, broken: false, auto: "on", canReleaseUpgrade: true });
  });
  it("güncellemeler: prova yapılamıyorsa bozuk sayılır, kapalı ayar kapalı görünür", () => {
    const S = `${sh.SECTION}\n`;
    const u = p.parseUpdates(["", "", "", "", "", "iF  less\n", 'APT::Periodic::Enable "0";\nAPT::Periodic::Unattended-Upgrade "1";\nii \n', "", "5\n"].join(S));
    expect(u).toMatchObject({ broken: true, interrupted: true, auto: "off", age: null, reboot: false, canReleaseUpgrade: false });
    expect(p.parseRelease("Checking\nNew release '26.04.1 LTS' available.\n")).toBe("26.04.1 LTS");
    expect(p.parseRelease("No new release found.")).toBeNull();
  });
});

describe("biçimler", () => {
  it("boyut, süre ve arama", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(1536)).toBe("1,5 KB");
    expect(duration(90061)).toBe("1 gün 1 sa");
    expect(matches("IŞIK.txt", "ışık")).toBe(true);
    expect(matches("INSTALL", "install")).toBe(true);
    expect(matches("nginx", "apache")).toBe(false);
    expect(matches("ışık.txt", "IŞIK")).toBe(true);
    expect(matches("İzmir", "izmir")).toBe(true);
    expect(matches("izmir", "İZMİR")).toBe(true);
  });
  it("bir kez kurulan biçimlendiriciler toLocaleString ile aynı metni verir", () => {
    for (const n of [0, 0.04, 1.25, 7, 99.95, 100, 512.5, 1023])
      for (const digits of [0, 1]) {
        expect(percent(n, digits)).toBe((n / 100).toLocaleString(locale, { style: "percent", maximumFractionDigits: digits }));
        expect(bytes(n * 1024)).toBe(n < 1 ? `${(n * 1024).toLocaleString(locale, { maximumFractionDigits: 0 })} B` : `${n.toLocaleString(locale, { maximumFractionDigits: n >= 100 ? 0 : 1 })} KB`);
      }
    const now = new Date();
    expect(when(now.getTime() / 1000)).toBe(now.toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
    expect(when(86400 * 365)).toBe(new Date(86400 * 365_000).toLocaleString(locale, { day: "numeric", month: "short", year: "numeric" }));
    expect(when(NaN)).toBe("Invalid Date");
  });
});

describe("pencere yöneticisi", () => {
  const area = { w: 1200, h: 700 };
  const open = (s: WmState) => wm(s, { type: "open", app: "files", props: null, title: "a", w: 800, h: 500, area });
  it("açılan pencere öne gelir, öne alma sırayı değiştirir", () => {
    let s = open(open(emptyWm));
    expect(active(s)?.id).toBe(2);
    s = wm(s, { type: "focus", id: 1 });
    expect(active(s)?.id).toBe(1);
    s = wm(s, { type: "minimize", id: 1 });
    expect(active(s)?.id).toBe(2);
    expect(wm(s, { type: "close", id: 2 }).windows).toHaveLength(1);
  });
  it("yandaki pencerenin üstüne pencere açılmaz", () => {
    const wide = { w: 1700, h: 990 };
    const add = (s: WmState, app: string, side = false) => wm(s, { type: "open", app, props: null, title: app, w: side ? 520 : 1100, h: 700, area: wide, side });
    let s = add(emptyWm, "assistant", true);
    expect(s.windows[0]).toMatchObject({ x: 1164, y: 16, w: 520, h: 958 });
    for (let i = 0; i < 9; i++) s = add(s, "files");
    expect(s.windows.slice(1).every((w) => w.x >= 16 && w.x + w.w <= 1164 - 16)).toBe(true);
    // Küçük ekranda yan yana sığmaz; pencere yine de kullanılabilir boyda açılır.
    s = wm(wm(emptyWm, { type: "open", app: "assistant", props: null, title: "", w: 520, h: 700, area: { w: 900, h: 600 }, side: true }), { type: "open", app: "files", props: null, title: "", w: 880, h: 560, area: { w: 900, h: 600 } });
    expect(s.windows[1]!.w).toBe(868);
  });
  it("yaslanan pencere eski boyutunu hatırlar", () => {
    let s = open(emptyWm);
    const before = frame(s.windows[0]!, area);
    s = wm(s, { type: "snap", id: 1, snap: "left" });
    expect(frame(s.windows[0]!, area)).toEqual({ x: 0, y: 0, w: 600, h: 700 });
    s = wm(s, { type: "snap", id: 1, snap: null });
    expect(frame(s.windows[0]!, area)).toEqual(before);
  });
  it("ekran küçülünce başlık çubuğu erişilebilir kalır", () => {
    let s = open(emptyWm);
    s = wm(s, { type: "place", id: 1, rect: { x: 5000, y: 5000, w: 100, h: 100 } });
    const f = frame(s.windows[0]!, { w: 900, h: 500 });
    expect(f.x).toBeLessThanOrEqual(820);
    expect(f.y).toBeLessThanOrEqual(464);
    expect(f.w).toBe(360);
  });
});
