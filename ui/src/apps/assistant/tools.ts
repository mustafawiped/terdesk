// Asistanın araçlarını yürütür. Okuyanlar hemen çalışır; değiştirenler burada yalnızca adıma çevrilir, onaydan sonra yürür.
import { must, type AppProps, type Desk } from "../../desk";
import { explain, isDenied } from "../../ipc";
import { parseEnv, redact, type Secret } from "../../lib/ai";
import {
  checkAction, domainsIn, hideValues, isEnvFile, isName, isPath, isPort, isSecretFile, mayLookUp, outgoing, placeholder, APPS_TO_OPEN, type Action,
} from "../../lib/assistant";
import { bytes, duration } from "../../lib/format";
import {
  choices, domain as cleanDomain, endpoints, isOurs, parseDns, parseRouting, planRemove, planRetarget, planSite, publicAddress, retarget, takenBy, world,
  type Routing, type World,
} from "../../lib/nginx";
import { parseContainers, parseList, parseServices, parseStats, parseUpdates } from "../../lib/parse";
import { mainPort, parseProjects, stateOf, type Overview, type Step } from "../../lib/project";
import { buildFlow, describeFlow } from "../../lib/flow";
import * as sh from "../../lib/shell";
import { t } from "../../i18n";

const LIMITED = /not seeing messages from other users|no journal files were opened due to insufficient permissions/i;

export class Toolbox {
  secrets: Secret[] = [];
  /** Docker komutları yetki istiyor mu? İlk okumada öğrenilir. */
  private dockerSudo = false;
  /** Kullanıcının konuşmada andığı alan adları. */
  private mentioned = new Set<string>();
  constructor(public desk: Desk) {}

  heard(said: string) {
    for (const d of domainsIn(said)) {
      const name = cleanDomain(d);
      if (name) this.mentioned.add(name).add(name.replace(/^www\./, ""));
    }
  }

  private run = (command: string, o: { sudo?: boolean; stdin?: string; timeout?: number } = {}) => this.desk.run(command, o, t("Assistant"));

  /** Önce yetkisiz okur; sunucu izin vermezse yönetici olarak. Yetki kapalıysa parolayı masaüstü sorar. */
  private async read(command: string, timeout = 30): Promise<{ out: string; sudo: boolean }> {
    const r = await this.run(command, { timeout });
    if (!isDenied(r.stderr) && !LIMITED.test(r.stderr)) return { out: r.code === 0 ? r.stdout : must(r).stdout, sudo: false };
    return { out: must(await this.run(command, { sudo: true, timeout })).stdout, sudo: true };
  }

  private overview = async (): Promise<Overview> => parseProjects((await this.run(sh.projects(this.desk.info.home))).stdout);
  private async containers() {
    if (!this.desk.info.tools.has("docker")) throw new Error("Docker is not installed on this server.");
    const r = await this.read(sh.containers());
    this.dockerSudo = r.sudo;
    return parseContainers(r.out);
  }
  private async routing(): Promise<{ routing: Routing; world: World }> {
    const routing = parseRouting(must(await this.run(sh.routing(), { sudo: true, timeout: 60 })).stdout);
    return { routing, world: world(routing, (await this.run(sh.projects(this.desk.info.home))).stdout) };
  }

  /** Projelerin `.env` değerleri: hiçbir metinde görünmesinler diye her mesajdan önce tazelenir. */
  async refreshSecrets() {
    const { projects } = await this.overview();
    const found = await Promise.all(projects.map((p) => this.run(sh.readEnvFiles(p.dir)).then((r) => parseEnv(r.stdout), () => [])));
    this.secrets = found.flat();
  }

  /** Aracın adı ve kullanıcının göreceği kısa hali. */
  static label(name: string, i: Record<string, unknown>): string {
    const s = (k: string) => String(i[k] ?? "").slice(0, 120);
    switch (name) {
      case "look_at_window": return t("Looked at the window");
      case "open_window": return t("Opened a window");
      case "server_overview": return t("Checked the server's state");
      case "list_services": return t("Listed the services");
      case "list_containers": return t("Listed the containers");
      case "list_projects": return t("Listed the projects");
      case "list_routes": return t("Read the routing");
      case "check_domain": return t("Checked the DNS of {0}", s("domain"));
      case "test_site": return t("Tested {0}", i.domain ? s("domain") : t("Port {0}", s("port")));
      case "read_log": return t("Read the log of {0}", s("name"));
      case "list_folder": return t("Listed {0}", s("path"));
      case "read_file": return t("Read {0}", s("path"));
      case "search_files": return t("Searched in {0}", s("path"));
      case "check_updates": return t("Checked for updates");
      default: return name;
    }
  }

  /** Okuyan bir aracı çalıştırır; dönen metin modele gidecek metnin kendisidir. */
  async use(name: string, i: Record<string, unknown>): Promise<string> {
    const { desk } = this;
    const filter = typeof i.filter === "string" ? i.filter.toLowerCase() : "";
    const send = (body: string, keep: "start" | "end" = "start") => outgoing(body.trim() || "(empty)", this.secrets, keep);
    switch (name) {
      case "look_at_window": {
        const seen = desk.look(Number(i.window));
        if (seen === null) throw new Error("There is no such window, it is minimized, or it is an editor or image. Use read_file for files.");
        return send(seen, "end");
      }
      case "open_window": {
        const app = APPS_TO_OPEN.find((a) => a === i.app);
        if (!app) throw new Error(`app must be one of ${APPS_TO_OPEN.join(", ")}`);
        if (i.path !== undefined && !isPath(i.path)) throw new Error("path must be absolute");
        const path = i.path as string | undefined;
        if (app === "editor" && !path) throw new Error("editor needs a path");
        if (app === "editor") desk.open("editor", { path: path! });
        else if (app === "files") desk.open("files", path ? { path } : {});
        else desk.open(app, (app === "terminal" || app === "projects" || app === "routes" ? {} : null) as AppProps[typeof app]);
        // Konuşma ve onay kartı, açılan pencerenin altında kalmasın.
        desk.open("assistant", null);
        return "The window is open.";
      }
      case "server_overview": {
        const s = parseStats(must(await this.run(sh.stats())).stdout);
        const top = must(await this.run(sh.busiest())).stdout;
        return send([
          `Load ${s.load.join(" ")} on ${s.cores.length} cores. Up ${duration(s.uptime)}. Server time ${s.clock}.`,
          `Memory ${bytes(s.memUsed)} of ${bytes(s.memTotal)} used. Swap ${bytes(s.swapUsed)} of ${bytes(s.swapTotal)} used.`,
          ...s.disks.map((d) => `Disk ${d.mount}: ${bytes(d.used)} of ${bytes(d.size)} used`), top,
        ].join("\n"));
      }
      case "list_services":
        return send(parseServices(must(await this.run(sh.services())).stdout)
          .filter((s) => !filter || `${s.unit} ${s.description}`.toLowerCase().includes(filter))
          .map((s) => `${s.unit}: ${s.active} (${s.sub}), at boot: ${s.startup || "unknown"}. ${s.description}`).join("\n"));
      case "list_containers":
        return send((await this.containers()).map((c) => `${c.name}: ${c.state} (${c.status}), image ${c.image}, ports ${c.ports || "none published"}${c.project ? `, compose project ${c.project}` : ""}${c.service ? `, copy ${c.copy} of Swarm service ${c.service}` : ""}`).join("\n") || "There are no containers.").concat(this.dockerSudo ? "\n(docker commands need sudo here)" : "");
      case "list_projects": {
        const o = await this.overview();
        const docker = o.projects.some((p) => p.kind !== "service") ? await this.containers().catch(() => null) : null;
        return send(o.projects.map((p) => {
          const { state, ports } = stateOf(p, o, docker);
          return `${p.name}: ${state}, ${p.label} (${p.kind}), folder ${p.dir}, start "${p.start}", listening on ${mainPort(p, ports)?.port ?? "no port"}`;
        }).join("\n") || "No project was uploaded with TerDesk yet.");
      }
      case "list_routes": {
        const { routing: r, world: w } = await this.routing();
        const flow = buildFlow(r, w);
        const entry = `How requests travel, from the open port to what answers:\n${describeFlow(flow)}`;
        if (!r.installed) return send(`Nginx is not installed.${r.rival ? ` Web traffic already goes to ${r.rival}.` : ""}\n${entry}`);
        if (r.problem) return send(`Nginx's settings are broken:\n${r.problem}\n${entry}`);
        return send([
          entry, "Nginx's sites, the only part TerDesk can change:",
          `Nginx is ${r.active ? "running" : "stopped"}.${r.blocked ? " The firewall blocks web traffic." : ""}`,
          ...r.sites.map((s) => `${s.names.join(", ") || "(any other name)"}: ${s.https ? "HTTPS" : "no HTTPS"}, ${isOurs(s, r) ? "added with TerDesk" : "written by hand"}, file ${s.file}\n` +
            s.rules.map((x) => `  ${x.path} -> ${endpoints(x.target, w).map((e) => `${e.kind} ${e.name}${e.port ? ` port ${e.port}` : ""}${e.up === false ? " (DOWN)" : ""}`).join(", ")}`).join("\n")),
          "Ports a domain can be connected to:", ...choices(w).map((c) => `  ${c.port}: ${c.kind} ${c.name}${c.up ? "" : " (stopped)"}`),
          ...w.boxes.filter((b) => b.running && !b.ports.length).map((b) => `  container ${b.name} publishes no port`),
        ].join("\n"));
      }
      case "check_domain": {
        const name = cleanDomain(String(i.domain ?? ""));
        if (!name) throw new Error("This is not a valid domain name.");
        if (!mayLookUp(name, this.mentioned) && !mayLookUp(name, (await this.routing()).routing.sites.flatMap((s) => s.names)))
          throw new Error("TerDesk only looks up domains that the user wrote in this conversation or that Nginx already serves. Ask the user for the domain.");
        const own = must(await this.run("hostname -I")).stdout.split(/\s+/).filter(Boolean);
        const [d] = parseDns(must(await this.run(sh.lookup([name], desk.profile.host), { timeout: 40 })).stdout, own);
        return send(!d?.ips.length ? `${name} has no DNS record. It needs an A record with ${publicAddress(own, desk.profile.host)}.`
          : `${name} points to ${d.ips.join(", ")}. ${d.here ? "That is this server." : `That is not this server (${publicAddress(own, desk.profile.host)}); it can still be right behind a proxy such as Cloudflare.`}`);
      }
      case "test_site": {
        const name = i.domain === undefined ? null : cleanDomain(String(i.domain));
        if (i.domain !== undefined && !name) throw new Error("This is not a valid domain name.");
        if (!name && !isPort(i.port)) throw new Error("Give a port or a domain.");
        const { stdout } = must(await this.run(sh.testSite(name, name ? null : (i.port as number)), { timeout: 30 }));
        return send(stdout.replace(/^(set-cookie:).*$/gim, "$1 [hidden]"));
      }
      case "read_log": {
        if (!isName(i.name)) throw new Error("name is not valid");
        const count = Math.min(Math.max(Math.trunc(Number(i.lines) || 100), 1), 300);
        let command: string;
        if (i.kind === "project") {
          const p = (await this.overview()).projects.find((x) => x.name === i.name);
          if (!p) throw new Error("There is no such project.");
          command = sh.projectLogs(p.kind, p.name);
        } else command = i.kind === "container" ? sh.containerLogs(i.name) : sh.journal(i.name);
        // `docker logs … 2>&1`: izin hatası çıktının içinde gelir.
        let r = await this.run(command, { timeout: 30 });
        if (isDenied(r.stderr) || LIMITED.test(r.stderr) || (r.code !== 0 && isDenied(r.stdout))) r = await this.run(command, { sudo: true, timeout: 30 });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().slice(-500));
        return send(redact(r.stdout, this.secrets).trimEnd().split("\n").slice(-count).join("\n"), "end");
      }
      case "list_folder": {
        if (!isPath(i.path)) throw new Error("path must be absolute");
        const rows = parseList((await this.read(sh.list(i.path))).out);
        return send(rows.map((e) => `${e.kind === "dir" ? "folder" : e.kind} ${e.name}${e.kind === "file" ? ` ${bytes(e.size)}` : ""}${e.link ? ` -> ${e.link}` : ""}`).join("\n") || "The folder is empty.");
      }
      case "read_file": {
        if (!isPath(i.path)) throw new Error("path must be absolute");
        const { body } = await this.file(i.path);
        const from = Math.max(Math.trunc(Number(i.from_line) || 1), 1);
        // Önce gizlenir, sonra kesilir: bir anahtarın ortasından başlayan parça tanınmazdı.
        return send(redact(body, this.secrets).split("\n").slice(from - 1).join("\n"));
      }
      case "search_files": {
        if (!isPath(i.path) || typeof i.text !== "string" || !i.text || i.text.includes("\n")) throw new Error("Give an absolute path and one line of text.");
        const { out } = await this.read(sh.searchFiles(await this.realPath(i.path), i.text), 40);
        // Dosya adı ile satır arasında \0 var: gizli dosyalar adından kesin tanınır.
        const rows = out.split("\n").flatMap((l) => {
          const at = l.indexOf("\0");
          const file = l.slice(0, at);
          // Satır satır gelen bir .pem'in içinde özel anahtar olduğu anlaşılmaz.
          if (at < 0 || isSecretFile(file) || file.endsWith(".pem")) return [];
          const line = redact(l.slice(at + 1), this.secrets).slice(0, 400);
          return [`${file}:${isEnvFile(file) ? line.replace(/^(\d+:[^=]*=).*$/, "$1[hidden]") : line}`];
        });
        return send(rows.join("\n") || "Nothing found.");
      }
      case "check_updates": {
        const u = parseUpdates(must(await this.run(sh.updates(), { timeout: 120 })).stdout);
        return send([`${u.list.length} updates, ${u.list.filter((x) => x.security).length} of them security.`, u.reboot && "A restart is needed.", u.broken && "Package dependencies are broken.", u.interrupted && "An installation was interrupted.",
          `Automatic security updates: ${u.auto}.`, ...u.list.slice(0, 60).map((x) => `${x.name} ${x.from} -> ${x.version}${x.security ? " (security)" : ""}`)].filter(Boolean).join("\n"));
      }
      default:
        throw new Error(`There is no tool called ${name}.`);
    }
  }

  /** Bağlantılar çözülür: masum görünen bir ad gizli bir dosyayı gösteriyor olabilir. */
  private async realPath(path: string) {
    const real = (await this.read(`realpath -m -- ${sh.q(path)}`)).out.replace(/\n$/, "");
    if (isSecretFile(path) || isSecretFile(real)) throw new Error("This file holds keys or passwords, so TerDesk does not read it to you.");
    return real;
  }
  private async file(path: string): Promise<{ body: string; raw: string; mtime: string; sudo: boolean }> {
    const real = await this.realPath(path);
    let sudo = false;
    let r = await this.run(sh.readFile(real));
    if (isDenied(r.stderr)) r = await this.run(sh.readFile(real), { sudo: (sudo = true) });
    if (r.code === sh.EXIT.tooBig) throw new Error("The file is larger than 2 MB. Use search_files.");
    if (r.code === sh.EXIT.notFile) throw new Error("This is not a regular file.");
    const [mtime = "", writable = "", ...rest] = must(r).stdout.split("\n");
    if (r.lossy) throw new Error("This is not a text file.");
    const raw = rest.join("\n");
    return { raw, body: isEnvFile(path) || isEnvFile(real) ? hideValues(raw) : raw, mtime, sudo: sudo || writable !== "1" };
  }

  // ---------------------------------------------------------- planı adımlara çevirme

  /** Burada hiçbir şey değişmez; yalnızca adımların ihtiyaç duyduğu bilgiler okunur. */
  async plan(raw: unknown): Promise<Step[]> {
    if (!Array.isArray(raw) || raw.length === 0) throw new Error("steps must be a list with at least one step.");
    if (raw.length > 20) throw new Error("At most 20 steps.");
    const actions = raw.map(checkAction);
    const net = actions.some((a) => a.type === "connect_domain" || a.type === "disconnect_domain") ? await this.routing() : null;
    if (actions.some((a) => a.type === "container")) await this.containers();
    const out: Step[] = [];
    const files = new Set<string>();
    const names = new Set<string>();
    for (const a of actions) {
      if (a.type === "write_file" || a.type === "edit_file") {
        if (files.has(a.path)) throw new Error(`${a.path} is changed twice in this plan. Combine the changes, or propose the second one afterwards.`);
        files.add(a.path);
      }
      if (a.type === "connect_domain" || a.type === "disconnect_domain") {
        const d = cleanDomain(a.domain);
        if (d && names.has(d)) throw new Error(`${d} is changed twice in this plan.`);
        if (d) names.add(d);
      }
      // Ortak ayar ya da certbot, iki alan adı için iki kez kurulmaz.
      // Başka adımlar bilerek yinelenebilir: durdur, değiştir, başlat.
      for (const s of await this.steps(a, net)) if (a.type !== "connect_domain" || !out.some((x) => x.command === s.command)) out.push(s);
    }
    return out.map((s, n) => ({ ...s, id: `${n}-${s.id}` }));
  }

  private async steps(a: Action, net: { routing: Routing; world: World } | null): Promise<Step[]> {
    const one = (s: Pick<Step, "title" | "lines" | "command"> & Partial<Step>): Step[] => [{ id: a.type, foreign: [], sudo: true, timeout: 120, ...s }];
    switch (a.type) {
      case "service": {
        const command = sh.service(a.action, a.name);
        const title = { start: t("Start {0}", a.name), stop: t("Stop {0}", a.name), restart: t("Restart {0}", a.name), enable: t("Start {0} at boot", a.name), disable: t("Do not start {0} at boot", a.name) }[a.action];
        const own = /^(?:ssh|sshd|systemd-networkd|NetworkManager|networking)(?:\.service)?$/.test(a.name) && (a.action === "stop" || a.action === "disable");
        return one({ title, lines: [command], command, ...(own && { warning: t("Without this service you may lose access to the server.") }) });
      }
      case "container": {
        const command = sh.container(a.action === "remove" ? "rm" : a.action, a.name);
        const title = { start: t("Start {0}", a.name), stop: t("Stop {0}", a.name), restart: t("Restart {0}", a.name), remove: t("Delete the container {0}", a.name) }[a.action];
        return one({ title, lines: [command], command, sudo: this.dockerSudo, ...(a.action === "remove" && { warning: t("Data in the container that is not in a volume is deleted. This cannot be undone.") }) });
      }
      case "project": {
        const p = (await this.overview()).projects.find((x) => x.name === a.name);
        if (!p) throw new Error(`There is no project called ${a.name}.`);
        const command = sh.projectAction(p.kind, a.action, p.name);
        return one({ title: { start: t("Start {0}", a.name), stop: t("Stop {0}", a.name), restart: t("Restart {0}", a.name) }[a.action], lines: [command], command, sudo: p.kind === "service" || p.sudo, timeout: 300 });
      }
      case "install_packages":
        return one({ title: t("Install Ubuntu packages"), lines: [`apt-get install ${a.packages.join(" ")}`], timeout: 1800,
          command: sh.quietInstall(sh.waitForApt(t("The server is installing something else, for example automatic updates. Waiting for it to finish.")), a.packages) });
      case "connect_domain": return this.connect(a, net!);
      case "disconnect_domain": {
        const { routing } = net!;
        const name = cleanDomain(a.domain);
        const site = routing.sites.find((s) => name !== null && s.names.includes(name));
        if (!site) throw new Error(`Nginx has no site for ${a.domain}.`);
        if (!isOurs(site, routing)) throw new Error(`${a.domain} was written by hand in ${site.file}, which can hold other settings. Edit that file instead.`);
        return planRemove(site);
      }
      case "edit_file": {
        const f = await this.file(a.path);
        const count = f.raw.split(a.old_text).length - 1;
        if (count !== 1) throw new Error(`old_text occurs ${count} times in ${a.path}. It must occur exactly once${count ? "; include more of the surrounding text" : "; hidden values cannot be part of it"}.`);
        const mark = placeholder(a.new_text, f.raw, this.secrets);
        if (mark) throw new Error(`new_text contains the placeholder ${mark}. Leave the lines with hidden values out of the edit.`);
        return this.write(a.path, f.raw.replace(a.old_text, () => a.new_text), f, t("Edit {0}", a.path), `${a.old_text.replace(/^/gm, "- ")}\n${a.new_text.replace(/^/gm, "+ ")}`);
      }
      case "write_file": {
        const kind = (await this.read(`if [ -e ${sh.q(a.path)} ]; then echo old; else d=${sh.q(sh.dirname(a.path))}; while [ ! -e "$d" ]; do d=$(dirname "$d"); done; [ -w "$d" ] && echo own || echo root; fi`)).out.trim();
        const old = kind === "old" ? await this.file(a.path) : null;
        const mark = placeholder(a.content, old?.raw ?? "", this.secrets);
        if (mark) throw new Error(`content contains the placeholder ${mark}; writing it would destroy the real value. Use edit_file and leave those lines alone.`);
        return this.write(a.path, a.content, old ?? { mtime: null, sudo: kind === "root" }, old ? t("Replace {0}", a.path) : t("Create {0}", a.path), a.content);
      }
      case "command":
        if (/(?:^|[\s;&|(])sudo\s/.test(a.command)) throw new Error("Do not write sudo in the command; set sudo to true instead.");
        return one({ title: a.title, lines: a.command.split("\n"), foreign: [a.command], command: a.command, sudo: a.sudo, timeout: 600,
          ...(a.command.split(/[\s'"=;|&<>()]+/).some((w) => isSecretFile(w) || isEnvFile(w)) && { warning: t("This command names a file that may hold passwords or keys. What it prints is sent to Claude.") }) });
    }
  }

  private write(path: string, body: string, old: { mtime: string | null; sudo: boolean }, title: string, content: string): Step[] {
    const size = new TextEncoder().encode(body).length;
    const backup = `${old.sudo ? "/var/backups/terdesk" : `${this.desk.info.home}/.terdesk/backups`}/${new Date().toISOString().replace(/[-:]|\..*/g, "")}-${sh.basename(path)}`;
    // Onay beklerken dosya oluşmuşsa üzerine yazılmaz.
    const first = old.mtime === null ? `[ ! -e ${sh.q(path)} ] || exit ${sh.EXIT.changed}; mkdir -p -- ${sh.q(sh.dirname(path))}` : sh.backup(path, backup);
    return [{
      id: "file", title, foreign: [`> ${path}`], sudo: old.sudo, timeout: 60, stdin: body, content,
      lines: [old.mtime === null ? `${t("write")} ${path}` : `${t("write")} ${path} (${t("old version: {0}", backup)})`],
      command: `${first} || exit 1; ${sh.saveFile(path, size, old.mtime)}`,
    }];
  }

  private async connect(a: Extract<Action, { type: "connect_domain" }>, { routing, world: w }: { routing: Routing; world: World }): Promise<Step[]> {
    const name = cleanDomain(a.domain);
    if (!name) throw new Error(`${a.domain} is not a valid domain name.`);
    if (!routing.installed) throw new Error(routing.rival ? `Nginx is not installed and ${routing.rival} already uses the web ports.` : "Nginx is not installed. Propose a plan that installs the package nginx first, then connect the domain in a second plan.");
    if (routing.problem) throw new Error(`Nginx's settings are broken, fix them first:\n${routing.problem}`);
    const now = routing.sites.find((s) => s.names.includes(name)) ?? null;
    if (now && !isOurs(now, routing)) {
      // Elle yazılmış site: yalnızca hedefin adresi değişir.
      const x = now.rules.find((r) => r.path === "/")?.target;
      const next = x?.kind === "proxy" && x.edit ? retarget(routing.files.get(x.edit.file) ?? "", x.edit.at, a.port) : null;
      if (!next || x?.kind !== "proxy") throw new Error(`${name} was written by hand in ${now.file} and its target cannot be changed safely. Edit that file instead.`);
      return planRetarget(x.edit!.file, next, a.port, name);
    }
    const names = a.www && !name.startsWith("www.") ? [name, `www.${name}`] : [name];
    const taken = takenBy(names, routing.sites, now);
    if (taken) throw new Error(`Nginx already answers for one of these names in ${taken.file}.`);
    const { steps } = planSite({ names, port: a.port, https: a.https, email: "" }, routing, now);
    const notes: string[] = [];
    if (!choices(w).some((c) => c.port === a.port && c.up)) notes.push(t("Nothing is listening on port {0} right now.", a.port));
    if (steps.some((s) => s.id === "certificate")) {
      const ask = names.every((n) => mayLookUp(n, this.mentioned) || mayLookUp(n, routing.sites.flatMap((s) => s.names)));
      if (!ask) notes.push(t("TerDesk did not check whether {0} points to this server.", name));
      const dns = ask ? parseDns(must(await this.run(sh.lookup(names, this.desk.profile.host), { timeout: 40 })).stdout, routing.ips) : [];
      notes.push(...dns.filter((d) => !d.here).map((d) => (d.ips.length ? t("{0} points to another address: {1}.", d.name, d.ips.join(", ")) : t("{0} has no DNS record yet.", d.name))));
      notes.push(`${t("The certificate comes from Let's Encrypt. By continuing you accept its terms of use:")} letsencrypt.org/repository`);
    }
    const where = steps.some((s) => s.id === "certificate") ? "certificate" : "site";
    return steps.map((s) => (s.id === where && notes.length ? { ...s, warning: notes.join(" ") } : s));
  }

  /** Onaylanmış tek adım. Çıktısı modele de gider. */
  async execute(s: Step): Promise<{ ok: boolean; output: string }> {
    try {
      const r = await this.run(s.command, { sudo: s.sudo, timeout: s.timeout, ...(s.stdin !== undefined && { stdin: s.stdin }) });
      const output = [r.stdout.trim(), r.stderr.trim()].filter(Boolean).join("\n");
      return { ok: r.code === 0, output: r.code === 0 ? output : `${output}\nexit code ${r.code}${r.code === sh.EXIT.changed ? " (the file changed in the meantime, read it again)" : ""}`.trim() };
    } catch (e) {
      return { ok: false, output: explain(e) };
    }
  }
}
