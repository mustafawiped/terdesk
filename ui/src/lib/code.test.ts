import { describe, expect, it } from "vitest";
import { cleanTitle, parseCode, parseFolders, parseSessions, sessionName, tight } from "./code";
import * as sh from "./shell";

const S = `${sh.SECTION}\n`;

describe("Claude Code oturumları", () => {
  it("kurulu ve giriş yapılmış", () => {
    const s = parseCode([
      "/home/a/.local/bin/claude\n/home/a/.local/share/claude/versions/2.1.358\n2.1.358 (Claude Code)\n", `{"loggedIn": true, "authMethod": "claude.ai"}\n`,
      "/usr/bin/tmux\n/usr/bin/curl\n", "x86_64\n4015916\na sudo docker\n", sh.CODE_CONF,
    ].join(S));
    expect(s).toMatchObject({ program: "/home/a/.local/bin/claude", version: "2.1.358", own: true, signedIn: true, method: "claude.ai", tmux: true, curl: true, arch: "x86_64", docker: true, conf: sh.CODE_CONF });
    expect(tight(s.memory)).toBe(false);
  });
  it("kurulu değilken ve durum okunamazken giriş bilinmiyor", () => {
    expect(parseCode(["", "", "", "aarch64\n1000000\na\n", ""].join(S))).toMatchObject({ program: null, signedIn: null, own: false, tmux: false, docker: false });
    expect(parseCode(["/usr/bin/claude\n/usr/lib/x\n1.0.0\n", "bilinmeyen komut", "", "", ""].join(S))).toMatchObject({ signedIn: null, own: false });
  });
  it("oturumları ekranlarıyla okur", () => {
    const [b, a] = parseSessions("1000\n> a|900|999|1|⠂ Girişi düzelt | hızlı|/srv/a|b\n| satır bir\n|  > iki\n> b|950|900|0|web-01|/srv/b\n", "web-01");
    expect(a).toMatchObject({ name: "a", title: "Girişi düzelt | hızlı", dir: "/srv/a|b", busy: true, attached: true, screen: ["satır bir", " > iki"] });
    expect(b).toMatchObject({ name: "b", title: "", dir: "/srv/b", busy: false, attached: false, screen: [] });
    expect(parseSessions("1000\n", "x")).toEqual([]);
  });
  it("boş başlıklar", () => {
    expect(cleanTitle("✳ Claude Code", "web-01")).toBe("");
    expect(cleanTitle("web-01", "web-01.example.com")).toBe("");
  });
  it("klasörler istenen sırayla", () => {
    expect(parseFolders("1 50\n0 0\n", ["/a", "/b"])).toEqual([{ dir: "/a", exists: true, last: 50 }, { dir: "/b", exists: false, last: 0 }]);
    expect(sh.codeFolders("/home/a", ["/srv/Deneme Sitesi"])).toContain("/home/a/.claude/projects/-srv-Deneme-Sitesi/*.jsonl");
  });
  it("oturum adında tmux'un ayraçları olmaz", () => {
    expect(sessionName("/srv/site.com:80", [])).toBe("site-com-80");
    expect(sessionName("/srv/site", ["site"])).toBe("site-2");
    expect(sessionName("/", [])).toBe("sunucu");
  });
  it("komutta klasör ve seçimler", () => {
    const c = sh.codeOpen("/home/a", "/home/a/.local/bin/claude", "site", "/srv/O'nun sitesi", "plan", "continue");
    expect(c).toContain(`-c '/srv/O'\\''nun sitesi'`);
    expect(c).toMatch(/claude --permission-mode plan --continue$/);
    expect(sh.codeOpen("/h", "/c", "s", "/d", "default", "new")).toMatch(/kod \/c$/);
  });
});
