// Sunucudaki Claude Code oturumları: çıktıların okunması ve adlandırma.
import { SECTION } from "./shell";
import { freeSlug } from "./project";

export interface CodeState {
  /** Programın yolu; kurulu değilse null. */
  program: string | null;
  version: string;
  /** Resmî kurulumun ev klasörüne koyduğu; yalnızca o TerDesk'ten kaldırılır. */
  own: boolean;
  /** null: durum okunamadı. */
  signedIn: boolean | null;
  /** Girişin türü: "claude.ai", "api_key" gibi. */
  method: string;
  tmux: boolean;
  curl: boolean;
  arch: string;
  /** Bayt. */
  memory: number;
  /** Docker grubundaki biri yönetici sayılır. */
  docker: boolean;
  conf: string;
}

export function parseCode(out: string): CodeState {
  const [program = "", auth = "", tools = "", machine = "", conf = ""] = out.split(`${SECTION}\n`);
  const [path = "", real = "", version = ""] = program.split("\n");
  const [arch = "", memory = "", groups = ""] = machine.split("\n");
  let signedIn: boolean | null = null;
  let method = "";
  try {
    const a = JSON.parse(auth) as { loggedIn?: unknown; authMethod?: unknown };
    if (typeof a.loggedIn === "boolean") signedIn = a.loggedIn;
    if (typeof a.authMethod === "string") method = a.authMethod;
  } catch { /* Eski sürüm ya da yarım çıktı: bilinmiyor. */ }
  return {
    program: path || null, version: version.match(/\d+(\.\d+)+/)?.[0] ?? "", own: real.includes("/.local/share/claude/"), signedIn, method,
    tmux: /\/tmux$/m.test(tools), curl: /\/curl$/m.test(tools), arch, memory: Number(memory) * 1024 || 0, docker: groups.split(" ").includes("docker"), conf,
  };
}

export const canRunHere = (arch: string) => ["x86_64", "aarch64", "arm64"].includes(arch);
/** Belgelerin istediği 4 GB; sunucular bunun biraz altını gösterir. */
export const tight = (memory: number) => memory > 0 && memory < 3.6 * 1024 ** 3;

export interface Session {
  name: string;
  dir: string;
  /** Claude Code'un oturuma verdiği ad; henüz yoksa boş. */
  title: string;
  created: number;
  /** Son saniyelerde ekranına bir şey yazıldı. */
  busy: boolean;
  attached: boolean;
  screen: string[];
}

export function parseSessions(out: string, hostname: string): Session[] {
  const lines = out.split("\n");
  const now = Number(lines[0]);
  const list: Session[] = [];
  for (const line of lines.slice(1)) {
    if (line.startsWith("> ")) {
      const [name = "", created, activity, attached, ...rest] = line.slice(2).split("|");
      // Başlıkta da yolda da `|` olabilir; yol her zaman `/` ile başlar.
      const both = rest.join("|");
      const cut = both.indexOf("|/");
      const title = cut < 0 ? "" : both.slice(0, cut);
      list.push({
        name, dir: both.slice(cut + 1), title: cleanTitle(title, hostname), created: Number(created), busy: now - Number(activity) <= 3, attached: attached !== "0", screen: [],
      });
    } else if (line.startsWith("| ")) list.at(-1)?.screen.push(line.slice(2).trimEnd());
  }
  return list.sort((a, b) => b.created - a.created);
}

/** Başlığın başındaki dönen simgeyi atar; tmux'un ilk başlığı sunucunun adıdır, o da bir şey söylemez. */
export function cleanTitle(title: string, hostname: string): string {
  const plain = title.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  return plain === hostname || plain === hostname.split(".")[0] || plain === "Claude Code" ? "" : plain;
}

export interface CodeFolder {
  dir: string;
  exists: boolean;
  /** Son konuşma, Unix saniyesi; yoksa 0. */
  last: number;
}
export const parseFolders = (out: string, dirs: string[]): CodeFolder[] =>
  dirs.map((dir, i) => {
    const [exists, last] = (out.split("\n")[i] ?? "").split(" ");
    return { dir, exists: exists === "1", last: Number(last) || 0 };
  });

export const sessionName = (dir: string, taken: Iterable<string>) => freeSlug(dir.slice(dir.lastIndexOf("/") + 1) || "sunucu", new Set(taken));
