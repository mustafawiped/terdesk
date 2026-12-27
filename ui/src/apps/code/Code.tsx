import { CodeXml, Download, LogIn, Play, Plus, Square, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { must, useBusy, useDesk, useLive, usePoll, useWin, type AppProps } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { canRunHere, parseCode, parseFolders, parseSessions, sessionName, tight, type CodeFolder, type CodeState, type Session } from "../../lib/code";
import { bytes, when } from "../../lib/format";
import { parseProjects, type Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { Loading } from "../../ui";
import { plural, t } from "../../i18n";
import { runSteps, type Run } from "../projects/engine";
import { Progress, Steps } from "../projects/Form";
import { setupSteps } from "./steps";

type View = { kind: "home" } | { kind: "approve"; steps: Step[] } | { kind: "run"; run: Run; log: string };

const MODES: [sh.CodeMode, string, string][] = [
  ["default", t("Ask before each change"), t("It reads freely, and asks before it changes a file or runs a command.")],
  ["plan", t("Plan first"), t("It looks around and writes a plan. Nothing changes until you accept the plan.")],
  ["acceptEdits", t("Edit files without asking"), t("It changes files in the folder on its own, and still asks before most commands.")],
];
const saved = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
};

export default function Code({ dir: wanted }: AppProps["code"]) {
  const desk = useDesk();
  const win = useWin();
  const { online, touched } = useLive();
  const { home, root, hostname } = desk.info;
  const recentKey = `terdesk.code.${desk.profile.id}`;
  const [state, setState] = useState<CodeState | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [folders, setFolders] = useState<CodeFolder[]>([]);
  const [problem, setProblem] = useState("");
  const [view, setView] = useState<View>({ kind: "home" });
  const [mode, setMode] = useState<sh.CodeMode>(() => saved<sh.CodeMode>("terdesk.code.mode", "default"));
  const [other, setOther] = useState("");
  const [busy, during] = useBusy();
  const ready = state !== null && state.program !== null && state.tmux && state.conf === sh.CODE_CONF;

  const load = useCallback(async () => {
    try {
      const got = parseCode((await win.run(sh.codeStatus(home), { background: true })).stdout);
      const own = parseProjects((await win.run(sh.projects(home), { background: true })).stdout).projects.map((p) => p.dir);
      const dirs = [...new Set([...(wanted ? [wanted] : []), ...saved<string[]>(recentKey, []), ...own, home])].slice(0, 16);
      const list = parseFolders((await win.run(sh.codeFolders(home, dirs), { background: true })).stdout, dirs);
      setState(got);
      setFolders(list.filter((f) => f.exists));
      setProblem("");
    } catch (e) {
      if (!isCancelled(e)) setProblem(explain(e));
    }
  }, [win, home, recentKey, wanted]);
  useEffect(() => {
    if (online) void load();
  }, [load, online, touched]);

  const watch = useCallback(async () => {
    setSessions(parseSessions((await win.run(sh.codeSessions(home), { background: true })).stdout, hostname));
  }, [win, home, hostname]);
  usePoll(watch, 3000, ready && view.kind === "home");
  // Biten oturum, klasörün "son konuşma" saatini değiştirir.
  const count = useRef(0);
  useEffect(() => {
    if (sessions.length < count.current) void load();
    count.current = sessions.length;
  }, [sessions.length, load]);

  const attempt = (work: () => Promise<unknown>) =>
    during(async () => {
      try {
        await work();
      } catch (e) {
        if (!isCancelled(e)) desk.toast(explain(e), "error");
      }
    });

  const execute = async (steps: Step[]) => {
    win.setGuard(() => desk.confirm({ title: t("The change is still being applied"), body: t("The step that is running finishes on the server either way, but the remaining steps do not start."), action: t("Close anyway"), danger: true }));
    let ok = false;
    try {
      ok = await runSteps({ desk, win }, steps, (run) => setView({ kind: "run", run, log: "" }));
      if (!ok) {
        const log = (await win.run(sh.setupLog(sh.codeHome(home)), { background: true })).stdout;
        setView((v) => (v.kind === "run" ? { ...v, log } : v));
      }
    } catch (e) {
      if (!isCancelled(e)) desk.toast(explain(e), "error");
    } finally {
      win.setGuard(null);
      await load();
    }
    if (ok) setView({ kind: "home" });
  };

  const start = (dir: string, how: sh.CodeStart) =>
    attempt(async () => {
      if ((await win.run(`[ -d ${sh.q(dir)} ]`, { background: true })).code !== 0) throw new Error(t("There is no folder at {0}.", dir));
      // Adlar sunucudan yeni okunur: listedeki eskiyse komut var olan bir oturuma bağlanırdı.
      const open = parseSessions(must(await win.run(sh.codeSessions(home), { background: true })).stdout, hostname);
      const name = sessionName(dir, open.map((s) => s.name));
      localStorage.setItem(recentKey, JSON.stringify([dir, ...saved<string[]>(recentKey, []).filter((d) => d !== dir)].slice(0, 8)));
      desk.open("terminal", { command: sh.codeOpen(home, state!.program!, name, dir, mode, how), title: name, session: { again: sh.codeAttach(home, name) } });
      setOther("");
      await load();
    });
  const attach = (s: Session) => {
    const command = sh.codeAttach(home, s.name);
    desk.open("terminal", { command, title: s.name, session: { again: command } });
  };
  const stop = (s: Session) =>
    attempt(async () => {
      const command = sh.codeStop(home, s.name);
      if (!(await desk.confirm({ title: t("End the session {0}?", s.name), body: t("What it is doing right now is cut off. The conversation is kept: you can go on with it later from the same folder."), command, action: t("End session"), danger: true }))) return;
      must(await win.run(command));
      await watch();
    });
  const signIn = (billing: "plan" | "api") =>
    desk.open("terminal", { command: sh.codeLogin(state!.program!, billing), title: t("Sign in to Claude Code"), onExit: () => void load() });
  const signOut = () =>
    attempt(async () => {
      const command = sh.codeLogout(state!.program!);
      if (!(await desk.confirm({ title: t("Sign out of Claude Code on this server?"), body: t("Open sessions cannot go on until you sign in again."), command, action: t("Sign out"), danger: true }))) return;
      must(await win.run(command, { timeout: 60 }));
      await load();
    });
  const remove = () =>
    attempt(async () => {
      const command = sh.codeRemove(home);
      const ok = await desk.confirm({
        title: t("Remove Claude Code from this server?"), body: t("Open sessions end. Your conversations, settings and sign-in stay in {0}; sign out first if you do not want that.", `${home}/.claude`),
        command, action: t("Remove"), danger: true,
      });
      if (!ok) return;
      must(await win.run(command, { timeout: 120 }));
      setSessions([]);
      await load();
    });

  if (view.kind === "run") {
    const { run: { steps, at, error }, log } = view;
    return (
      <div className="wizard">
        <div className="wizard-body">
          <Progress steps={steps} at={at} failed={!!error} />
          {!error && steps[at]?.id === "claude" && <p className="muted">{t("About 300 MB is downloaded. It can take a few minutes.")}</p>}
          {error && <p className="error selectable" role="alert">{error}</p>}
          {error && log && <pre className="command selectable">{log}</pre>}
        </div>
        {error && <footer><button className="btn" onClick={() => setView({ kind: "home" })}>{t("Back")}</button></footer>}
      </div>
    );
  }
  if (view.kind === "approve") {
    return (
      <div className="wizard">
        <div className="wizard-body"><h3>{t("Approve what will run on {0}", hostname)}</h3><Steps steps={view.steps} /></div>
        <footer>
          <button className="btn quiet" onClick={() => setView({ kind: "home" })}>{t("Cancel")}</button>
          <button className="btn primary" onClick={() => void execute(view.steps)}>{t("Approve and install")}</button>
        </footer>
      </div>
    );
  }
  if (problem && !state) return <div className="empty"><p>{problem}</p><button className="btn" onClick={() => void load()}>{t("Try again")}</button></div>;
  if (!state) return <Loading text={t("Looking for Claude Code on the server…")} />;

  const power = root || state.docker;
  const memory = tight(state.memory) && <p className="risk"><TriangleAlert size={15} /> {t("Claude Code asks for 4 GB of memory; this server has {0}. It may be slow or get stopped while your sites are busy.", bytes(state.memory))}</p>;

  if (!ready) {
    const fits = canRunHere(state.arch);
    return (
      <div className="guard-intro">
        <div className="code-demo" aria-hidden="true"><p><b>&gt;</b> <span>{t("why does the shop page answer slowly?")}</span></p><p /><p /><p /></div>
        <h3>{t("Claude Code, working on your server")}</h3>
        <p>{t("It reads the code where it runs, finds problems and fixes them with your permission. A session lives on the server: close the window or lose the connection, and it carries on.")}</p>
        {!fits && <p className="error">{t("Claude Code does not run on this kind of processor ({0}).", state.arch || "?")}</p>}
        {fits && memory}
        {fits && <div className="actions"><button className="btn primary" onClick={() => setView({ kind: "approve", steps: setupSteps(state, home) })}><Download size={16} /> {state.program ? t("Prepare the sessions") : t("Install on this server")}</button></div>}
        <small>{t("You need a paid Claude plan or an Anthropic Console account. You sign in to Anthropic's own program; TerDesk neither sees nor stores it. What you ask it and the files it reads go to Anthropic.")}</small>
      </div>
    );
  }

  return (
    <div className="guard code">
      <header>
        <div>
          <h3>{sessions.length ? plural(sessions.length, "{0} session is open", "{0} sessions are open") : t("No open session")}</h3>
          <p className="muted">{t("They keep running on the server when you close the window or the connection drops.")}</p>
        </div>
      </header>
      {state.signedIn === false && (
        <Note text={t("Claude Code is not signed in on this server yet. Open the address it shows, then paste the code you get into its window.")}>
          <button className="btn" onClick={() => signIn("api")}>{t("Console account (pay per use)")}</button>
          <button className="btn primary" onClick={() => signIn("plan")}><LogIn size={15} /> {t("Sign in")}</button>
        </Note>
      )}
      <div className="guard-body">
        {sessions.length > 0 && (
          <ul className="code-tiles">
            {sessions.map((s) => (
              <li key={s.name} className={s.busy ? "busy" : ""}>
                <button className="code-screen" title={t("Open {0}", s.name)} aria-label={t("Open {0}", s.name)} onClick={() => attach(s)}><pre aria-hidden="true">{s.screen.join("\n")}</pre></button>
                <div>
                  <b>{s.name}</b>
                  <span title={s.dir}>{s.title || s.dir}</span>
                  <small>{s.busy ? t("Working") : s.attached ? t("Open in a window") : t("Waiting for you")}</small>
                  <button className="icon-btn" disabled={busy} title={t("End session")} aria-label={t("End the session {0}", s.name)} onClick={() => void stop(s)}><Square size={14} /></button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <section className="hole-group code-new">
          <h4>{t("Start in a folder")}</h4>
          <div className="segments" role="radiogroup" aria-label={t("What it may do on its own")}>
            {MODES.map(([id, label]) => (
              <label key={id}><input type="radio" name={`code-${win.id}`} checked={mode === id} onChange={() => { setMode(id); localStorage.setItem("terdesk.code.mode", JSON.stringify(id)); }} /><span>{label}</span></label>
            ))}
          </div>
          <p className="muted">{MODES.find(([id]) => id === mode)?.[2]}</p>
          {power && <p className="risk"><TriangleAlert size={15} /> {t("{0} has full control of this server. Read each command before you allow it.", desk.info.user)}</p>}
          {memory}
          <ul className="code-folders">
            {folders.map((f) => (
              <li key={f.dir} className={f.dir === wanted ? "wanted" : ""}>
                <div><b>{f.dir === home ? t("Home folder") : sh.basename(f.dir)}</b><small className="selectable">{f.dir}</small></div>
                {f.last > 0 && (
                  <>
                    <small>{t("Last conversation: {0}", when(f.last))}</small>
                    <button className="link" disabled={busy} onClick={() => void start(f.dir, "resume")}>{t("Older ones")}</button>
                    <button className="btn" disabled={busy} onClick={() => void start(f.dir, "continue")}><Play size={14} /> {t("Carry on")}</button>
                  </>
                )}
                <button className="btn" disabled={busy} onClick={() => void start(f.dir, "new")}><Plus size={15} /> {t("New")}</button>
              </li>
            ))}
          </ul>
          <form onSubmit={(e) => { e.preventDefault(); const d = other.trim().replace(/^~(?=\/|$)/, home).replace(/(.)\/+$/, "$1"); if (d.startsWith("/")) void start(d, "new"); else desk.toast(t("Write the full path, starting with /."), "error"); }}>
            <input aria-label={t("Another folder")} placeholder={t("Another folder, for example /var/www/shop")} value={other} onChange={(e) => setOther(e.target.value)} />
            <button className="btn" disabled={busy || !other.trim()}><CodeXml size={15} /> {t("Start here")}</button>
          </form>
        </section>

        <p className="guard-limits code-foot">
          <span>Claude Code {state.version}.{state.signedIn && ` ${t("Signed in.")}`} {t("Shift+Enter starts a new line. Hold Shift to select text with the mouse as usual.")}</span>
          {state.signedIn && <button className="link" disabled={busy} onClick={() => void signOut()}>{t("Sign out")}</button>}
          {state.own && <button className="link" disabled={busy} onClick={() => void remove()}>{t("Remove from the server")}</button>}
        </p>
      </div>
    </div>
  );
}

function Note({ text, children }: { text: string; children?: ReactNode }) {
  return <div className="banner" role="status"><LogIn size={18} /><span>{text}</span>{children}</div>;
}
