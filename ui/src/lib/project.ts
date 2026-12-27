// Bırakılan klasörün ne olduğunu ve nasıl çalışacağını bulur, çalıştırma adımlarını kurar. Yan etkisi yoktur.
import { t, type Key } from "../i18n";
import { parseServices, type Container, type Service } from "./parse";
import * as sh from "./shell";
import { SECTION } from "./shell";

export interface FolderFile {
  path: string;
  size: number;
  /** Saniye cinsinden Unix zamanı. */
  mtime: number;
  /** Parola ya da anahtar taşıyor: içeriği hiçbir zaman yapay zekâya gitmez. */
  secret: boolean;
}
export interface Folder {
  path: string;
  name: string;
  files: FolderFile[];
  skipped: string[];
  left: string[];
}

export interface Tools {
  /** `dir`: node'un klasörü. */
  node: { dir: string; major: number } | null;
  /** sudo: kurulu ama bu kullanıcı doğrudan kullanamıyor. */
  docker: "ready" | "sudo" | null;
  compose: boolean;
  curl: boolean;
  python: string;
  busy: Set<number>;
  names: Set<string>;
}

/** Bir projenin nasıl çalışacağı. Kurallardan, yapay zekâdan ya da elle gelir; hepsi aynı onaydan geçer. */
export interface Recipe {
  kind: sh.ProjectKind;
  /** "Next.js", "Docker Compose" gibi. */
  label: string;
  /** Komutların çalışacağı alt klasör; projenin kendisi için boş. */
  cwd: string;
  /** Yönetici yetkisiyle kurulacak Ubuntu paketleri. */
  packages: string[];
  /** Gereken en düşük Node sürümü; Node gerekmiyorsa 0. */
  node: number;
  setup: string[];
  start: string;
  port: number | null;
  /** Kapsayıcının içinde dinlenen kapı. */
  inner: number | null;
}

/** Sunucudaki kayıt (project.json). Dosyayı başkası da değiştirebilir, bu yüzden okurken denetlenir. */
export interface Project extends Recipe {
  name: string;
  dir: string;
  nodeDir: string | null;
  /** Docker komutları sudo istiyor. */
  sudo: boolean;
}

// ------------------------------------------------------------ sunucuyu okuma

const lines = (s: string | undefined) => (s ?? "").split("\n").filter((l) => l.trim() !== "");
const parts = (out: string) => out.split(`${SECTION}\n`);

const portOf = (address: string) => Number(/:(\d+)$/.exec(address)?.[1] ?? 0);

export function parseToolbox(out: string): Tools {
  const [node, docker, other, ports, names] = parts(out);
  const [bin, version] = lines(node);
  const [access, compose] = lines(docker);
  const major = Number(/^v(\d+)/.exec(version ?? "")?.[1] ?? 0);
  return {
    node: bin && major ? { dir: sh.dirname(bin), major } : null,
    docker: access === "ready" || access === "sudo" ? access : null,
    compose: compose !== undefined,
    curl: lines(other).some((l) => l.endsWith("/curl")),
    python: /^Python (\S+)/m.exec(other ?? "")?.[1] ?? "",
    busy: new Set(lines(ports).map((l) => portOf(l.trim().split(/\s+/)[3] ?? ""))),
    names: new Set(lines(names)),
  };
}

export function freePort(wanted: number, busy: Set<number>): number {
  // 1024'ün altını yalnızca root açabilir.
  let p = wanted >= 1024 && wanted < 65000 ? wanted : 8080;
  while (busy.has(p)) p++;
  return p;
}

/** Servis, klasör ve kapsayıcı adı olabilecek sade bir ad. */
export function slug(text: string): string {
  const plain = text.toLocaleLowerCase("tr").replaceAll("ı", "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return plain.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "proje";
}
export const isSlug = (name: string) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(name);

export function freeSlug(text: string, taken: Set<string>): string {
  const base = slug(text);
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
  return name;
}

/** Klasörün içinde kalan göreli yol. */
export const isInside = (path: string) =>
  path !== "" && !/[\0\n\\]/.test(path) && path.split("/").every((p) => p !== "" && p !== "." && p !== "..");

// ------------------------------------------------------------ hazır kurallar

const COMPOSE = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];
const EXAMPLES = [".env.example", ".env.sample", ".env.template", ".env.dist", "env.example"];

/** Projeyi tanımak için okunacak dosyalar: kökte ve bir alt klasörde. Parola dosyaları istenmez. */
const TELLING =
  /^(?:[^/]+\/)?(?:package\.json|Dockerfile|(?:docker-)?compose\.ya?ml|readme(?:\.\w+)?|requirements\.txt|pyproject\.toml|Pipfile|Procfile|Makefile|go\.mod|Cargo\.toml|composer\.json|Gemfile|pom\.xml|build\.gradle(?:\.kts)?|[^/]+\.csproj|deno\.jsonc?|(?:main|app|manage|wsgi|asgi|server|index|bot)\.(?:py|js|mjs|cjs|ts|go|php|rb)|\.?env\.(?:example|sample|template|dist))$/i;
export const tellingFiles = (f: Folder) =>
  f.files.filter((x) => !x.secret && TELLING.test(x.path)).map((x) => x.path).sort((a, b) => a.split("/").length - b.split("/").length).slice(0, 40);

export type Texts = Record<string, string>;

export interface Found {
  /** En uygunu önde. Boşsa kurallar projeyi tanımadı. */
  recipes: Recipe[];
  notes: string[];
  /** Örneği var ama kendisi gönderilmiyor: kullanıcıya değerleri sorulur. */
  env: { file: string; keys: string[] } | null;
}

interface Package {
  name?: string;
  main?: string;
  packageManager?: string;
  scripts?: Record<string, string>;
  engines?: { node?: string };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const blank: Recipe = { kind: "service", label: "", cwd: "", packages: [], node: 0, setup: [], start: "", port: null, inner: null };
export const manual = (): Recipe => ({ ...blank, label: t("My own commands") });

const majorOf = (range: string | undefined) => Number(/(\d+)/.exec(range ?? "")?.[1] ?? 0);

/** Paket yöneticisi kilit dosyasından anlaşılır; npm dışındakiler `npx` ile gelir, sunucuya kurulmaz. */
function manager(has: (f: string) => boolean, pkg: Package): { install: string; run: string; exec: string } {
  const pinned = /^(pnpm|yarn)@[\w.-]+/.exec(pkg.packageManager ?? "")?.[0];
  const other = has("pnpm-lock.yaml") || pinned?.startsWith("pnpm") ? "pnpm" : has("yarn.lock") || pinned?.startsWith("yarn") ? "yarn" : has("bun.lock") || has("bun.lockb") ? "bun" : null;
  if (!other) return { install: has("package-lock.json") || has("npm-shrinkwrap.json") ? "npm ci" : "npm install", run: "npm run", exec: "npx" };
  const tool = `npx --yes ${pinned ?? other}`;
  const locked = has("pnpm-lock.yaml") || has("yarn.lock") || has("bun.lock");
  return { install: `${tool} install${locked ? " --frozen-lockfile" : ""}`, run: `${tool} run`, exec: "npx" };
}

const DATABASES = ["pg", "postgres", "mysql", "mysql2", "mongoose", "mongodb", "prisma", "@prisma/client", "redis", "ioredis", "mssql"];
/** Yayın için değil, geliştirirken kullanılan sunucular. */
const DEV_SERVER = /^(?:vite|react-scripts start|vue-cli-service serve|webpack(?:-dev-server| serve)|parcel|astro dev|next dev|nuxt dev)\b(?! build| preview)/;

function node(cwd: string, pkg: Package, has: (f: string) => boolean, notes: string[]): Recipe | null {
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  const scripts = pkg.scripts ?? {};
  const pm = manager(has, pkg);
  const script = (name: string) => (scripts[name] ? `${pm.run} ${name}` : null);
  const own = scripts.start && !DEV_SERVER.test(scripts.start) ? script("start") : null;
  const main = [pkg.main, "server.js", "index.js", "app.js", "server.mjs", "index.mjs"].find((f) => f && isInside(f.replace(/^\.\//, "")) && has(f.replace(/^\.\//, "")));
  const serve = "--host 0.0.0.0 --port $PORT";
  // Sıra önemli: Next, Nuxt ve Astro da içlerinde vite ya da react taşır.
  const [label, start] =
    deps.next ? ["Next.js", own ?? "npx next start -p $PORT"]
    : deps.nuxt ? ["Nuxt", own ?? "node .output/server/index.mjs"]
    : deps.astro ? ["Astro", own ?? `npx astro preview ${serve}`]
    : deps["react-scripts"] ? ["React", own ?? "npx --yes serve -s build -l $PORT"]
    : own ? ["Node.js", own]
    : deps.vite ? ["Vite", `npx vite preview ${serve}`]
    : main ? ["Node.js", `node ${sh.q(main)}`]
    : scripts.dev ? ["Node.js", script("dev")!]
    : ["", ""];
  if (!start) return null;
  if (start === script("dev")) notes.push(t("This project only has a development command. It works, but it is slower than a real build."));
  const databases = DATABASES.filter((d) => deps[d]);
  if (databases.length) notes.push(t("This project may need a database ({0}). TerDesk does not set one up; its address usually goes in .env.", databases.join(", ")));
  const floor = majorOf(deps.next) >= 16 || majorOf(deps.vite) >= 7 ? 20 : 18;
  return {
    ...blank, label: label!, cwd, start, port: 3000, node: Math.max(floor, majorOf(pkg.engines?.node)),
    setup: [...(Object.keys(deps).length ? [pm.install] : []), ...(scripts.build ? [`${pm.run} build`] : [])],
  };
}

const envKeys = (text: string) => [...text.matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map((m) => m[1]!);

export function detect(folder: Folder, texts: Texts): Found {
  const paths = new Set(folder.files.map((f) => f.path));
  const recipes: Recipe[] = [];
  const notes: string[] = [];
  // "indirilen/proje/…" gibi iç içe klasörler sık görülür: kökte bir şey yoksa tek adaya bakılır.
  const marks = ["package.json", "Dockerfile", ...COMPOSE];
  const nested = [...new Set([...paths].filter((p) => marks.includes(p.split("/")[1] ?? "") && p.split("/").length === 2).map((p) => p.split("/")[0]!))];
  const cwd = marks.some((m) => paths.has(m)) ? "" : nested.length === 1 ? nested[0]! : "";
  const at = (f: string) => (cwd ? `${cwd}/${f}` : f);
  const has = (f: string) => paths.has(at(f));

  let pkg: Package | null = null;
  if (has("package.json")) {
    try {
      const v: unknown = JSON.parse(texts[at("package.json")] ?? "");
      if (typeof v === "object" && v !== null) pkg = v;
    } catch {
      notes.push(t("package.json could not be read. It may be damaged."));
    }
  }
  const nodeRecipe = pkg && node(cwd, pkg, has, notes);

  const compose = COMPOSE.find(has);
  if (compose) {
    const r: Recipe = { ...blank, kind: "compose", label: "Docker Compose", cwd };
    // Yalnızca veritabanı gibi yardımcıları açan dosya, projenin kendisini çalıştırmaz.
    if (nodeRecipe && !/^\s+build\s*:/m.test(texts[at(compose)] ?? "")) {
      notes.push(t("{0} only starts helper services, not the project itself. If the project needs them, run that file too.", compose));
      recipes.push(nodeRecipe, r);
    } else recipes.push(r);
  }
  if (has("Dockerfile")) {
    const exposed = [...(texts[at("Dockerfile")] ?? "").matchAll(/^\s*EXPOSE\s+(\d+)/gim)].at(-1)?.[1];
    if (!exposed) notes.push(t("The Dockerfile does not say which port it listens on. Check the port below."));
    const inner = Number(exposed ?? 3000);
    recipes.push({ ...blank, kind: "container", label: "Dockerfile", cwd, port: inner, inner });
  }
  if (nodeRecipe && !recipes.includes(nodeRecipe)) recipes.push(nodeRecipe);
  // Bu sunucu nokta ile başlayan dosyaları da gösterir; parola dosyası varsa önerilmez.
  if (recipes.length === 0 && !pkg && paths.has("index.html") && !folder.files.some((f) => f.secret))
    recipes.push({ ...blank, label: "HTML", packages: [], start: "python3 -m http.server $PORT", port: 8000 });

  const example = EXAMPLES.map(at).find((f) => paths.has(f));
  const keys = envKeys(example ? (texts[example] ?? "") : "");
  const sent = folder.files.some((f) => f.secret && f.path.startsWith(at(".env")));
  return { recipes, notes, env: example && keys.length && !sent ? { file: at(".env"), keys } : null };
}

// ------------------------------------------------------------ çalıştırma adımları

export interface Step {
  id: string;
  title: string;
  /** Kullanıcının okuyacağı kısa hali; `command` çalışacak metnin tamamıdır. */
  lines: string[];
  /** Projeden, kullanıcıdan ya da yapay zekâdan gelen satırlar: kalıplara göre bunlar denetlenir. */
  foreign: string[];
  command: string;
  sudo: boolean;
  timeout: number;
  /** Komutun girdisi; onayda ayrı bir kutuda gösterilir. */
  stdin?: string;
  /** Onayda komutun yerine gösterilecek içerik, örneğin dosyadaki değişiklik. */
  content?: string;
  /** Geri dönüşü olmayan ya da dikkat isteyen sonuç. */
  warning?: string;
}

const NODE_LINE = "24";
const installNode = (home: string) => {
  const root = sh.nodeHome(home);
  return [
    `mkdir -p -- ${sh.q(root)}.yeni && cd ${sh.q(root)}.yeni`,
    `curl -fsSO https://nodejs.org/dist/latest-v${NODE_LINE}.x/SHASUMS256.txt`,
    `f=$(grep -o "node-v[0-9.]*-linux-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')\\.tar\\.gz" SHASUMS256.txt)`,
    `curl -fsSO "https://nodejs.org/dist/latest-v${NODE_LINE}.x/$f"`,
    `grep " $f\\$" SHASUMS256.txt | sha256sum -c`,
    `mkdir -p node && tar -xzf "$f" -C node --strip-components=1`,
    `rm -rf -- ${sh.q(root)} && mv -T node ${sh.q(root)} && rm -rf -- ${sh.q(root)}.yeni`,
  ];
};

const STANDARD = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];

/** Projede kullanılacak Node: sunucudaki yeterliyse o, değilse TerDesk'in indireceği. */
export function pickNode(r: Recipe, tools: Tools, home: string): { dir: string | null; install: boolean } {
  if (!r.node) return { dir: null, install: false };
  if (tools.node && tools.node.major >= r.node) return { dir: STANDARD.includes(tools.node.dir) ? null : tools.node.dir, install: false };
  return { dir: `${sh.nodeHome(home)}/bin`, install: true };
}

const pathLine = (dir: string | null) => (dir ? [`export PATH=${sh.q(dir)}:"$PATH"`] : []);

/** Servisin çalıştıracağı betik. */
export const startLines = (p: Project) => [
  "#!/bin/sh",
  `cd ${sh.q(p.cwd ? `${p.dir}/${p.cwd}` : p.dir)} || exit 1`,
  ...pathLine(p.nodeDir),
  ...(p.port ? [`export PORT=${p.port}`] : []),
  ...(p.node ? ["export NODE_ENV=production"] : []),
  p.start,
];

function dockerLines(p: Project, env: boolean): string[] {
  const u = sh.unitName(p.name);
  if (p.kind === "compose") return [`docker compose -p ${u} up -d --build`];
  return [
    `docker build -t ${u} .`,
    // Yeni imaj hazır olmadan çalışan kapsayıcıya dokunulmaz.
    `docker rm -f ${u} 2>/dev/null || true`,
    `docker run -d --name ${u} --restart unless-stopped${p.port ? ` -p ${p.port}:${p.inner ?? p.port}` : ""}${env ? " --env-file .env" : ""} ${u}`,
  ];
}

/**
 * Projeyi kurup başlatan adımlar, çalışacakları sırayla. Onay ekranı da çalıştıran da bu listeyi kullanır:
 * gösterilenden başka bir şey çalışmaz.
 */
export function steps(p: Project, on: { home: string; user: string; root: boolean; tools: Tools | null; env: boolean }): Step[] {
  const state = sh.projectHome(on.home, p.name);
  const cwd = p.cwd ? `${p.dir}/${p.cwd}` : p.dir;
  const out: Step[] = [];
  const add = (s: Pick<Step, "id" | "title" | "lines" | "command"> & Partial<Step>) => out.push({ sudo: false, timeout: 1800, foreign: [], ...s });
  const install = on.tools !== null && pickNode(p, on.tools, on.home).install;
  const docker = p.kind !== "service";

  const packages = [...p.packages];
  if (on.tools) {
    if (install && !on.tools.curl) packages.push("curl", "ca-certificates");
    if (docker && !on.tools.docker) packages.push("docker.io", "docker-buildx", "docker-compose-v2");
    else if (p.kind === "compose" && !on.tools.compose) packages.push("docker-buildx", "docker-compose-v2");
    if (/^python3\b/.test(p.start) && !on.tools.python) packages.push("python3");
  }
  if (packages.length) {
    const list = [...new Set(packages)].map(sh.q).join(" ");
    const apt = [sh.waitForApt(t("The server is installing something else, for example automatic updates. Waiting for it to finish.")), "apt-get update", `DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y ${list}`];
    const service = packages.includes("docker.io") ? ["systemctl enable --now docker"] : [];
    add({ id: "packages", title: t("Install Ubuntu packages"), lines: [`apt-get install ${list}`, ...service], command: sh.projectSetup(state, "/", [...apt, ...service]), sudo: true });
  }
  if (install) add({ id: "node", title: t("Download Node.js {0} to your home folder", NODE_LINE), lines: [`curl -O https://nodejs.org/dist/latest-v${NODE_LINE}.x/…`, "sha256sum -c SHASUMS256.txt"], command: sh.projectSetup(state, on.home, installNode(on.home)) });

  const setup = docker ? dockerLines(p, on.env) : p.setup;
  if (setup.length) {
    add({
      id: "setup", title: docker ? t("Build and start with Docker") : t("Set up the project"), lines: setup, foreign: p.setup,
      command: sh.projectSetup(state, cwd, [...pathLine(p.nodeDir), ...setup]), sudo: docker && p.sudo, timeout: 3600,
    });
  }
  if (!docker) {
    add({ id: "script", title: t("Write the start script"), lines: startLines(p).slice(1), foreign: [p.start], command: sh.startScript(state, startLines(p)) });
    add({
      id: "unit", title: t("Run it as a service, also after a reboot"), lines: [`systemctl enable ${sh.unitName(p.name)}`, `systemctl restart ${sh.unitName(p.name)}`],
      command: sh.installUnit(p.name, on.user, `${state}/start.sh`), sudo: true, timeout: 120,
    });
  }
  return out;
}

/** Kaydedilmeden önce ve sunucudan okunurken aynı denetim. Hatalıysa nedeni, değilse null. */
export function problem(p: Project): string | null {
  if (!isSlug(p.name)) return t("The name may only have lowercase English letters, digits and dashes.");
  if (!p.dir.startsWith("/") || /[\0\n]/.test(p.dir)) return t("Write the folder on the server as a full path.");
  if (sh.isVital(p.dir)) return t("Pick a folder of its own for the project, not a system folder.");
  if (p.cwd && !isInside(p.cwd)) return t("The subfolder must be inside the project.");
  if (p.port !== null && !(Number.isInteger(p.port) && p.port > 0 && p.port < 65536)) return t("The port must be a number between 1 and 65535.");
  if (p.kind === "service" && p.port !== null && p.port < 1024) return t("Ports below 1024 need root. Pick a higher one, for example 8080.");
  if (!p.packages.every(sh.isPackage)) return t("This is not a valid package name: {0}", p.packages.find((x) => !sh.isPackage(x)));
  if (p.kind === "service" && !p.start.trim()) return t("Write the command that starts the project.");
  if ([...p.setup, p.start].some((c) => /[\0\r\n]/.test(c))) return t("Each command must be on one line.");
  return null;
}

/** Tek satırlık kayıt. Ortam değişkenleri ve parolalar buraya girmez. */
export function record(p: Project): string {
  const { name, dir, kind, label, cwd, packages, node, nodeDir, setup, start, port, inner, sudo } = p;
  return `${JSON.stringify({ v: 1, name, dir, kind, label, cwd, packages, node, nodeDir, setup, start, port, inner, sudo })}\n`;
}

export function parseRecord(line: string): Project | null {
  try {
    const v = JSON.parse(line) as Record<string, unknown>;
    const text = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
    const list = (k: string) => (Array.isArray(v[k]) ? (v[k] as unknown[]).filter((x) => typeof x === "string") : []);
    const number = (k: string) => (typeof v[k] === "number" ? (v[k] as number) : null);
    const kind = text("kind");
    if (kind !== "service" && kind !== "compose" && kind !== "container") return null;
    const p: Project = {
      name: text("name"), dir: text("dir"), kind, label: text("label"), cwd: text("cwd"), packages: list("packages"), node: number("node") ?? 0,
      nodeDir: text("nodeDir") || null, setup: list("setup"), start: text("start"), port: number("port"), inner: number("inner"), sudo: v.sudo === true,
    };
    return problem(p) ? null : p;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ dikkat isteyen komutlar

const RISKS: [RegExp, Key][] = [
  [/\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?\S*sh\b|\b(?:ba|z|da)?sh\b.*[<$]\(\s*(?:curl|wget)/, "downloads a script and runs it"],
  [/\bsudo\b|\bsu\s|\bdoas\b|\bpkexec\b/, "asks for administrator rights"],
  [/\brm\s+(?:-\S+\s+)*(?:--\s+)?["']?(?:\/|~|\$HOME|\.\.)/, "deletes something outside the project"],
  [/(?:^|[\s"'=<>:@])(?:~|\$HOME|\/root|\/home\/[^/\s]+)\/\.(?:ssh|aws|config|gnupg|docker|kube|bashrc|profile|bash_|terdesk)|authorized_keys|id_rsa|id_ed25519/, "touches keys or settings in your home folder"],
  [/(?:>|\btee\b|\bcp\b|\bmv\b|\bln\b|\bsed\s+-i).*\s?\/(?:etc|usr|bin|sbin|lib|boot|var\/spool)\b|\bcrontab\b|\bsystemctl\b|\buseradd\b|\busermod\b|\biptables\b|\bufw\b/, "changes system settings"],
  [/\bbase64\s+(?:-d|--decode)|\beval\b|\bxxd\s+-r|\\x[0-9a-f]{2}.*\\x[0-9a-f]{2}/i, "hides what it really runs"],
  [/\/dev\/tcp\/|\bnc\b.*\s-\w*[ec]|\bncat\b|\bsocat\b|\bxmrig\b|stratum\+tcp/, "opens a hidden connection"],
  [/\.env\b.*(?:curl|wget|https?:)|(?:curl|wget)\b.*(?:\s-(?:d|F|T)|--data|--form|--upload-file|--post)/, "sends data to another address"],
  [/\bdd\b.*\bof=|\bmkfs|\bchmod\s+(?:-R\s+)?0?777|:\(\)\s*\{/, "can damage the server"],
];
/** Bilinen kalıplar; temiz çıkması komutun güvenli olduğunu kanıtlamaz, o yüzden onayın yerine geçmez. */
export const risks = (command: string): string[] => RISKS.filter(([re]) => re.test(command)).map(([, why]) => t(why));

// ------------------------------------------------------------ değişenleri gönderme

export type Stamp = { size: number; mtime: number };

/** Sunucuya giden dosyaların listesi: "boyut zaman yol". */
export const manifest = (files: Iterable<[string, Stamp]>) => [...files].map(([path, s]) => `${s.size} ${s.mtime} ${path}\n`).join("");

export function parseManifest(text: string): Map<string, Stamp> {
  const out = new Map<string, Stamp>();
  for (const l of text.split("\n")) {
    const m = /^(\d+) (\d+) (.+)$/.exec(l);
    // Liste silinecek dosyaları da belirler; klasörün dışını gösteren satır yok sayılır.
    if (m && isInside(m[3]!)) out.set(m[3]!, { size: Number(m[1]), mtime: Number(m[2]) });
  }
  return out;
}

const same = (a: Stamp | undefined, b: Stamp | undefined) => a !== undefined && b !== undefined && a.size === b.size && a.mtime === b.mtime;

export interface Changes {
  send: FolderFile[];
  remove: string[];
  /** Sunucuda da değişmiş: kullanıcı istemedikçe üzerine yazılmaz ve silinmez (veritabanı dosyası olabilir). */
  clash: string[];
}

export const changed = (folder: Folder, old: Map<string, Stamp>) => ({
  send: folder.files.filter((f) => !same(f, old.get(f.path))),
  remove: [...old.keys()].filter((p) => !folder.files.some((f) => f.path === p)),
});

/** `now`: adayların sunucudaki şu anki hali. */
export function compare(folder: Folder, old: Map<string, Stamp>, now: Map<string, Stamp>): Changes {
  const here = new Set(folder.files.map((f) => f.path));
  const touched = (path: string) => now.has(path) && !same(now.get(path), old.get(path));
  const send = folder.files.filter((f) => !same(f, old.get(f.path)));
  const remove = [...old.keys()].filter((p) => !here.has(p) && now.has(p));
  return { send, remove, clash: [...send.map((f) => f.path), ...remove].filter(touched) };
}

/** Silineceklerden, gelen bir dosyanın yolunu kapatanlar: dosyayken klasör olmuş ya da tersi. Bunlar önce silinmezse kopyalama durur. */
export function inTheWay(send: string[], remove: string[]): string[] {
  const above = (path: string) => path.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/"));
  const files = new Set(send);
  const dirs = new Set(send.flatMap(above));
  return remove.filter((r) => dirs.has(r) || above(r).some((d) => files.has(d)));
}

/** Güncellemeden sonraki liste: atlanan dosyalar eski kaydıyla kalır ki sonraki sefer yine sorulsun. */
export function nextManifest(folder: Folder, old: Map<string, Stamp>, held: Set<string>): Map<string, Stamp> {
  const out = new Map<string, Stamp>();
  for (const f of folder.files) {
    if (!held.has(f.path)) out.set(f.path, f);
    else if (old.has(f.path)) out.set(f.path, old.get(f.path)!);
  }
  for (const p of held) if (!out.has(p) && old.has(p)) out.set(p, old.get(p)!);
  return out;
}

// ------------------------------------------------------------ durum

export interface Listening {
  port: number;
  /** Yalnızca sunucunun kendisinden ulaşılıyor. */
  local: boolean;
}
/** new: kaydı var ama kurulumu hiç tamamlanmamış. */
export type ProjectState = "new" | "setup" | "running" | "starting" | "failed" | "stopped" | "unknown";

export interface Overview {
  projects: Project[];
  busy: Set<string>;
  services: Map<string, Service>;
  ports: Map<string, Listening[]>;
}

export function parseProjects(out: string): Overview {
  const [records, busy, units, files, processes, sockets] = parts(out);
  const services = new Map(parseServices(`${units ?? ""}${SECTION}\n${files ?? ""}`).map((s) => [s.unit.replace(/\.service$/, ""), s]));
  const owner = new Map<string, string>();
  for (const l of lines(processes)) {
    const m = /^\s*(\d+) .*\/(terdesk-[a-z0-9-]+)\.service/.exec(l);
    if (m) owner.set(m[1]!, m[2]!);
  }
  const ports = new Map<string, Listening[]>();
  for (const l of lines(sockets)) {
    const address = l.trim().split(/\s+/)[3] ?? "";
    const local = /^(?:127\.|\[::1\]|\[::ffff:127\.)/.test(address);
    for (const unit of new Set([...l.matchAll(/pid=(\d+)/g)].map((m) => owner.get(m[1]!)))) {
      if (!unit) continue;
      const list = ports.get(unit) ?? [];
      const port = portOf(address);
      const known = list.find((x) => x.port === port);
      if (known) known.local &&= local;
      else list.push({ port, local });
      ports.set(unit, list);
    }
  }
  return {
    projects: lines(records).flatMap((l) => parseRecord(l) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
    busy: new Set(lines(busy)), services, ports,
  };
}

/** `containers` null ise Docker'ın durumu okunamamıştır. */
export function stateOf(p: Project, o: Overview, containers: Container[] | null): { state: ProjectState; ports: Listening[] } {
  const u = sh.unitName(p.name);
  if (p.kind === "service") {
    const s = o.services.get(u);
    const state: ProjectState = o.busy.has(p.name) ? "setup" : !s ? "new" : s.active === "inactive" || s.active === "deactivating" ? "stopped" : s.active === "active" ? "running" : s.active === "failed" ? "failed" : "starting";
    return { state, ports: o.ports.get(u) ?? [] };
  }
  if (o.busy.has(p.name)) return { state: "setup", ports: [] };
  if (!containers) return { state: "unknown", ports: [] };
  const own = containers.filter((c) => (p.kind === "compose" ? c.project === u : c.name === u));
  const ports = own.flatMap((c) => [...c.ports.matchAll(/([\d.]+):(\d+)->/g)].map((m) => ({ port: Number(m[2]), local: m[1]!.startsWith("127.") })));
  const any = (...states: string[]) => own.some((c) => states.includes(c.state));
  if (own.length === 0) return { state: "new", ports };
  return { state: any("restarting", "dead") ? "failed" : any("running") ? "running" : "stopped", ports };
}

/** Tarayıcıda açılacak kapı: beklenen açıksa o, değilse projenin kendi seçtiği. */
export const mainPort = (p: Project, ports: Listening[]) => ports.find((x) => x.port === p.port) ?? [...ports].sort((a, b) => a.port - b.port)[0] ?? null;
export const address = (host: string, port: number) => `http://${host.includes(":") ? `[${host.replace(/^\[|\]$/g, "")}]` : host}:${port}`;
