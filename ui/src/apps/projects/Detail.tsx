import { CodeXml, Copy, ExternalLink, FolderOpen, Pencil, Play, RefreshCw, RotateCw, Square, Trash2, Waypoints } from "lucide-react";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { must, useBusy, useDesk, useWin } from "../../desk";
import { api, explain, isCancelled } from "../../ipc";
import { askForFix, askQuestion, parseAdvice, parseEnv, redact, type Advice, type Situation } from "../../lib/ai";
import {
  address, changed, compare, freePort, mainPort, parseManifest, parseToolbox, pickNode, problem, steps, tellingFiles,
  type Changes, type Folder, type Listening, type Project, type ProjectState, type Recipe, type Stamp, type Step, type Tools,
} from "../../lib/project";
import * as sh from "../../lib/shell";
import { plural, t } from "../../i18n";
import { LogView } from "../LogView";
import { AiAsk } from "./AiHelp";
import { saveProject, sendChanges, type Run } from "./engine";
import { AdviceNote, RecipeForm, Steps, tidy } from "./Form";
import { dot, STATE } from "./shared";

// Yerel klasörün yeri yalnızca bu bilgisayarı ilgilendirir; sunucuya yazılmaz.
const folderKey = (server: string, name: string) => `terdesk.folder.${server}.${name}`;
export const rememberFolder = (server: string, name: string, path: string) => localStorage.setItem(folderKey(server, name), path);

type Panel =
  | { kind: "update"; folder: Folder; old: Map<string, Stamp>; changes: Changes; steps: Step[] }
  | { kind: "edit"; recipe: Recipe; tools: Tools; advice: Advice | null }
  | { kind: "approve"; project: Project; steps: Step[] };

export function Detail(p: {
  project: Project;
  state: ProjectState;
  ports: Listening[];
  run: Run | null;
  onExecute(p: Project, steps: Step[]): Promise<void>;
  onRemove(): void;
  refresh(): Promise<void>;
}) {
  const desk = useDesk();
  const win = useWin();
  const { project, state, ports, run } = p;
  const { home, user, root, os } = desk.info;
  const stateDir = sh.projectHome(home, project.name);
  const runDir = project.cwd ? `${project.dir}/${project.cwd}` : project.dir;
  const docker = project.kind !== "service";
  const [panel, setPanel] = useState<Panel | null>(null);
  const [tab, setTab] = useState<"app" | "setup">("app");
  const [version, setVersion] = useState(0);
  const [busy, during] = useBusy();
  const working = state === "setup" || (run !== null && run.error === null);
  const failed = !working && (state === "failed" || !!run?.error);
  const port = mainPort(project, ports);
  const url = port && address(desk.profile.host, port.port);

  // Kurulum başlayınca onun kaydı, bitince projenin kendi kaydı öne gelir.
  const setupFailed = !!run?.error && ["packages", "node", "setup"].includes(run.steps[run.at]?.id ?? "");
  useEffect(() => setTab(working || setupFailed ? "setup" : "app"), [working, setupFailed]);

  const [reach, setReach] = useState<boolean | null>(null);
  useEffect(() => {
    setReach(null);
    if (!port || port.local) return;
    let gone = false;
    void api.canReach(desk.profile.host, port.port).then((ok) => !gone && setReach(ok), () => {});
    return () => void (gone = true);
  }, [desk, port?.port, port?.local]);

  const attempt = (work: () => Promise<void>) =>
    during(async () => {
      try {
        await work();
      } catch (e) {
        if (!isCancelled(e)) desk.toast(explain(e), "error");
      }
    });
  const tools = async () => parseToolbox(must(await win.run(sh.toolbox(home), { background: true })).stdout);
  const hasEnv = async (dir: string) => (await win.run(`[ -f ${sh.q(`${dir}/.env`)} ]`, { background: true })).code === 0;

  const act = (action: "start" | "stop" | "restart") =>
    attempt(async () => {
      const command = sh.projectAction(project.kind, action, project.name);
      const sudo = !docker || project.sudo;
      if (action === "stop" && !(await desk.confirm({ title: t("Stop {0}?", project.name), body: t("It stays stopped until you start it again."), command, sudo, action: t("Stop"), danger: true }))) return;
      must(await win.run(command, { sudo, timeout: 300 }));
      desk.toast(`${project.name}: ${{ start: t("started"), stop: t("stopped"), restart: t("restarted") }[action]}`);
      setVersion((v) => v + 1);
      await p.refresh();
    });

  const update = () =>
    attempt(async () => {
      const key = folderKey(desk.profile.id, project.name);
      let folder: Folder | null = null;
      const saved = localStorage.getItem(key);
      if (saved) folder = await api.scanFolder(saved).catch(() => null);
      if (!folder) {
        const path = await pickFolder({ directory: true, title: t("Choose the project folder") });
        if (!path) return;
        folder = await api.scanFolder(path);
      }
      // Boş ya da yanlış bir klasör, sunucudaki her şeyi sildirebilirdi.
      if (folder.files.length === 0) throw new Error(t("This folder has no files to send."));
      const old = parseManifest(must(await win.run(sh.readRecord(`${stateDir}/files`))).stdout);
      const first = changed(folder, old);
      const ask = [...first.send.map((f) => f.path), ...first.remove];
      const now = ask.length ? parseManifest((await win.run(sh.statListed(project.dir), { stdin: ask.map((f) => `${f}\0`).join("") })).stdout) : new Map<string, Stamp>();
      localStorage.setItem(key, folder.path);
      const list = steps(project, { home, user, root, tools: await tools(), env: folder.files.some((f) => f.path === (project.cwd ? `${project.cwd}/.env` : ".env")) || (await hasEnv(runDir)) });
      setPanel({ kind: "update", folder, old, changes: compare(folder, old, now), steps: list });
    });

  const review = (r: Recipe, box: Tools) =>
    attempt(async () => {
      const next: Project = { ...tidy(r), name: project.name, dir: project.dir, nodeDir: pickNode(r, box, home).dir, sudo: project.sudo };
      const wrong = problem(next);
      if (wrong) throw new Error(wrong);
      setPanel({ kind: "approve", project: next, steps: steps(next, { home, user, root, tools: box, env: await hasEnv(next.cwd ? `${next.dir}/${next.cwd}` : next.dir) }) });
    });

  const openEnv = () => attempt(async () => {
    if (!(await hasEnv(runDir))) must(await win.run(sh.writeRecord(`${runDir}/.env`, 0)));
    desk.open("editor", { path: `${runDir}/.env` });
  });

  const execute = (next: Project, list: Step[]) => {
    setPanel(null);
    setVersion((v) => v + 1);
    void p.onExecute(next, list).then(() => setVersion((v) => v + 1));
  };

  /** Yapay zekâya sorulacak her şey sunucudan yeni okunur. */
  const situation = async (withFiles: boolean): Promise<Situation> => {
    const quiet = { background: true };
    const secrets = parseEnv((await win.run(sh.readEnvFiles(project.dir), quiet)).stdout);
    const setup = (await win.run(sh.setupLog(stateDir), quiet)).stdout;
    let log = "";
    if (!setupFailed) {
      const command = sh.projectLogs(project.kind, project.name);
      let r = await win.run(command, { ...quiet, sudo: project.sudo });
      // Projenin kendi yazdıkları yetkisiz de okunur; parola yalnızca hiçbir şey görünmüyorsa istenir.
      if (!docker && !r.stdout.replace(/^-- .*$/gm, "").trim()) r = await win.run(command, { sudo: true });
      log = r.stdout;
    }
    let folder: Situation["folder"] = null;
    if (withFiles) {
      const files = (await win.run(sh.projectFiles(project.dir), quiet)).stdout.split("\n").filter(Boolean).map((l) => {
        const at = l.indexOf(" ");
        return { path: l.slice(at + 1), size: Number(l.slice(0, at)), mtime: 0, secret: false };
      });
      const listed: Folder = { path: project.dir, name: project.name, files, skipped: [], left: [] };
      const wanted = tellingFiles(listed);
      const texts = wanted.length ? (await win.run(sh.readSome(project.dir, wanted), quiet)).stdout.split(`${sh.SECTION}\n`) : [];
      folder = { folder: listed, texts: Object.fromEntries(wanted.map((f, i) => [f, texts[i] ?? ""])) };
    }
    return {
      project, folder, secrets, os, tools: await tools(),
      state: [STATE[state], run?.error ?? "", port ? `listening on port ${port.port}${port.local ? " (127.0.0.1 only)" : ""}` : "not listening on any port"].filter(Boolean).join("\n"),
      log: setupFailed ? setup : failed && setup ? `${redact(setup, secrets).slice(-2000)}\n--- program log ---\n${log}` : log,
      hide: [[home, "~"], [desk.profile.host, "[server]"], [desk.info.hostname, "[server]"]],
    };
  };

  if (panel) {
    const held = panel.kind === "update" ? panel.changes.clash : [];
    return (
      <div className="split-detail wizard">
        {panel.kind === "update" && (
          <Update {...panel} busy={busy} onBack={() => setPanel(null)} onGo={(replace) => void attempt(async () => {
            if (await sendChanges({ desk, win }, project, panel.folder, panel.old, panel.changes, new Set(replace ? [] : held))) execute(project, panel.steps);
          })} />
        )}
        {panel.kind === "edit" && (
          <>
            <div className="wizard-body">
              <h3>{t("How {0} runs", project.name)}</h3>
              {panel.advice && <AdviceNote advice={panel.advice} />}
              <RecipeForm value={panel.recipe} onChange={(recipe) => setPanel({ ...panel, recipe })} />
              <p><button className="link" onClick={() => void openEnv()}>{t("Open .env in the editor")}</button></p>
            </div>
            <footer>
              <button className="btn quiet" onClick={() => setPanel(null)}>{t("Cancel")}</button>
              <button className="btn primary" disabled={busy} onClick={() => void review(panel.recipe, panel.tools)}>{t("Continue")}</button>
            </footer>
          </>
        )}
        {panel.kind === "approve" && (
          <>
            <div className="wizard-body">
              <h3>{t("Approve what will run on {0}", desk.info.hostname)}</h3>
              <Steps steps={panel.steps} />
            </div>
            <footer>
              <button className="btn quiet" onClick={() => setPanel(null)}>{t("Cancel")}</button>
              <button className="btn primary" disabled={busy} onClick={() => void attempt(async () => {
                await saveProject({ desk, win }, panel.project);
                await p.refresh();
                execute(panel.project, panel.steps);
              })}><Play size={15} /> {t("Approve and run")}</button>
            </footer>
          </>
        )}
      </div>
    );
  }

  const edit = (recipe: Recipe, advice: Advice | null) => attempt(async () => {
    const box = await tools();
    // Yapay zekâ kapının başka bir projede olduğunu bilmeyebilir.
    const free = recipe.port === null || recipe.port === project.port || docker ? recipe.port : freePort(recipe.port, box.busy);
    setPanel({ kind: "edit", recipe: { ...recipe, port: free }, advice, tools: box });
  });
  const step = run?.steps[run.at];

  return (
    <div className="split-detail project">
      <header>
        <h3>{project.name}</h3>
        <p><button className="link" onClick={() => desk.open("files", { path: project.dir })}>{project.dir}</button></p>
        <p className="tags">
          <span><i className={`state ${dot(state)}`} /> {STATE[state]}</span>
          <span>{project.label}</span>
          {url && <span className="selectable">{url}</span>}
        </p>
        {working && step && <p role="status">{t("Step {0} of {1}: {2}…", run!.at + 1, run!.steps.length, step.title)}</p>}
        {run?.error && !working && <p className="error" role="alert">{run.error}</p>}
        {!working && state === "failed" && !run?.error && <p className="error">{t("The project keeps stopping. The log below says why.")}</p>}
        {!working && state === "running" && !port && project.port !== null && <p className="risk">{t("It is running but not listening on a port yet. Some projects need a little time; if this stays, look at the log.")}</p>}
        {port?.local && <p className="risk">{t("It only accepts connections from the server itself (127.0.0.1). To open it from outside, make it listen on 0.0.0.0.")}</p>}
        {port && reach === false && <p className="risk">{t("It is running, but port {0} cannot be reached from this computer. A firewall may be blocking it: allow it with \"sudo ufw allow {0}/tcp\", or in your hosting provider's panel.", port.port)}</p>}
        <div className="actions">
          {url && !port!.local && <button className="btn primary" onClick={() => void attempt(() => api.openSite(url))}><ExternalLink size={15} /> {t("Open site")}</button>}
          {url && <button className="icon-btn" title={t("Copy address")} aria-label={t("Copy address")} onClick={() => void navigator.clipboard.writeText(url).then(() => desk.toast(t("Address copied")))}><Copy size={15} /></button>}
          {port && !working && <button className="btn" onClick={() => desk.open("routes", { target: { port: port.port } })}><Waypoints size={15} /> {t("Connect a domain")}</button>}
          {working ? (
            <button className="btn" onClick={() => void attempt(async () => void must(await win.run(sh.setupCancel(stateDir), { sudo: step?.sudo ?? project.sudo })))}><Square size={14} /> {t("Stop setup")}</button>
          ) : (
            <>
              {state === "running" || state === "starting" || state === "failed" ? (
                <>
                  <button className="btn" disabled={busy} onClick={() => void act("restart")}><RotateCw size={15} /> {t("Restart")}</button>
                  <button className="btn" disabled={busy} onClick={() => void act("stop")}><Square size={14} /> {t("Stop")}</button>
                </>
              ) : state === "new" ? <button className="btn primary" disabled={busy} onClick={() => void attempt(async () => review(project, await tools()))}><Play size={15} /> {t("Set up")}</button>
                : <button className="btn" disabled={busy} onClick={() => void act("start")}><Play size={15} /> {t("Start")}</button>}
              <button className="btn" disabled={busy} title={t("Send the changed files and restart")} onClick={() => void update()}><RefreshCw size={15} /> {t("Update")}</button>
              <button className="btn" disabled={busy} onClick={() => void edit(project, null)}><Pencil size={15} /> {t("Change commands")}</button>
              <button className="icon-btn" title={t("Work on it with Claude Code")} aria-label={t("Work on it with Claude Code")} onClick={() => desk.open("code", { dir: project.dir })}><CodeXml size={16} /></button>
              <button className="icon-btn" title={t("Open folder")} aria-label={t("Open folder")} onClick={() => desk.open("files", { path: project.dir })}><FolderOpen size={16} /></button>
              <button className="icon-btn" title={t("Remove")} aria-label={t("Remove {0}", project.name)} disabled={busy} onClick={p.onRemove}><Trash2 size={16} /></button>
            </>
          )}
        </div>
      </header>
      {!working && (failed ? (
        <details className="ai" open>
          <summary>{t("Ask an AI why it failed")}</summary>
          <AiAsk action={t("Find the cause and suggest a fix")} make={async () => askForFix(await situation(true))} onAnswer={(text) => {
            const advice = parseAdvice(text, project);
            void edit(advice.canRun ? advice.recipe : project, advice);
          }} />
        </details>
      ) : <Questions ask={async (q) => askQuestion(await situation(false), q)} />)}
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "app"} onClick={() => setTab("app")}>{t("Program log")}</button>
        <button role="tab" aria-selected={tab === "setup"} onClick={() => setTab("setup")}>{t("Setup log")}</button>
      </div>
      {tab === "setup" ? <LogView key="setup" command={sh.setupLog(stateDir)} version={version} />
        : <LogView key="app" command={sh.projectLogs(project.kind, project.name)} sudo={project.sudo} version={version} />}
    </div>
  );
}

function Questions({ ask }: { ask(question: string): Promise<ReturnType<typeof askQuestion>> }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const ready: [string, string][] = [
    [t("Check the log"), t("Look through the log. Are there errors or warnings I should act on? What do they mean?")],
    [t("Summarise"), t("Summarise in a few sentences how this project is doing right now.")],
  ];
  return (
    <details className="ai">
      <summary>{t("Ask an AI about this project")}</summary>
      <div className="row">
        <input aria-label={t("Your question")} placeholder={t("Your question")} value={question} onChange={(e) => setQuestion(e.target.value)} />
        {ready.map(([label, text]) => <button key={label} className="btn" onClick={() => setQuestion(text)}>{label}</button>)}
      </div>
      <AiAsk action={t("Ask")} disabled={!question.trim()} make={() => ask(question.trim())} onAnswer={setAnswer} />
      {answer && <p className="answer selectable" role="status">{answer}</p>}
    </details>
  );
}

function Update({ changes: c, steps, busy, onBack, onGo }: Extract<Panel, { kind: "update" }> & { busy: boolean; onBack(): void; onGo(replace: boolean): void }) {
  const [replace, setReplace] = useState(false);
  const held = new Set(replace ? [] : c.clash);
  const send = c.send.map((f) => f.path).filter((f) => !held.has(f));
  const remove = c.remove.filter((f) => !held.has(f));
  const list = (names: string[]) => names.slice(0, 12).join("\n") + (names.length > 12 ? `\n${t("{0} more", names.length - 12)}` : "");
  return (
    <>
      <div className="wizard-body">
        <h3>{t("Update the project")}</h3>
        {send.length + remove.length + held.size === 0 && <p>{t("No file changed since the last time. You can still run the steps again.")}</p>}
        {send.length > 0 && <><p>{plural(send.length, "{0} new or changed file is sent:", "{0} new or changed files are sent:")}</p><pre className="command">{list(send)}</pre></>}
        {remove.length > 0 && <><p>{plural(remove.length, "{0} file you deleted here is deleted on the server too:", "{0} files you deleted here are deleted on the server too:")}</p><pre className="command">{list(remove)}</pre></>}
        {c.clash.length > 0 && (
          <div className="note">
            <div>
              <p>{t("These also changed on the server, for example because the program writes to them. They are left alone:")}</p>
              <pre className="command">{list(c.clash)}</pre>
              <label className="check"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> {t("Replace the server's version with mine")}</label>
            </div>
          </div>
        )}
        <Steps steps={steps} />
      </div>
      <footer>
        <button className="btn quiet" disabled={busy} onClick={onBack}>{t("Cancel")}</button>
        <button className="btn primary" disabled={busy} onClick={() => onGo(replace)}><RefreshCw size={15} /> {busy ? t("Sending…") : t("Approve and update")}</button>
      </footer>
    </>
  );
}
