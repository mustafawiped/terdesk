import { Folder, FolderUp, Rocket, ShieldCheck, SquareTerminal } from "lucide-react";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { must, useDesk, useLive, usePoll, useWin, type AppProps } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { parseContainers, type Container } from "../../lib/parse";
import { mainPort, parseProjects, stateOf, type Overview, type Project, type Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { Loading } from "../../ui";
import { t } from "../../i18n";
import { Detail, rememberFolder } from "./Detail";
import { runSteps, sendProject, type Run } from "./engine";
import { NewProject, type Launch } from "./NewProject";
import { dot, STATE } from "./shared";

export function Projects({ drop }: AppProps["projects"]) {
  const desk = useDesk();
  const win = useWin();
  const { online, touched } = useLive();
  const home = desk.info.home;
  const [view, setView] = useState<Overview | null>(null);
  const [containers, setContainers] = useState<Container[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [problem, setProblem] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [fresh, setFresh] = useState<AppProps["projects"]["drop"] | null>(null);
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const running = useRef(new Set<string>());
  const turn = useRef(0);
  // Çalıştırma sırasında açılan yetkiyi, daha önce başlamış okumalar da görsün.
  const allowed = useRef(false);
  allowed.current ||= admin;

  useEffect(() => {
    if (drop) setFresh(drop);
  }, [drop]);

  const load = useCallback(async (background = false) => {
    // Önce başlayan okuma sonra biterse, yeni durumun yerine eskisini yazmasın.
    const mine = ++turn.current;
    try {
      const o = parseProjects((await win.run(sh.projects(home), { background })).stdout);
      const docker = o.projects.filter((p) => p.kind !== "service");
      let found: Container[] | null = null;
      if (docker.length) {
        const needsAdmin = docker.some((p) => p.sudo);
        // Pencere kendiliğinden parola sormaz; Docker'ın durumunu görmek isteyen düğmeye basar.
        if (!needsAdmin || allowed.current) {
          const r = await win.run(sh.containers(), { sudo: needsAdmin, background });
          if (r.code === 0) found = parseContainers(r.stdout);
        }
      }
      if (mine !== turn.current) return;
      setContainers(found);
      setView(o);
      setProblem("");
    } catch (e) {
      if (mine !== turn.current) return;
      if (isCancelled(e)) setAdmin((allowed.current = false));
      else setProblem(explain(e));
    }
  }, [win, home, admin]);
  useEffect(() => {
    if (online) void load();
  }, [load, online, touched]);
  usePoll(() => load(true), admin && !desk.info.root ? 15000 : 4000);

  // Kurulum sırasında pencere kapanırsa sonraki adımlar çalışmaz; yarım kalan iş kullanıcıya söylenir.
  const guard = useCallback(() => {
    win.setGuard(running.current.size === 0 ? null : () =>
      desk.confirm({
        title: t("A project is still being set up"),
        body: t("The step that is running finishes on the server either way. If you also disconnect, the remaining steps do not start."),
        action: t("Close anyway"), danger: true,
      }));
  }, [win, desk]);

  /** Onaylanmış adımları yürütür; aynı proje için ikinci bir çalıştırma başlamaz. */
  const execute = useCallback(async (p: Project, steps: Step[]) => {
    if (running.current.has(p.name)) return;
    running.current.add(p.name);
    guard();
    if (p.sudo) setAdmin((allowed.current = true));
    const show = (r: Run) => setRuns((all) => ({ ...all, [p.name]: r }));
    let last: Run | null = null;
    try {
      // Son durum, servisin yeni hali okunduktan sonra gösterilir; yoksa bir an eskisi görünürdü.
      await runSteps({ desk, win }, steps, (r) => (r.error === null ? show(r) : (last = r)));
    } finally {
      running.current.delete(p.name);
      guard();
      await load(true);
      if (last) show(last);
    }
  }, [desk, win, load, guard]);

  const launch = async (l: Launch) => {
    try {
      if (!(await sendProject({ desk, win }, l.project, l.folder, l.env))) return;
    } catch (e) {
      if (!isCancelled(e)) desk.toast(explain(e), "error");
      return;
    }
    rememberFolder(desk.profile.id, l.project.name, l.folder.path);
    desk.touch();
    await load(true);
    setPicked(l.project.name);
    setFresh(null);
    void execute(l.project, l.steps);
  };

  const choose = async () => {
    try {
      const path = await pickFolder({ directory: true, title: t("Choose the project folder") });
      if (path) setFresh({ path, dir: home });
    } catch (e) {
      desk.toast(explain(e), "error");
    }
  };
  const remove = async (p: Project) => {
    const command = sh.projectRemove(p.kind, p.name, sh.projectHome(home, p.name));
    const sudo = p.kind === "service" || p.sudo;
    const ok = await desk.confirm({
      title: t("Remove {0} from the projects?", p.name),
      body: t("It stops running and no longer starts at boot. Its files stay in {0}; you can delete them in the Files window.", p.dir),
      command, sudo, action: t("Remove"), danger: true,
    });
    if (!ok) return;
    try {
      must(await win.run(command, { sudo, timeout: 300 }));
      setRuns(({ [p.name]: _, ...rest }) => rest);
      setPicked(null);
      desk.toast(t("{0} removed", p.name));
    } catch (e) {
      if (!isCancelled(e)) desk.toast(explain(e), "error");
    }
    await load(true);
  };

  if (fresh) return <NewProject key={fresh.path} path={fresh.path} parent={fresh.dir} onLaunch={launch} onClose={() => setFresh(null)} />;
  if (problem && !view) return <div className="empty"><p>{problem}</p><button className="btn" onClick={() => void load()}>{t("Try again")}</button></div>;
  if (!view) return <Loading text={t("Reading projects…")} />;
  if (view.projects.length === 0) {
    return (
      <div className="empty drop-zone" data-drop={home}>
        <div className="drop-road" aria-hidden="true">
          <i><Folder size={30} /></i><b /><i><SquareTerminal size={30} /></i><b /><i className="lit"><Rocket size={30} /></i>
        </div>
        <p>{t("Drag a project folder here from Windows. TerDesk works out how to run it and shows you the commands first.")}</p>
        <button className="btn primary" onClick={() => void choose()}><FolderUp size={16} /> {t("Choose a folder")}</button>
      </div>
    );
  }
  const current = view.projects.find((p) => p.name === picked) ?? null;
  const locked = !admin && view.projects.some((p) => p.sudo);
  return (
    <div className="split" data-drop={home}>
      <div className="split-list">
        <div className="toolbar">
          <button className="btn" onClick={() => void choose()}><FolderUp size={15} /> {t("New project")}</button>
          {locked && <button className="btn" title={t("Docker needs administrator rights here")} onClick={() => setAdmin(true)}><ShieldCheck size={15} /> {t("Docker status")}</button>}
        </div>
        <div className="rows">
          {view.projects.map((p) => {
            const { state, ports } = stateOf(p, view, containers);
            const port = mainPort(p, ports);
            return (
              <button key={p.name} className={`item ${picked === p.name ? "on" : ""}`} onClick={() => setPicked(p.name)}>
                <i className={`state ${dot(state)}`} />
                <span><b>{p.name}</b><small>{p.label}</small></span>
                <small className="right">{STATE[state]}{port && <><br />:{port.port}</>}</small>
              </button>
            );
          })}
        </div>
      </div>
      {current
        ? <Detail key={current.name} project={current} {...stateOf(current, view, containers)} run={runs[current.name] ?? null} onExecute={execute} onRemove={() => void remove(current)} refresh={() => load(true)} />
        : <p className="empty split-detail">{t("Select a project to see its logs and manage it. Drop a folder here to add one.")}</p>}
    </div>
  );
}
