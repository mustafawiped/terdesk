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
