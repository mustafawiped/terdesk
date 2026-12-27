import { describe, expect, it } from "vitest";
import { byRun, fixable, health, isBotKey, leftOpen, needsYou, parseGuard, type Closed, type Issue, type Target } from "./guard";
import * as sh from "./shell";

const S = `${sh.SECTION}\n`;
const issue = (p: Partial<Issue>): Issue => ({ package: "x", from: "1", to: null, worst: "high", count: 1, holes: [], state: "open", why: "", ...p });
const target = (p: Partial<Target>): Target => ({ id: "kap:a", kind: "container", name: "a", detail: "", checked: [{ name: "Next.js", version: "15" }], packages: 3, note: "", issues: [], ...p });

describe("güvenlik görevinin çıktısı", () => {
  it("kurulu değilken", () => {
    const g = parseGuard([``, `inactive\n`, ``, ``, ``, ``, ``].join(S), "abc");
    expect(g).toMatchObject({ installed: false, running: false, timer: false, next: null, report: null, history: [], config: null, telegram: null, bot: null });
  });
  it("kurulu ve çalışırken", () => {
    const report = { v: 1, at: 100, problem: "", reboot: true, targets: [{ id: "ubuntu", kind: "ubuntu", name: "Ubuntu 24.04", issues: [
      { package: "openssl", from: "1", to: "2", worst: "high", count: 2, state: "auto", why: "w", holes: [{ id: "CVE-1", severity: "high", text: "t", url: "https://osv.dev/vulnerability/UBUNTU-CVE-1" }, { id: "CVE-2", severity: "x", text: "", url: "https://kotu.example/" }] },
    ] }] };
    const g = parseGuard([
      "abc\n", "activating\nenabled\n1700000000\n", JSON.stringify(report), `{"at":1,"name":"a","ok":true}\nbozuk\n{"at":2,"name":"b","ok":false}\n`,
      `{"text":"Bakılıyor"}`, `{"v":1,"on":true,"hour":4,"level":"high","skip":["kap:db"],"lang":"tr"}`, `{"bot":"b","ok":true}`,
    ].join(S), "abc");
    expect(g).toMatchObject({ installed: true, current: true, running: true, timer: true, next: 1_700_000_000_000, now: "Bakılıyor", telegram: { bot: "b", ok: true } });
    expect(g.config).toEqual({ on: true, hour: 4, level: "high", skip: ["kap:db"], lang: "tr" });
    expect(g.history.map((h) => h.name)).toEqual(["b", "a"]);
    const [i] = g.report!.targets[0]!.issues;
    expect(i!.holes.map((h) => h.url)).toEqual(["https://osv.dev/vulnerability/UBUNTU-CVE-1", ""]);
    expect(i!.holes[1]!.severity).toBe("unknown");
  });
  it("Telegram'dan istek alan görevli", () => {
    const read = (x: string) => parseGuard([...Array<string>(7).fill(""), x].join(S), "", "abc").bot;
    expect(read(`{"level":"orders","user":"a","lang":"tr"}\nabc\nactive\n`)).toEqual({ level: "orders", current: true, active: true });
    // Tanınmayan bir yetki, geniş olana değil dar olana sayılır.
    expect(read(`{"level":"x"}\neski\nfailed\n`)).toEqual({ level: "reports", current: false, active: false });
  });
  it("tanınmayan kapsayıcıya temiz denmez", () => {
    expect(health(target({}))).toBe("clean");
    expect(health(target({ checked: [], packages: 0, note: "bilinmiyor" }))).toBe("unknown");
    expect(health(target({ note: "okunamadı" }))).toBe("unknown");
    expect(health(target({ issues: [issue({ worst: "low" })] }))).toBe("low");
    // Dışarıda bırakılmış ağır açık yeşil görünmemeli.
    expect(health(target({ issues: [issue({ to: "2", state: "skipped", worst: "high" })] }))).toBe("left");
    expect(health(target({ issues: [issue({ to: "2", state: "skipped", worst: "medium" })] }))).toBe("low");
    expect([issue({ state: "skipped", worst: "critical" }), issue({ state: "auto" })].map(leftOpen)).toEqual([true, false]);
    expect(health(target({ issues: [issue({ to: "2", state: "auto" })] }))).toBe("soon");
    expect(health(target({ issues: [issue({ to: "2", state: "auto" }), issue({})] }))).toBe("open");
  });
  it("kullanıcıya kalanlar", () => {
    expect([issue({}), issue({ worst: "medium" }), issue({ state: "failed", worst: "low" }), issue({ state: "skipped" })].map(needsYou)).toEqual([true, false, true, false]);
    expect(fixable(issue({ to: "2", state: "off" }))).toBe(true);
  });
  it("aynı gecenin işleri bir arada", () => {
    const c = (at: number) => ({ at } as Closed);
    expect(byRun([c(90_000_000), c(89_000_000), c(1_000_000)]).map((r) => r.rows.length)).toEqual([2, 1]);
  });
  it("bot anahtarı", () => {
    expect(isBotKey(" 123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA ")).toBe(true);
    expect(isBotKey("deneme_bot")).toBe(false);
  });
});

describe("güvenlik görevinin komutları", () => {
  it("projelerin servis adlarıyla karışmaz", () => {
    expect([sh.GUARD.unit, sh.GUARD.rescue].some((u) => u.startsWith("terdesk-"))).toBe(false);
  });
  it("durum bölümleri çözücünün beklediği sayıda", () => {
    expect(sh.guardStatus().split(`echo ${sh.SECTION}`).length).toBe(8);
  });
  it("saat iki haneli yazılır, anahtar komuta girmez", () => {
    expect(sh.guardUnits(4)).toContain("OnCalendar=*-*-* 04:00:00");
    expect(sh.telegramName()).not.toContain(":");
  });
  it("Telegram bağı kesilince ve denetim kaldırılınca dinleyen de gider", () => {
    for (const c of [sh.telegramForget(), sh.guardRemove()]) expect(c).toContain(sh.botOff());
    expect(sh.BOT.unit.startsWith("terdesk-")).toBe(false);
  });
  it("kaldırma, alınmış yedekleri silmez ve önce yarım işi geri alır", () => {
    const c = sh.guardRemove();
    expect(c).toContain("! -name yedek");
    expect(c.indexOf("kurtar;")).toBeGreaterThan(0);
    expect(c.indexOf("kurtar;")).toBeLessThan(c.indexOf(`rm -f -- ${sh.GUARD.script}`));
  });
});
