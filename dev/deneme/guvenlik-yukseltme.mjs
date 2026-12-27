// Güvenlik görevinin kendisi: bilerek eski kurulan PostgreSQL ve Next.js'i yükseltir, bozulanı geri alır, yarıda kalanı toparlar.
// Kullanım: node dev/deneme/guvenlik-yukseltme.mjs    (uygulama penceresi gerekmez; birkaç dakika sürer, internet ister)
// Sunucuda docker.io, docker-compose-v2, docker-buildx ve python3 gerekir. Yalnızca adı gd- ile başlayan kapsayıcılara dokunur.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { BOX, check, finish, ssh } from "./ortak.mjs";
import * as sh from "../../ui/src/lib/shell.ts";

const root = (c, input) => execFileSync("docker", ["exec", "-i", BOX, "sh", "-c", c], { encoding: "utf8", input: input ?? "", maxBuffer: 1 << 26, stdio: ["pipe", "pipe", "ignore"] });
const quiet = (c) => { try { return root(c); } catch (e) { return String(e.stdout ?? ""); } };
const source = readFileSync(new URL("../../ui/src/lib/guard.py", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const S = "/var/lib/terdesk/guvenlik";
if (quiet("[ -e /etc/terdesk/guvenlik.json ] && echo var").trim()) { console.log("Bu sunucuda güvenlik görevi zaten kurulu; önce kaldır."); process.exit(1); }
const wait = async (f, s) => { for (const end = Date.now() + s * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) if (f()) return true; return false; };
const count = (box, table) => quiet(`docker exec ${box} psql -U postgres -Atc 'select count(*) from ${table}'`).trim();
const version = (box) => quiet(`docker exec ${box} postgres --version`).match(/\d+\.\d+/)?.[0];
const next = () => quiet("cat /opt/gd-site/package.json").match(/"next": "([^"]+)"/)?.[1];
const site = () => quiet("curl -s -m 5 http://127.0.0.1:28190/").includes("site açık");
const clean = () => quiet(`docker compose -p gd-proje -f /opt/gd-proje/compose.yaml down -v; docker rm -fv gd-iyi gd-hasta gd-ucucu gd-site gd-iyi-terdesk-eski; docker volume rm gd-hasta; docker images -q 'terdesk-eski/gd-*' | xargs -r docker rmi -f; docker rmi -f gd-site; rm -rf /opt/gd-proje /opt/gd-site; ${sh.guardRemove()}; rm -f ${S}/yedek/gd-*; rmdir ${S}/yedek ${S}`);

clean();
const pg = "-e POSTGRES_PASSWORD=x";
root(`set -e
docker run -d --name gd-iyi --restart unless-stopped ${pg} postgres:16.3 >/dev/null
docker run -d --name gd-hasta ${pg} -v gd-hasta:/var/lib/postgresql/data --health-cmd 'postgres --version | grep -q "16\\.3"' --health-interval 2s --health-retries 2 postgres:16.3 >/dev/null
docker run -d --name gd-ucucu ${pg} -e PGDATA=/veri postgres:16.3 >/dev/null
mkdir -p /opt/gd-proje /opt/gd-site/app
printf 'services:\\n  db:\\n    image: postgres:16.3-alpine # not\\n    environment: {POSTGRES_PASSWORD: x}\\n    volumes: [veri:/var/lib/postgresql/data]\\nvolumes:\\n  veri:\\n' > /opt/gd-proje/compose.yaml
docker compose -p gd-proje -f /opt/gd-proje/compose.yaml up -d >/dev/null 2>&1
cd /opt/gd-site
echo 'export default function L({children}){return <html><body>{children}</body></html>}' > app/layout.js
echo 'export default function P(){return <h1>site açık</h1>}' > app/page.js
printf '{\\n  "name": "site",\\n  "private": true,\\n  "scripts": { "build": "next build", "start": "next start" },\\n  "dependencies": {\\n    "next": "15.1.0",\\n    "react": "19.0.0",\\n    "react-dom": "19.0.0"\\n  }\\n}\\n' > package.json
printf 'node_modules\\n.next\\n' > .dockerignore
echo 'if (require("fs").existsSync("/app/boz") && require("next/package.json").version !== "15.1.0") process.exit(1); require("child_process").spawn("npm", ["start"], { stdio: "inherit" });' > basla.js
printf 'FROM node:22-alpine\\nWORKDIR /app\\nCOPY package*.json ./\\nRUN npm ci --no-audit --no-fund\\nCOPY . .\\nRUN npm run build\\nCMD ["node","basla.js"]\\n' > Dockerfile
touch boz
docker run --rm -v $PWD:/w -w /w node:22-alpine npm install --package-lock-only --ignore-scripts --no-audit --no-fund >/dev/null 2>&1
printf 'services:\\n  site:\\n    build: .\\n    image: gd-site\\n    container_name: gd-site\\n    ports: ["127.0.0.1:28190:3000"]\\n    restart: unless-stopped\\n' > compose.yaml
docker compose -p gd-site up -d --build >/dev/null 2>&1`);
await wait(() => ["gd-iyi", "gd-hasta", "gd-ucucu", "gd-proje-db-1"].every((b) => quiet(`docker exec ${b} pg_isready -h 127.0.0.1 -U postgres`).includes("accepting")), 60);
for (const [b, n] of [["gd-iyi", 500], ["gd-hasta", 50], ["gd-ucucu", 5], ["gd-proje-db-1", 700]]) root(`docker exec ${b} psql -q -U postgres -c 'create table t as select generate_series(1,${n}) n'`);
check("deneme sitesi eski sürümle açılıyor", await wait(site, 30));

root(sh.guardScript(Buffer.byteLength(source)), source);
const others = ["ubuntu", ...quiet("docker ps --format '{{.Names}}'").split("\n").filter((n) => n && !n.startsWith("gd-")).map((n) => `kap:${n}`), ...quiet("ls /home/*/.terdesk/projects 2>/dev/null").split("\n").filter((x) => x && !x.endsWith(":")).map((n) => `proje:${n}`)];
const configure = (...skip) => root(sh.guardConfig({ on: true, hour: 4, level: "all", skip: [...others, ...skip], lang: "tr" }, "root"));
configure("kap:gd-site"); // Site derlemesi uzun sürer; çökme veritabanında denenir.
const strangers = () => quiet("docker ps --no-trunc --format '{{.Names}} {{.ID}}' | grep -v ^gd- | sort; apt-cache policy openssl | grep Installed");
const before = strangers();
const work = (...a) => quiet(`python3 -I ${sh.GUARD.script} calis ${a.join(" ")} 2>&1`);
const report = () => JSON.parse(quiet(`cat ${S}/rapor.json`) || "{}");
const issue = (id) => report().targets.find((t) => t.id === id)?.issues.find((i) => /PostgreSQL|Next/.test(i.package));

// ---- sunucu tam yükseltirken çökerse
execFileSync("docker", ["exec", "-d", BOX, "sh", "-c", `python3 -I ${sh.GUARD.script} calis > /tmp/gd.log 2>&1`]);
const caught = await wait(() => quiet("docker ps -a --format '{{.Names}}'").includes("-terdesk-eski") && quiet(`cat ${S}/yarim.json`).includes("gd-"), 240);
quiet("pkill -9 -f 'guvenlik.py calis'");
check("yükseltmenin ortasında öldürüldü", caught);
const half = quiet(`cat ${S}/yarim.json`).match(/"name": ?"(gd-[a-z]+)"/)?.[1] ?? "gd-iyi";
quiet(`python3 -I ${sh.GUARD.script} kurtar`);
check("yarım iş geri alınıyor", !quiet("docker ps -a --format '{{.Names}}'").includes("-terdesk-eski") && quiet(`docker inspect -f '{{.State.Running}}' ${half}`).trim() === "true" && !quiet(`ls ${S}`).includes("yarim.json"), half);
check("yarıda kalanın verisi yerinde", await wait(() => count(half, "t") === (half === "gd-iyi" ? "500" : "50"), 20));

// ---- asıl çalışma
configure();
const log = work("--yeniden");
const last = version("gd-iyi");
check("docker run ile açılan PostgreSQL yükseldi", last !== "16.3" && last?.startsWith("16."), last);
check("adsız birimdeki veri duruyor", count("gd-iyi", "t") === "500");
check("compose PostgreSQL yükseldi, dosyasında yalnız o satır değişti", version("gd-proje-db-1") === last && quiet("cat /opt/gd-proje/compose.yaml").includes(`image: postgres:${last}-alpine # not`));
check("compose verisi duruyor", count("gd-proje-db-1", "t") === "700");
check("önce yedek alınmış", quiet(`cd ${S}/yedek && for f in gd-iyi_* gd-proje*; do gzip -t $f && zcat $f | grep -c 'CREATE TABLE'; done`).trim().split("\n").every((n) => Number(n) >= 1));
check("yeni sürümde hastalanan eskiye döndü", version("gd-hasta") === "16.3" && count("gd-hasta", "t") === "50" && issue("kap:gd-hasta")?.state === "failed");
check("verisi birimde olmayana dokunulmadı", version("gd-ucucu") === "16.3" && count("gd-ucucu", "t") === "5" && issue("kap:gd-ucucu")?.state === "open", issue("kap:gd-ucucu")?.why);
check("açılmayan site eski haline döndü", site() && next() === "15.1.0" && issue("kap:gd-site")?.state === "failed", issue("kap:gd-site")?.why);
check("dışarıda bırakılanlara dokunulmadı", strangers() === before);

// ---- sorun giderilince
root(`rm /opt/gd-site/boz && cd /opt/gd-site && docker compose -p gd-site up -d --build >/dev/null 2>&1`);
await wait(site, 40);
work("--yeniden");
check("site aynı ana sürümde yükseldi ve yanıt veriyor", site() && /^15\.(?!1\.0)/.test(next() ?? ""), next());
const ids = quiet("docker ps -q --no-trunc | sort");
const lines = quiet(`wc -l < ${S}/gecmis.jsonl`);
work();
check("kapatacak bir şey kalmayınca hiçbir şey yapmıyor", quiet("docker ps -q --no-trunc | sort") === ids && quiet(`wc -l < ${S}/gecmis.jsonl`) === lines);
if (process.exitCode || !site()) console.log(log.slice(-3000));

quiet(sh.guardRemove());
check("kaldırınca yalnız yedekler kalıyor", quiet(`ls ${S}`).trim() === "yedek" && !quiet("ls /etc/systemd/system").includes("guvenlik-terdesk.timer"));
clean();
finish();
