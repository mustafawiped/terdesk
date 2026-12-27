// Arayüzdeki her eylemin sunucudaki karşılığı. Buradaki her işlev düz bir kabuk komutu döndürür;
// kullanıcıya gösterilen komutla çalıştırılan komut aynı metindir.

/** POSIX tek tırnaklama. Sade metinler okunaklı kalsın diye tırnaksız bırakılır. */
export function q(s: string): string {
  return /^[A-Za-z0-9_\/.,:=@%+-]+$/.test(s) && !s.startsWith("-") ? s : `'${s.replaceAll("'", `'\\''`)}'`;
}

export const SECTION = "==terdesk==";
const section = `echo ${SECTION}`;
const joined = (...parts: string[]) => parts.join(`; ${section}; `);
/**
 * `joined` ile aynı çıktı, ama bölümler aynı anda çalışır: sonrakinin yazdığı, öncekiler bitene kadar boruda bekler.
 * Geçici dosya gerekmez, disk doluyken de çalışır. Bölümler birbirinin değişkenlerini göremez ve girdi okuyamaz.
 */
const together = (first: string, ...rest: string[]) =>
  rest.reduce((before, part) => `{ ${part}; } </dev/null | { ${before}; ${section}; cat; }`, `{ ${first}; } </dev/null`);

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
    // Desen sunucuda süzülür; `--type` ise önce her türden bütün dosyaları okutur, iki kat sürer.
    "systemctl list-unit-files --no-pager --no-legend --plain --full '*.service'",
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
/**
 * Üç apt birden 300 MB kadar bellek ister. Boşta o kadar yoksa sıraya girerler; çıktı elde tutulur, çünkü kilidi tutan
 * dolu boruda beklerse sıradaki hiç başlayamazdı.
 */
const thrifty =
  `one() { if [ "$(awk '/^MemAvailable/ { print $2 }' /proc/meminfo)" -ge 700000 ]; then "$@"; else o=$(flock /etc/os-release "$@"); [ -z "$o" ] || printf '%s\\n' "$o"; fi; }; `;
/** Yalnızca okur, yetki istemez. Prova çıktısı, listedekilerden hangilerinin gerçekten kurulacağını söyler. */
export const updates = () =>
  thrifty +
  joined(
    // Üçü de bütün paketleri baştan hesaplar ve saniyeler sürer. Kurulum sürüyor mu diye bakan satır onların bitmesini bekler.
    together(
      "one apt list --upgradable 2>/dev/null",
      `one ${simulate} upgrade --with-new-pkgs 2>/dev/null`,
      `one ${simulate} autoremove 2>/dev/null | grep '^Remv '`,
    ),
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

/**
 * İkinci bölüm hangi kapsayıcının hangi imajı, birimi ve ağı kullandığını verir.
 * `{{json .}}` boyutu da ister ve Docker bunun için her kapsayıcının bütün dosyalarını sayar; `--size=false` saydırmaz.
 */
export const containers = () =>
  `l=$(docker ps -a --size=false --no-trunc --format '{{json .}}') && { [ -z "$l" ] || printf '%s\\n' "$l"; ${section}; ` +
  `printf '%s\\n' "$l" | sed -n 's/.*"ID":"\\([0-9a-f]*\\)".*/\\1/p' | xargs -r docker inspect --format ` +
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

// ------------------------------------------------------------ Nginx

export const TRAFFIC = "/var/log/terdesk-nginx.log";
/** Sertifika kurumunun okuyacağı doğrulama dosyaları. */
export const ACME = "/var/www/terdesk-acme";

/** Nginx, HAProxy, kapsayıcılar, Swarm, dinlenen kapılar, adresler ve güvenlik duvarı: haritanın tamamı tek okumada. */
export const routing = () =>
  together(
    joined(
      "command -v nginx >/dev/null && { echo installed; nginx -v 2>&1; systemctl is-active --quiet nginx && echo active; }; " +
        "[ -s /proc/net/if_inet6 ] && echo ipv6; command -v certbot >/dev/null && echo certbot",
      "e=$(mktemp); command -v nginx >/dev/null && nginx -T 2>\"$e\"",
      "grep -v 'syntax is ok\\|test is successful' \"$e\"; rm -f \"$e\"",
      "command -v docker >/dev/null && docker ps -aq --no-trunc 2>/dev/null | xargs -r docker inspect --format " +
        "'[{{json .Name}},{{json .State.Running}},{{json .HostConfig.PortBindings}},{{json .NetworkSettings.Ports}},{{json .NetworkSettings.Networks}},{{json .Config.Labels}},{{json .Config.Image}}]' 2>/dev/null",
      "ss -ltnpH 2>/dev/null",
      "hostname -I 2>/dev/null",
      "command -v ufw >/dev/null && LC_ALL=C ufw status 2>/dev/null",
      "systemctl is-active --quiet haproxy && echo active",
      "h=/etc/haproxy; command -v haproxy >/dev/null && cat $h/haproxy.cfg $h/conf.d/*.cfg 2>/dev/null",
      // Durum soketine yalnızca "show stat" yazılır; perl Ubuntu'nun her kurulumunda vardır.
      "s=$(sed -n 's/^[[:space:]]*stats socket \\(\\/[^ ]*\\).*/\\1/p' $h/haproxy.cfg 2>/dev/null | head -1); [ -S \"$s\" ] && " +
        "timeout 5 perl -MIO::Socket::UNIX -e '$s = IO::Socket::UNIX->new($ARGV[0]) or exit; print $s \"show stat\\n\"; print while <$s>' \"$s\"",
    ),
    // Docker'a sorulanlar en uzun süren yer olduğu için kalanla aynı anda yürür.
    "command -v docker >/dev/null && docker ps --no-trunc --format '{{.Names}} {{.Image}} {{.Command}}' 2>/dev/null | grep -i 'nginx\\|haproxy' | cut -d' ' -f1 | head -12 | while read -r c; do " +
      "echo \"==kutu== $c\"; timeout 5 docker exec \"$c\" sh -c 'command -v nginx >/dev/null && exec nginx -T 2>/dev/null; cat /usr/local/etc/haproxy/haproxy.cfg /etc/haproxy/haproxy.cfg 2>/dev/null' </dev/null; done",
    "command -v docker >/dev/null && { w=$(docker info --format '{{.Swarm.LocalNodeState}} {{.Swarm.ControlAvailable}}'); [ -n \"$w\" ] && echo \"$w\"; " +
      // Düğümleri ve servisleri yalnızca yönetici düğüm bilir; ötekilere boşuna sorulmaz.
      "[ \"${w#* }\" = true ] && { docker node ls --format 'N {{json .}}'; s=$(docker service ls -q); [ -n \"$s\" ] && { docker service inspect --format 'S [{{json .Spec.Name}},{{json .Spec.Labels}},{{json .Spec.Mode}},{{json .Endpoint}},{{json .Spec.TaskTemplate.ContainerSpec.Image}}]' $s; " +
      "docker service ps --no-trunc --format 'T {{json .}}' $s; }; }; } 2>/dev/null; true",
  );

/** Son bir dakika. Dosyayı herkes okuyabilir ve içinde ziyaretçi bilgisi yoktur, o yüzden sudo gerekmez. */
export const traffic = () =>
  `[ -r ${TRAFFIC} ] || exit 0; echo on; tail -c 2000000 -- ${TRAFFIC} | awk -v from="$(($(date +%s) - 60))" ` +
  `'$1 >= from { k = ($3 == "" ? "-" : $3) " " (NF > 3 ? $NF : "-"); n[k]++; if ($2 >= 500) e[k]++ } END { for (k in n) print k, n[k], e[k] + 0 }'`;
export const trafficRotate = () =>
  `printf '%s\\n' '${TRAFFIC} {' '  daily' '  size 20M' '  rotate 1' '  missingok' '  create 0644 root root' '  postrotate' ` +
  `'    nginx -s reopen 2>/dev/null || true' '  endscript' '}' > /etc/logrotate.d/terdesk-nginx`;

export const certificates = (paths: string[]) =>
  `for f in ${paths.map(q).join(" ")}; do printf '%s\\t%s\\n' "$f" "$(openssl x509 -noout -enddate -in "$f" 2>/dev/null)"; done`;

/** Son satır, sunucuya bağlanırken kullanılan adrestir. */
export const lookup = (names: string[], host: string) =>
  `for d in ${[...names, host].map(q).join(" ")}; do echo "$d" $(timeout 8 getent ahosts "$d" | cut -d' ' -f1 | sort -u); done`;

/**
 * Bir ayar dosyasını yazar ya da (`lines` null ise) siler ve Nginx'e yeniden okutur. Nginx yeni ayarı beğenmezse ya da
 * beklenen kapıyı açamazsa eski dosya geri konur: çalışan siteler hiçbir durumda bozuk ayarla kalmaz.
 */
export const applyNginx = (path: string, lines: string[] | null, port?: number) => {
  const p = q(path);
  const reload = "{ systemctl reload nginx 2>/dev/null || nginx -s reload; }";
  return (
    `b=$(mktemp -d) || exit 1; trap 'rm -rf -- "$b"' EXIT; trap '' TERM HUP; old=; if [ -e ${p} ]; then cp -- ${p} "$b/old" || exit 1; old=1; fi; ` +
    `back() { if [ -n "$old" ]; then cat -- "$b/old" > ${p}; else rm -f -- ${p}; fi; }; ` +
    `${lines === null ? `rm -f -- ${p}` : writeLines(path, lines)} || { back; exit 1; }; ` +
    `nginx -t 2>"$b/err" || { back; cat -- "$b/err" >&2; exit 1; }; ` +
    `if systemctl is-active --quiet nginx; then w=$(ps -C nginx -o pid=,args= | awk '/worker process$/ { printf "%s%s", s, $1; s = "," }'); ${reload} 2>"$b/err" || { back; ${reload} 2>/dev/null; cat -- "$b/err" >&2; exit 1; }; ` +
    // Yeniden okuma arkada sürer: eski işçiler çekilmeden sonraki adım (sertifika) eski ayara çarpardı.
    `if [ -n "$w" ]; then for i in $(seq 50); do ps -o args= -p "$w" | grep -q 'worker process$' || break; sleep 0.1; done; fi; ` +
    // `nginx -t` kapının dolu olduğunu söylemez; açılmadığı ancak yeniden okuduktan sonra anlaşılır.
    (port
      ? `ok=; for i in 1 2 3 4 5 6; do ss -ltnpH 'sport = :${port}' | grep -q '"nginx"' && { ok=1; break; }; sleep 0.5; done; ` +
        `[ -n "$ok" ] || { back; ${reload} 2>/dev/null; echo 'Address already in use: port ${port}' >&2; exit 1; }; `
      : "") +
    "fi"
  );
};

export const quietInstall = (wait: string, packages: string[]) =>
  `${wait}\n{ set +x; } 2>/dev/null; o=$(mktemp); if apt-get update >"$o" 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y ${packages.map(q).join(" ")} >"$o" 2>&1; ` +
  `then rm -f "$o"; else tail -n 15 "$o" >&2; rm -f "$o"; exit 1; fi`;

export const certificate = (names: string[], email: string) =>
  `mkdir -p ${ACME} && certbot certonly --webroot -w ${ACME} --cert-name ${q(names[0]!)} ${names.map((n) => `-d ${q(n)}`).join(" ")} --non-interactive --agree-tos ` +
  `${email ? `-m ${q(email)}` : "--register-unsafely-without-email"} --keep-until-expiring --renew-with-new-domains --deploy-hook 'systemctl reload nginx'`;
export const certificateDelete = (name: string) => `certbot delete --non-interactive --cert-name ${q(name)}`;

// ------------------------------------------------------------ asistan

export const busiest = () =>
  "echo 'Failed services:'; systemctl --failed --no-legend --plain --no-pager 2>/dev/null; echo; " +
  "echo 'Most CPU:'; ps -eo pid,user:20,%cpu,%mem,args --sort=-%cpu --cols 160 | head -n 9; echo; " +
  "echo 'Most memory:'; ps -eo pid,user:20,%cpu,%mem,args --sort=-%mem --cols 160 | head -n 9";

/** Yalnızca sunucunun kendisine gider: dışarı istek atan bir araç, okunanları dışarı taşımaya yarardı. */
export const testSite = (domain: string | null, port: number | null) => {
  const to = domain
    ? `--resolve ${domain}:80:127.0.0.1 --resolve ${domain}:443:127.0.0.1 http://${domain}/`
    : `http://127.0.0.1:${port}/`;
  const https = domain ? `; echo; echo 'https:'; curl -skS --max-time 8 -o /dev/null -w '%{http_code} %{redirect_url}\\n' --resolve ${domain}:443:127.0.0.1 https://${domain}/ 2>&1` : "";
  return `command -v curl >/dev/null || { echo 'curl is not installed'; exit 0; }; curl -sSi --max-time 10 ${to} 2>&1 | head -c 1500${https}; true`;
};

export const searchFiles = (dir: string, text: string) =>
  `timeout 25 grep -rnIFZ -m 5 --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=proc --exclude-dir=sys -e ${q(text)} -- ${q(dir)} 2>/dev/null | head -n 100 | cut -c 1-600`;

export const backup = (path: string, to: string) => `mkdir -p -m 700 -- ${q(dirname(to))} && cp -p -- ${q(path)} ${q(to)}`;

// ------------------------------------------------------------ güvenlik görevi

/** Sunucudaki güvenlik görevi. Adı `terdesk-` ile başlamaz: o ad projelerin servislerine ayrılmıştır. */
export const GUARD = {
  unit: "guvenlik-terdesk", rescue: "guvenlik-terdesk-kurtar", script: "/usr/local/lib/terdesk/guvenlik.py",
  config: "/etc/terdesk/guvenlik.json", telegram: "/etc/terdesk/telegram.json", state: "/var/lib/terdesk/guvenlik",
} as const;
/** Telegram'dan rapor isteğini ve iş emrini alan görevli (bot.py). */
export const BOT = { unit: "telegram-terdesk", script: "/usr/local/lib/terdesk/telegram.py", config: `${GUARD.state}/bot.json` } as const;
const guardRun = `/usr/bin/python3 -I ${GUARD.script}`;

/** Kurulu mu, hangi betik, açık mı, sıradaki çalışma, son rapor, geçmiş, şimdi ne yapıyor. Yönetici yetkisi istemez. */
export const guardStatus = () =>
  joined(
    `sha256sum -- ${GUARD.script} 2>/dev/null | cut -d' ' -f1`,
    `systemctl is-active ${GUARD.unit}.service; systemctl is-enabled ${GUARD.unit}.timer 2>/dev/null; n=$(systemctl show ${GUARD.unit}.timer -p NextElapseUSecRealtime --value 2>/dev/null); [ -z "$n" ] || date -d "$n" +%s`,
    `cat -- ${GUARD.state}/rapor.json 2>/dev/null`,
    `tail -n 60 -- ${GUARD.state}/gecmis.jsonl 2>/dev/null`,
    `cat -- ${GUARD.state}/simdi.json 2>/dev/null; true`,
    `cat -- ${GUARD.state}/ayar.json 2>/dev/null; true`,
    `cat -- ${GUARD.state}/telegram 2>/dev/null; true`,
    `cat -- ${BOT.config} 2>/dev/null && { echo; sha256sum -- ${BOT.script} | cut -d' ' -f1; systemctl is-active ${BOT.unit}.service; }; true`,
  );
/** Betik girdiden okunur: sunucuya hiçbir şey yazılmaz. */
export const guardLook = (lang: string) => `python3 -I - tara --dil ${q(lang)}`;

/** Betiği yerine koyar. Eksik gelirse eskisi kalır. */
const putScript = (path: string, bytes: number) =>
  `install -d -m 755 /usr/local/lib/terdesk && cat > ${path}.yeni && [ "$(stat -c %s -- ${path}.yeni)" -eq ${bytes} ] && ` +
  `chmod 755 -- ${path}.yeni && mv -T -- ${path}.yeni ${path}`;
export const guardScript = (bytes: number) => putScript(GUARD.script, bytes);

export interface GuardConfig {
  /** Açıkları kendisi kapatsın mı? */
  on: boolean;
  hour: number;
  level: "all" | "high";
  /** Dokunulmayacak hedefler. */
  skip: string[];
  lang: string;
}
/** Ayarın okunabilen kopyası da yazılır: pencere her açıldığında parola sormasın. İçinde gizli bir şey yoktur. */
export const guardConfig = (c: GuardConfig, user: string) => {
  const value = JSON.stringify({ v: 1, on: c.on, hour: c.hour, level: c.level, skip: c.skip, lang: c.lang });
  return (
    `g=$(id -g -- ${q(user)}) && install -d -m 755 /etc/terdesk && install -d -m 750 -g "$g" ${GUARD.state} && ` +
    `printf '%s' ${q(value)} > ${GUARD.state}/ayar.json && chgrp "$g" ${GUARD.state}/ayar.json && chmod 640 ${GUARD.state}/ayar.json && ` +
    `(umask 077; printf '%s,"gid":%s}\\n' ${q(value.slice(0, -1))} "$g" > ${GUARD.config})`
  );
};
export const guardUnits = (hour: number) =>
  `${writeLines(`/etc/systemd/system/${GUARD.unit}.service`, [
    "[Unit]", "Description=TerDesk security check", "Wants=network-online.target", "After=network-online.target docker.service", "",
    "[Service]", "Type=oneshot", `ExecStart=${guardRun} calis`, "Nice=10", "IOSchedulingClass=idle", "TimeoutStartSec=4h",
    // Durdurulursa önce betik haberdar olur; yarım işi o geri alır.
    "KillMode=mixed", "TimeoutStopSec=5min",
  ])} && ${writeLines(`/etc/systemd/system/${GUARD.unit}.timer`, [
    "[Unit]", "Description=TerDesk security check, every night", "",
    "[Timer]", `OnCalendar=*-*-* ${String(hour).padStart(2, "0")}:00:00`, "RandomizedDelaySec=20min", "Persistent=true", "",
    "[Install]", "WantedBy=timers.target",
  ])} && ${writeLines(`/etc/systemd/system/${GUARD.rescue}.service`, [
    "[Unit]", "Description=Undo a TerDesk security update that was cut off", `ConditionPathExists=${GUARD.state}/yarim.json`,
    "Wants=network-online.target", "After=network-online.target docker.service", "",
    "[Service]", "Type=oneshot", `ExecStart=${guardRun} kurtar`, "",
    "[Install]", "WantedBy=multi-user.target",
  ])} && systemctl daemon-reload && systemctl enable --now ${GUARD.unit}.timer && systemctl enable ${GUARD.rescue}.service`;

/** Arkada başlar; pencere kapansa da sürer. */
export const guardStart = (again: boolean) =>
  `${again ? `touch -- ${GUARD.state}/yeniden && ` : ""}systemctl start --no-block ${GUARD.unit}.service`;
export const guardLog = () => `journalctl -u ${GUARD.unit}.service -n 500 --no-pager -o cat`;
/** Yarım bir iş varsa önce o geri alınır. Alınmış veritabanı yedekleri kalır. */
export const guardRemove = () =>
  `${botOff()}; ` +
  `systemctl disable --now ${GUARD.unit}.timer; systemctl stop ${GUARD.unit}.service; [ ! -e ${GUARD.state}/yarim.json ] || ${guardRun} kurtar; ` +
  `systemctl disable ${GUARD.rescue}.service; rm -f -- /etc/systemd/system/${GUARD.unit}.service /etc/systemd/system/${GUARD.unit}.timer /etc/systemd/system/${GUARD.rescue}.service; ` +
  `systemctl daemon-reload; rm -f -- ${GUARD.script} ${GUARD.config} ${GUARD.telegram}; ` +
  `find ${GUARD.state} -mindepth 1 -maxdepth 1 ! -name yedek -exec rm -rf -- {} +; rmdir --ignore-fail-on-non-empty -- ${GUARD.state} /etc/terdesk /usr/local/lib/terdesk 2>/dev/null; true`;

/** Bot anahtarı girdiden gider; komutta, günlükte ve süreç listesinde görünmez. */
export const telegramName = () => `${guardRun} telegram-ad`;
export const telegramWait = (code: string) => `${guardRun} telegram-bekle ${q(code)}`;
export const telegramTest = () => `${guardRun} telegram-dene`;
export const telegramForget = () => `${botOff()}; rm -f -- ${GUARD.telegram} ${GUARD.state}/telegram`;

export type BotLevel = "reports" | "orders";
/** Betik değişince dinleyen yeniden başlamalı; açık değilse açılmaz. */
export const botScript = (bytes: number) => `${putScript(BOT.script, bytes)} && { systemctl try-restart ${BOT.unit}.service 2>/dev/null || true; }`;
export const botOn = (level: BotLevel, user: string, lang: string) =>
  `printf '%s' ${q(JSON.stringify({ level, user, lang }))} > ${BOT.config} && chgrp "$(id -g -- ${q(user)})" ${BOT.config} && chmod 640 ${BOT.config} && ` +
  `${writeLines(`/etc/systemd/system/${BOT.unit}.service`, [
    "[Unit]", "Description=TerDesk Telegram listener", "Wants=network-online.target", "After=network-online.target docker.service", `ConditionPathExists=${GUARD.telegram}`, "",
    "[Service]", `ExecStart=/usr/bin/python3 -I ${BOT.script} dinle`, "Restart=always", "RestartSec=10", "",
    "[Install]", "WantedBy=multi-user.target",
  ])} && systemctl daemon-reload && systemctl enable ${BOT.unit}.service && systemctl restart ${BOT.unit}.service`;
/** Onaylanıp başlamış bir iş varsa yarıda kesilmez; yalnızca yenisi alınmaz. */
export const botOff = () =>
  `systemctl disable --now ${BOT.unit}.service 2>/dev/null; systemctl stop ${BOT.unit}-plan.service 2>/dev/null; ` +
  `rm -f -- /etc/systemd/system/${BOT.unit}.service ${BOT.script} ${BOT.config}; systemctl daemon-reload`;
export const botLog = () => `journalctl -u ${BOT.unit}.service -n 200 --no-pager -o cat`;

// ------------------------------------------------------------ kod oturumları (Claude Code)

export const codeHome = (home: string) => `${home}/.terdesk/kod`;
export const codeProgram = (home: string) => `${home}/.local/bin/claude`;
/** Kişinin kendi tmux'una ve ayarına dokunulmasın diye ayrı bir tmux sunucusu. */
export const CODE_CONF = [
  "set -g default-terminal tmux-256color",
  "set -gq allow-passthrough on",
  "set -g focus-events on",
  "set -sq extended-keys on",
  "set -asq terminal-features 'xterm*:extkeys'",
  "set -sg escape-time 10",
  "set -g mouse on",
  "set -g status off",
  "set -g history-limit 20000",
  "set -g set-titles on",
  "set -g set-titles-string '#{pane_title}'",
  "",
].join("\n");
// `-u`: SSH ile dil ayarı gelmezse tmux Türkçe harflerin yerine `_` yazar.
const tmux = (home: string) => `tmux -u -L terdesk -f ${q(`${codeHome(home)}/tmux.conf`)}`;

/** Claude Code'un yeri ve sürümü, giriş durumu, gereken programlar, sunucunun gücü ve ayar dosyası. */
export const codeStatus = (home: string) => {
  const find = `c=${q(codeProgram(home))}; [ -x "$c" ] || c=$(command -v claude)`;
  return joined(
    `${find}; [ -n "$c" ] && { echo "$c"; readlink -f -- "$c"; timeout 20 "$c" --version </dev/null; }`,
    `[ -n "$c" ] && timeout 20 "$c" auth status </dev/null 2>/dev/null`,
    "command -v tmux; command -v curl",
    "uname -m; awk '/^MemTotal/ { print $2 }' /proc/meminfo; id -nG",
    `cat -- ${q(`${codeHome(home)}/tmux.conf`)} 2>/dev/null; true`,
  );
};

/** Açık oturumlar; her birinin altında ekranının son satırları. İlk satır sunucunun saati. */
export const codeSessions = (home: string) => {
  const m = tmux(home);
  return (
    `date +%s; ${m} list-sessions -F '#{session_name}|#{session_created}|#{window_activity}|#{session_attached}|#{pane_title}|#{session_path}' 2>/dev/null | ` +
    `while IFS= read -r l; do printf '> %s\\n' "$l"; ${m} capture-pane -p -t "=\${l%%|*}:" </dev/null | sed '/^[[:space:]]*$/d' | tail -n 14 | sed 's/^/| /'; done`
  );
};

/** Claude Code konuşmaları klasörün adıyla saklar: harf ve rakam dışındaki her şey `-` olur. */
const talksOf = (home: string, dir: string) => `${home}/.claude/projects/${dir.replace(/[^A-Za-z0-9]/g, "-")}`;
/** Her klasör için bir satır: duruyor mu ve son konuşmanın saati (yoksa 0). */
export const codeFolders = (home: string, dirs: string[]) =>
  dirs.map((d) =>
    `[ -d ${q(d)} ] && e=1 || e=0; t=$(stat -c %Y -- ${q(talksOf(home, d))}/*.jsonl 2>/dev/null | sort -n | tail -n 1); echo "$e \${t:-0}"`).join("; ") || "true";

export type CodeMode = "default" | "plan" | "acceptEdits";
export type CodeStart = "new" | "continue" | "resume";
/** Oturumu sunucuda açar ve ona bağlanır. Oturum sunucuda yaşar: pencere ya da bağlantı kapanınca sürer. */
export const codeOpen = (home: string, program: string, name: string, dir: string, mode: CodeMode, start: CodeStart) => {
  const flags = [...(mode === "default" ? [] : ["--permission-mode", mode]), ...(start === "new" ? [] : [`--${start}`])];
  // Etkileşimli bash: Node gibi araçların yolunu çoğu kurulum .bashrc'ye yazar.
  // Hata veren program ekranı da götürmesin diye hatadan sonra Enter beklenir.
  const run = `"$@"; c=$?; [ "$c" = 0 ] || { printf '\\n[%s] ' "$c"; read -r c; }`;
  return `export LANG="\${LANG:-C.UTF-8}"; exec ${tmux(home)} new-session -A -D -s ${q(name)} -c ${q(dir)} bash -ilc ${q(run)} kod ${[q(program), ...flags].join(" ")}`;
};
export const codeAttach = (home: string, name: string) => `exec ${tmux(home)} attach-session -d -t ${q(`=${name}`)}`;
export const codeStop = (home: string, name: string) => `${tmux(home)} kill-session -t ${q(`=${name}`)}`;
/** Giriş Anthropic'in kendi programında yapılır; adres de kod da TerDesk'ten geçmez, saklanmaz. */
export const codeLogin = (program: string, billing: "plan" | "api") => `${q(program)} auth login${billing === "api" ? " --console" : ""}`;
export const codeLogout = (program: string) => `${q(program)} auth logout`;
/** Yalnızca resmî kurulumun koydukları gider; konuşmalar ve giriş ~/.claude içinde kalır. */
export const codeRemove = (home: string) =>
  `${tmux(home)} kill-server 2>/dev/null; rm -f -- ${q(codeProgram(home))} && rm -rf -- ${q(`${home}/.local/share/claude`)} ${q(codeHome(home))}`;
