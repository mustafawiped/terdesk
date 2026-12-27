// Arayüzdeki her eylemin sunucudaki karşılığı. Buradaki her işlev düz bir kabuk komutu döndürür;
// kullanıcıya gösterilen komutla çalıştırılan komut aynı metindir.

/** POSIX tek tırnaklama. Sade metinler okunaklı kalsın diye tırnaksız bırakılır. */
export function q(s: string): string {
  return /^[A-Za-z0-9_\/.,:=@%+-]+$/.test(s) && !s.startsWith("-") ? s : `'${s.replaceAll("'", `'\\''`)}'`;
}

export const SECTION = "==terdesk==";
const section = `echo ${SECTION}`;
const joined = (...parts: string[]) => parts.join(`; ${section}; `);

export const MAX_EDIT = 2 * 1024 * 1024;
export const MAX_IMAGE = 10 * 1024 * 1024;

/** Betiklerin arayüze anlam taşıyan çıkış kodları. */
export const EXIT = { exists: 17, tooBig: 27, notFile: 28, short: 29, changed: 30 } as const;

export const probe = () =>
  `printf '%s\\0' "$(hostname)" "$(id -un)" "$(id -u)" "$HOME" ` +
  `"$(. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME")" "$(uname -r)" ` +
  `"$(for c in systemctl journalctl docker apt-get sudo; do command -v $c >/dev/null 2>&1 && echo $c; done)" ` +
  `"$(for d in /etc /var/log /var/www /srv /opt; do [ -d $d ] && echo $d; done)"`;

// ------------------------------------------------------------ dosyalar

export const list = (dir: string) =>
  `find -H ${q(dir === "/" ? "/" : `${dir}/`)} -mindepth 1 -maxdepth 1 -printf '%y\\0%Y\\0%m\\0%u\\0%g\\0%s\\0%T@\\0%f\\0%l\\0'`;

export const mkdir = (path: string) => `mkdir -- ${q(path)}`;
export const newFile = (path: string) => `set -C; : > ${q(path)}`;

const refuseExisting = (path: string) =>
  `if [ -e ${q(path)} ] || [ -L ${q(path)} ]; then exit ${EXIT.exists}; fi; `;

export const move = (from: string, to: string) => `${refuseExisting(to)}mv -T -- ${q(from)} ${q(to)}`;
export const copy = (from: string, to: string) => `${refuseExisting(to)}cp -a -T -- ${q(from)} ${q(to)}`;
export const remove = (paths: string[]) => `rm -r -- ${paths.map(q).join(" ")}`;
export const chmod = (mode: string, path: string) => `chmod ${q(mode)} -- ${q(path)}`;
export const chown = (owner: string, path: string) => `chown -- ${q(owner)} ${q(path)}`;
export const diskUsage = (path: string) => `du -sb -- ${q(path)}`;

/** İlk satır değişiklik zamanı, ikinci satır yazılabilir mi (1/0), gerisi dosyanın kendisi. */
export const readFile = (path: string) => {
  const p = q(path);
  return (
    `[ -f ${p} ] || { [ -e ${p} ] && exit ${EXIT.notFile}; }; s=$(stat -L -c %s -- ${p}) || exit 1; ` +
    `[ "$s" -le ${MAX_EDIT} ] || exit ${EXIT.tooBig}; stat -L -c %y -- ${p}; ` +
    `if [ -w ${p} ]; then echo 1; else echo 0; fi; cat -- ${p}`
  );
};

/**
 * Üzerine yazmak dosyayı önce boşaltır: disk doluysa eskisi gider, yenisi sığmaz. O yüzden yer önceden ölçülür.
 * Eski içeriğin kapladığı yer de sayılır; ayrılmış payı yalnızca root kullanabilir. /proc gibi disksiz yerlerde bakılmaz.
 */
const mustFit = (path: string, bytes: number) =>
  `set -- $(stat -f -c "%b %S %$([ "$(id -u)" = 0 ] && echo f || echo a)" -- ${q(path)}) $(stat -L -c %s -- ${q(path)}); ` +
  `[ "$1" -eq 0 ] || [ $(( $3 * $2 + ($4 + $2 - 1) / $2 * $2 )) -ge ${bytes} ] || { echo 'No space left on device' >&2; exit 1; }; `;

/**
 * İçerik önce geçici dosyaya iner; boyutu tutmazsa asıl dosyaya dokunulmaz. `cat >` ile yazmak
 * dosyanın sahibini, izinlerini ve bağlantılarını korur. Süre dolarsa gelen TERM, yazma başladıysa beklenir.
 */
export const saveFile = (path: string, bytes: number, expectedMtime: string | null) => {
  const p = q(path);
  const unchanged =
    expectedMtime === null ? "" : `[ "$(stat -L -c %y -- ${p})" = ${q(expectedMtime)} ] || exit ${EXIT.changed}; `;
  return (
    `t=$(mktemp) || exit 1; trap 'rm -f "$t"' EXIT; trap 'exit 1' TERM; cat > "$t"; ` +
    `[ "$(stat -c %s "$t")" -eq ${bytes} ] || exit ${EXIT.short}; ${unchanged}` +
    `if [ -e ${p} ]; then ${mustFit(path, bytes)}fi; trap '' TERM; ` +
    `cat "$t" > ${p} && stat -L -c %y -- ${p}`
  );
};

export const readImage = (path: string) => {
  const p = q(path);
  return `[ "$(stat -L -c %s -- ${p})" -le ${MAX_IMAGE} ] || exit ${EXIT.tooBig}; base64 -w0 -- ${p}`;
};

/**
 * Yükleme yarım dosyaya yapılır, ancak boyutu tutarsa yerine konur. Yarım dosya mesajdan önce silinir:
 * iptalde karşı uç kapalı olduğundan mesajı yazmak betiği SIGPIPE ile bitirir ve `trap` hiç çalışmaz.
 */
export const receive = (target: string, bytes: number) => {
  const t = q(target);
  return (
    `p=${q(target + ".terdesk-yarim")}; trap 'rm -f -- "$p"' EXIT; cat > "$p" || exit 1; ` +
    `[ "$(stat -c %s -- "$p")" -eq ${bytes} ] || { rm -f -- "$p"; echo 'The file arrived incomplete.' >&2; exit ${EXIT.short}; }; ` +
    `if [ -e ${t} ]; then ${mustFit(target, bytes)}cat -- "$p" > ${t}; else mv -T -- "$p" ${t}; fi`
  );
};

export const send = (path: string) => `cat -- ${q(path)}`;
export const sendFolder = (path: string) => `tar -C ${q(dirname(path))} -czf - -- ${q(basename(path))}`;

// ------------------------------------------------------------ yollar

export function join(dir: string, name: string): string {
  return dir === "/" ? `/${name}` : `${dir}/${name}`;
}

export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

export function basename(path: string): string {
  return path === "/" ? "/" : path.slice(path.lastIndexOf("/") + 1);
}

/** Elle yazılan yolu mutlak ve sade hale getirir. */
export function resolve(cwd: string, home: string, input: string): string {
  let p = input.trim();
  if (p === "~" || p.startsWith("~/")) p = home + p.slice(1);
  else if (!p.startsWith("/")) p = `${cwd}/${p}`;
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return `/${out.join("/")}`;
}

/** Silinmesi sunucuyu çökertebilecek yollar: kök ve hemen altındaki klasörler. */
export const isVital = (path: string) => path.split("/").filter(Boolean).length <= 1;

/** "rapor.txt" varsa "rapor (kopya).txt", o da varsa "rapor (kopya 2).txt". */
export function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 1; ; i++) {
    const next = `${stem} (kopya${i > 1 ? ` ${i}` : ""})${ext}`;
    if (!taken.has(next)) return next;
  }
}

// ------------------------------------------------------------ sistem

export const stats = () =>
  joined(
    "grep '^cpu' /proc/stat",
    "cat /proc/meminfo",
    "cat /proc/loadavg /proc/uptime",
    "df -PTB1 2>/dev/null",
    "cat /proc/net/dev",
    "date '+%H:%M %Z'",
  );

export const processes = () =>
  joined(
    "cat /proc/[0-9]*/stat 2>/dev/null",
    "ps -eww -o pid= -o user:32= -o rss= -o etimes= -o args=",
    "grep '^cpu ' /proc/stat",
  );

export const kill = (pid: number, signal: "TERM" | "KILL") => `kill -${signal} ${Math.trunc(pid)}`;

export const services = () =>
  joined(
    "systemctl list-units --type=service --all --no-pager --no-legend --plain --full",
    "systemctl list-unit-files --type=service --no-pager --no-legend --plain --full",
  );

export type ServiceAction = "start" | "stop" | "restart" | "enable" | "disable";
export const service = (action: ServiceAction, unit: string) => `systemctl ${action} -- ${q(unit)}`;
export const serviceInfo = (unit: string) =>
  `systemctl show -p MainPID -p ActiveEnterTimestamp -p MemoryCurrent -p FragmentPath -p Result -- ${q(unit)}`;
export const journal = (unit: string) => `journalctl -u ${q(unit)} -n 300 --no-pager -o short-iso`;

// ------------------------------------------------------------ paketler

export const isPackage = (name: string) => /^[a-z0-9][a-z0-9+.:-]*$/.test(name);
export const installed = () =>
  "dpkg-query -W -f='${db:Status-Abbrev}\\t${Package}\\t${Version}\\t${Installed-Size}\\t${binary:Summary}\\n'";
/** apt-cache düzenli ifade bekler; "c++" gibi adlar olduğu gibi aransın diye özel karakterler kaçırılır. */
export const searchPackages = (term: string) => `apt-cache search -- ${q(term.replace(/[.*+?^$()[\]{}|\\]/g, "\\$&"))}`;

const admin = (root: boolean) => (root ? "" : "sudo ");
/** Ubuntu o sırada kendi güncellemesini kuruyorsa hata vermek yerine bitmesini bekler. */
const apt = (root: boolean) => `${admin(root)}apt-get -o DPkg::Lock::Timeout=600`;
export const aptUpdate = (root: boolean) => `${admin(root)}apt-get update`;
/** Yeni çekirdekler yeni paket olarak gelir; `--with-new-pkgs` olmadan hiç kurulmazlar. */
export const aptUpgrade = (root: boolean) => `${apt(root)} upgrade --with-new-pkgs`;
export const aptInstall = (root: boolean, name: string) => `${apt(root)} install ${q(name)}`;
/** Paketleri "elle kuruldu" diye işaretlemeden yalnızca günceller. */
export const aptUpgradeOnly = (root: boolean, names: string[]) => `${apt(root)} install --only-upgrade ${names.map(q).join(" ")}`;
export const aptAutoremove = (root: boolean) => `${apt(root)} autoremove`;
export const aptFix = (root: boolean) => `${apt(root)} --fix-broken install`;
export const dpkgFinish = (root: boolean) => `${admin(root)}dpkg --configure -a`;
export const aptRemove = (root: boolean, name: string) => `${apt(root)} remove ${q(name)}`;

// ------------------------------------------------------------ güncellemeler

const simulate = "apt-get -s -o Debug::NoLocking=1";
/** Yalnızca okur, yetki istemez. Prova çıktısı, listedekilerden hangilerinin gerçekten kurulacağını söyler. */
export const updates = () =>
  joined(
    "apt list --upgradable 2>/dev/null",
    `${simulate} upgrade --with-new-pkgs 2>/dev/null`,
    `${simulate} autoremove 2>/dev/null | grep '^Remv '`,
    "[ -e /run/reboot-required ] && { echo yes; sort -u /run/reboot-required.pkgs 2>/dev/null; }",
    "stat -c %Y /var/lib/apt/lists/partial /var/lib/apt/periodic/update-success-stamp 2>/dev/null",
    // `dpkg --audit` yetki istiyor. Kurulum sürerken paketler zaten yarımdır, o yüzden önce ona bakılır.
    "if pgrep -x 'apt|apt-get|dpkg' >/dev/null; then echo busy; else dpkg-query -W -f='${db:Status-Abbrev} ${Package}\n' | grep '^.[UHFWt]'; ls /var/lib/dpkg/updates; fi",
    "apt-config dump APT::Periodic; dpkg-query -W -f='${db:Status-Abbrev}\n' unattended-upgrades 2>/dev/null",
    "command -v do-release-upgrade",
    "date +%s",
  );
export const releaseCheck = () => "do-release-upgrade -c";
export const releaseUpgrade = (root: boolean) => `${admin(root)}do-release-upgrade`;
export const reboot = () => "systemctl reboot";
export const AUTO_FILE = "/etc/apt/apt.conf.d/20auto-upgrades";
export const autoUpdates = (on: boolean) =>
  `printf '%s\n' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "${on ? 1 : 0}";' > ${AUTO_FILE}`;

// ------------------------------------------------------------ docker

/** İkinci bölüm hangi kapsayıcının hangi imajı, birimi ve ağı kullandığını verir. */
export const containers = () =>
  `docker ps -a --no-trunc --format '{{json .}}' && { ${section}; docker ps -aq --no-trunc | xargs -r docker inspect --format ` +
  `'{{.Id}}|{{.Image}}|{{range .Mounts}}{{if .Name}}{{.Name}} {{end}}{{end}}|{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}'; true; }`;
export const containerStats = () => "docker stats --no-stream --no-trunc --format '{{json .}}'";
export type ContainerAction = "start" | "stop" | "restart" | "rm";
export const container = (action: ContainerAction, name: string) => `docker ${action} ${q(name)}`;
export const containerLogs = (name: string) => `docker logs --tail 300 --timestamps ${q(name)} 2>&1`;
export const containerShell = (name: string, sudo: boolean) =>
  `${admin(!sudo)}docker exec -it ${q(name)} sh -c 'command -v bash >/dev/null && exec bash || exec sh'`;

export const images = () => "docker images --no-trunc --format '{{json .}}'";
export const imageConfig = (id: string) => `docker image inspect --format '{{json .Config}}' ${q(id)}`;
export const imageRemove = (ref: string) => `docker rmi ${q(ref)}`;
export const isImage = (name: string) => /^[a-z0-9][a-zA-Z0-9._\/:@-]*$/.test(name);
export const imagePull = (ref: string, sudo: boolean) => `${admin(!sudo)}docker pull ${q(ref)}`;

export interface RunSpec {
  image: string;
  name: string;
  ports: string[];
  env: string[];
  mounts: string[];
  restart: boolean;
}
export const containerRun = (r: RunSpec) =>
  [
    "docker run -d",
    r.name && `--name ${q(r.name)}`,
    r.restart && "--restart unless-stopped",
    ...r.ports.map((p) => `-p ${q(p)}`),
    ...r.env.map((e) => `-e ${q(e)}`),
    ...r.mounts.map((m) => `-v ${q(m)}`),
    q(r.image),
  ].filter(Boolean).join(" ");

export const volumes = () => "docker volume ls --format '{{json .}}'";
/** Birimlerin boyutunu Docker tek tek sayar; büyük birimlerde uzun sürebilir. */
export const volumeSizes = () => "docker system df -v --format '{{json .Volumes}}'";
export const volumeRemove = (name: string) => `docker volume rm ${q(name)}`;
export const networks = () => "docker network ls --no-trunc --format '{{json .}}'";
export const networkRemove = (name: string) => `docker network rm ${q(name)}`;

export const dockerUsage = () => "docker system df --format '{{json .}}'";
export type Prune = "containers" | "dangling" | "images" | "cache";
/** Birimler bilerek yok: eski Docker sürümlerinde `volume prune` adlı birimleri de siler. */
export const prune = (what: Prune) =>
  ({ containers: "docker container prune -f", dangling: "docker image prune -f", images: "docker image prune -a -f", cache: "docker builder prune -f" })[what];

// ------------------------------------------------------------ projeler

/** Her projenin kaydı, betikleri ve kurulum kaydı burada durur; projenin kendi klasörüne bir şey eklenmez. */
export const projectHome = (home: string, name: string) => `${home}/.terdesk/projects/${name}`;
export const nodeHome = (home: string) => `${home}/.terdesk/node`;
export const unitName = (name: string) => `terdesk-${name}`;

/** Projeyi çalıştırmak için sunucuda neler var: Node, Docker, curl, Python, dolu kapılar, alınmış adlar. */
export const toolbox = (home: string) =>
  joined(
    `n=${q(`${nodeHome(home)}/bin/node`)}; [ -x "$n" ] || n=$(command -v node) || ` +
      `n=$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -V | tail -n 1); [ -n "$n" ] && { echo "$n"; "$n" -v; }`,
    "command -v docker >/dev/null && { docker info >/dev/null 2>&1 && echo ready || echo sudo; docker compose version --short 2>/dev/null; }",
    "command -v curl; command -v python3 >/dev/null && python3 -V",
    "ss -ltnH 2>/dev/null",
    `ls -A ${q(`${home}/.terdesk/projects`)} 2>/dev/null`,
  );

/** Arşiv önce yan klasöre açılır, ancak tamamı geldiyse yerine konur. Var olan bir şeyin üstüne yazmaz. */
export const receiveFolder = (dir: string) => {
  const d = q(dir);
  return (
    `if [ -e ${d} ] || [ -L ${d} ]; then echo 'File exists' >&2; exit ${EXIT.exists}; fi; p=${q(`${dir}.terdesk-yarim`)}; ` +
    `rm -rf -- "$p"; trap 'rm -rf -- "$p"' EXIT; mkdir -p -- "$p" && tar -xzf - -C "$p" --no-same-owner && mv -T -- "$p" ${d}`
  );
};

/** Değişen dosyalar. Arşivin tamamı açılmadan çalışan projeye dokunulmaz. */
export const receiveChanges = (dir: string, state: string) =>
  `p=${q(`${state}/gelen`)}; rm -rf -- "$p"; trap 'rm -rf -- "$p"' EXIT; mkdir -p -- "$p" && tar -xzf - -C "$p" --no-same-owner && ` +
  `cp -a --remove-destination -- "$p"/. ${q(`${dir}/`)}`;

/** Yollar girdiden, aralarında NUL ile gelir. */
export const removeListed = (dir: string) => `cd ${q(dir)} && xargs -0 -r rm -f --`;
/** Aynısı; boşalan üst klasörleri de kaldırır ki yerlerine dosya konabilsin. İçinde başka dosya kalan klasöre dokunulmaz. */
export const clearListed = (dir: string) =>
  `cd ${q(dir)} && xargs -0 -r sh -c 'rm -f -- "$@" || exit; for f; do case $f in */*) rmdir -p --ignore-fail-on-non-empty -- "\${f%/*}" 2>/dev/null;; esac; done; true' sh`;
/** Çıktısı gönderim listesiyle aynı biçimdedir: boyut, zaman, yol. Olmayan dosyalar ve klasörler (kipi 4 ile başlar) atlanır. */
export const statListed = (dir: string) => `cd ${q(dir)} && xargs -0 -r stat -c '%f %s %Y %n' -- 2>/dev/null | sed '/^4... /d; s/^[^ ]* //'; true`;

/** Küçük bir kayıt dosyasını girdiden yazar; eksik gelirse eskisi kalır. Yalnızca sahibi okuyabilir. */
export const writeRecord = (path: string, bytes: number) => {
  const p = q(path);
  const t = q(`${path}.yeni`);
  return `umask 077; mkdir -p -- ${q(dirname(path))} && cat > ${t} && [ "$(stat -c %s -- ${t})" -eq ${bytes} ] && mv -T -- ${t} ${p}`;
};
export const readRecord = (path: string) => `cat -- ${q(path)} 2>/dev/null; true`;

/**
 * Kurulum satırlarını çalıştırır, çıktıyı dosyaya yazar: bağlantı kopsa da sürer ve sonradan okunabilir.
 * Üst süreç `timeout`: ona gönderilen TERM, başlattığı her şeyi bitirir.
 */
export const projectSetup = (state: string, dir: string, lines: string[]) =>
  `terdesk=${q(state)}; mkdir -p -- "$terdesk" && cd ${q(dir)} || exit 1; rm -f -- "$terdesk/setup.log"; echo "$PPID" > "$terdesk/pid"; ` +
  `trap 'rm -f -- "$terdesk/pid"' EXIT; trap 'exit 143' TERM; exec > "$terdesk/setup.log" 2>&1\nset -ex\n${lines.join("\n")}`;
/**
 * Başka bir apt bitene kadar, en çok 10 dakika bekler. Yeni açılan sunucuda otomatik güncelleme çalışıyor olur ve
 * `DPkg::Lock::Timeout` yalnızca dpkg kilidini bekler; liste ve indirme kilitleri doluysa apt hemen hata verir.
 */
export const waitForApt = (told: string) =>
  "{ set +x; } 2>/dev/null; for i in $(seq 200); do held=; for f in /var/lib/apt/lists/lock /var/cache/apt/archives/lock; do " +
  'n=$(stat -c %i -- "$f" 2>/dev/null) || continue; if grep -q ":$n " /proc/locks; then held=1; fi; done; if [ -z "$held" ]; then break; fi; ' +
  `if [ "$i" = 1 ]; then echo ${q(told)}; fi; sleep 3; done; set -x`;
export const setupCancel = (state: string) => `kill -TERM "$(cat -- ${q(`${state}/pid`)})"`;
export const setupLog = (state: string) => `tail -n 400 -- ${q(`${state}/setup.log`)} 2>/dev/null; true`;

const writeLines = (path: string, lines: string[]) => `printf '%s\n' ${lines.map((l) => `'${l.replaceAll("'", `'\\''`)}'`).join(" ")} > ${q(path)}`;
export const startScript = (state: string, lines: string[]) => `mkdir -p -- ${q(state)} && ${writeLines(`${state}/start.sh`, lines)}`;

const unitFile = (name: string) => `/etc/systemd/system/${unitName(name)}.service`;
/** Proje, bağlanan kullanıcının yetkisiyle çalışır; root yalnızca servisi tanıtır. */
export const installUnit = (name: string, user: string, script: string) =>
  `${writeLines(unitFile(name), [
    "[Unit]", `Description=${name} (TerDesk)`, "Wants=network-online.target", "After=network-online.target",
    // Sürekli çöken proje sonsuza dek yeniden başlatılmaz.
    "StartLimitIntervalSec=60", "StartLimitBurst=4", "",
    "[Service]", `User=${user}`, `ExecStart=/bin/sh "${script.replace(/["\\]/g, "\\$&").replaceAll("%", "%%")}"`,
    "Restart=on-failure", "RestartSec=3", "SuccessExitStatus=143", "",
    "[Install]", "WantedBy=multi-user.target",
  ])} && systemctl daemon-reload && systemctl enable -- ${unitName(name)}.service && ${restartUnit(name)}`;
/** Art arda çöktüğü için durdurulan servis, sayacı sıfırlanmadan yeniden başlamaz. */
const restartUnit = (name: string) =>
  `{ systemctl reset-failed -- ${unitName(name)}.service 2>/dev/null; systemctl restart -- ${unitName(name)}.service; }`;

export type ProjectKind = "service" | "compose" | "container";
/** Durdurulan servis sunucu açılınca da kapalı kalır. */
export const projectAction = (kind: ProjectKind, action: "start" | "stop" | "restart", name: string) => {
  const u = unitName(name);
  if (kind === "service") {
    return { start: `systemctl enable -- ${u}.service && ${restartUnit(name)}`, stop: `systemctl disable --now -- ${u}.service`, restart: restartUnit(name) }[action];
  }
  return kind === "compose" ? `docker compose -p ${u} ${action}` : `docker ${action} ${u}`;
};
export const projectLogs = (kind: ProjectKind, name: string) =>
  kind === "service" ? journal(`${unitName(name)}.service`)
    : kind === "compose" ? `docker compose -p ${unitName(name)} logs --tail 300 --timestamps --no-color 2>&1`
      : containerLogs(unitName(name));

/** Çalışan yanı kaldırır; projenin klasörü ve Docker birimleri kalır. */
export const projectRemove = (kind: ProjectKind, name: string, state: string) =>
  (kind === "service"
    ? `systemctl disable --now -- ${unitName(name)}.service; rm -f -- ${unitFile(name)}; systemctl daemon-reload; `
    : kind === "compose" ? `docker compose -p ${unitName(name)} down && ` : `docker rm -f ${unitName(name)}; `) + `rm -r -- ${q(state)}`;

const HEAVY = ["node_modules", ".git", ".venv", "venv", "__pycache__", ".next", "target"];
/** Sunucudaki proje dosyaları: boyut ve yol. */
export const projectFiles = (dir: string) =>
  `cd ${q(dir)} && find . \\( ${HEAVY.map((n) => `-name ${n}`).join(" -o ")} \\) -prune -o -type f -printf '%s %P\\n' | head -n 2000`;
export const readSome = (dir: string, paths: string[]) => `cd ${q(dir)} && { ${joined(...paths.map((p) => `head -c 65536 -- ${q(p)}`))}; }`;
/** Çıktısı yalnızca yapay zekâya gidecek metinden bu değerleri silmek için okunur. */
export const readEnvFiles = (dir: string) =>
  `find ${q(dir)} \\( ${HEAVY.map((n) => `-name ${n}`).join(" -o ")} \\) -prune -o -type f \\( -iname .env -o -iname '.env.*' -o -iname '*.env' \\) -size -128k ` +
  `-exec sh -c 'for f; do cat -- "$f"; echo; done' sh {} + 2>/dev/null; true`;

/** Kayıtlar, süren kurulumlar, servislerin durumu ve hangi servisin hangi kapıyı dinlediği. */
export const projects = (home: string) =>
  joined(
    `cd ${q(`${home}/.terdesk/projects`)} 2>/dev/null || exit 0; for f in */project.json; do [ -f "$f" ] && { cat -- "$f"; echo; }; done`,
    `for f in */pid; do [ -f "$f" ] && [ -d "/proc/$(cat -- "$f")" ] && echo "\${f%/pid}"; done`,
    "systemctl list-units --type=service --all --no-pager --no-legend --plain --full 'terdesk-*' 2>/dev/null",
    "systemctl list-unit-files --type=service --no-pager --no-legend --plain --full 'terdesk-*' 2>/dev/null",
    "ps -eww -o pid=,cgroup= | grep terdesk-",
    "ss -ltnpH 2>/dev/null",
  );
