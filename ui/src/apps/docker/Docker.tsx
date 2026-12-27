import { ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { must, useBusy, useDesk, useLive, usePoll, useWin, type AppProps, type ConfirmOptions } from "../../desk";
import { explain, isCancelled, isDenied } from "../../ipc";
import { byName } from "../../lib/format";
import { parseContainers, type Container } from "../../lib/parse";
import * as sh from "../../lib/shell";
import { Containers } from "./Containers";
import { Images } from "./Images";
import { DockerContext, type DockerApi, type DockerTab } from "./shared";
import { Cleanup, Networks, Volumes } from "./Storage";
import { Loading } from "../../ui";
import { t } from "../../i18n";

const TABS: [DockerTab, string][] = [
  ["containers", t("Containers")], ["images", t("Images")], ["volumes", t("Volumes")], ["networks", t("Networks")], ["cleanup", t("Cleanup")],
];

export function Docker({ pick }: AppProps["docker"]) {
  const desk = useDesk();
  const win = useWin();
  const { online } = useLive();
  const [containers, setContainers] = useState<Container[] | null>(null);
  const [problem, setProblem] = useState<{ text: string; denied: boolean } | null>(null);
  const [admin, setAdmin] = useState(false);
  const [{ tab, picked }, setPlace] = useState<{ tab: DockerTab; picked: string | null }>({ tab: "containers", picked: null });
  const [version, setVersion] = useState(0);
  const [busy, during] = useBusy();

  /** Son okunan ham liste: değişmediyse kapsayıcılar yeniden çizilmez. */
  const read = useRef<string | null>(null);
  const load = useCallback(async (background = false) => {
    try {
      const r = await win.run(sh.containers(), { sudo: admin, background });
      if (r.code !== 0) {
        const denied = isDenied(r.stderr);
        return setProblem({ denied, text: denied ? t("You do not have permission to use Docker.") : /cannot connect|failed to connect|is the docker daemon running/i.test(r.stderr) ? t("Docker is not running. Start the docker service in the Services window.") : explain({ kind: "other", message: r.stderr }) });
      }
      setProblem(null);
      if (r.stdout === read.current) return;
      read.current = r.stdout;
      setContainers(parseContainers(r.stdout).sort((a, b) => byName(a.project || a.service, b.project || b.service) || byName(a.name, b.name)));
    } catch (e) {
      if (isCancelled(e)) setAdmin(false);
      else setProblem({ text: explain(e), denied: false });
    }
  }, [win, admin]);
  useEffect(() => {
    if (online) void load();
  }, [load, online]);
  // Yöneticiyken seyrek: her sudo komutu sunucunun güvenlik kaydına satır ekler.
  const pace = admin && !desk.info.root ? 30000 : 5000;
  usePoll(() => load(true), pace, containers !== null && !problem);
  useEffect(() => win.setAdmin(admin), [win, admin]);

  const wanted = useRef<string | undefined>(undefined);
  useEffect(() => { wanted.current = pick; }, [pick]);
  useEffect(() => {
    const c = wanted.current && containers?.find((x) => x.name === wanted.current);
    if (!c) return;
    wanted.current = undefined;
    setPlace({ tab: "containers", picked: c.id });
  }, [containers, pick]);

  const refresh = useCallback(async () => {
    await load(true);
    setVersion((v) => v + 1);
  }, [load]);

  const api = useMemo<DockerApi>(
    () => ({
      admin, busy, version, pace, refresh,
      containers: containers ?? [],
      picked,
      go: (to, pick = null) => setPlace({ tab: to, picked: pick }),
      terminal: (command, title) => desk.open("terminal", { command, title, onExit: () => void refresh() }),
      act: (command, done, ask?: Omit<ConfirmOptions, "command" | "sudo">) =>
        during(async () => {
          if (ask && !(await desk.confirm({ ...ask, command, sudo: admin }))) return false;
          let ok = false;
          try {
            must(await win.run(command, { sudo: admin, timeout: 300 }));
            desk.toast(done);
            ok = true;
          } catch (e) {
            if (!isCancelled(e)) desk.toast(explain(e), "error");
          }
          await refresh();
          return ok;
        }),
    }),
    [admin, busy, version, pace, refresh, containers, picked, desk, win],
  );

  if (problem)
    return (
      <div className="empty"><p>{problem.text}</p>
        {problem.denied && !admin ? <button className="btn" onClick={() => setAdmin(true)}><ShieldCheck size={16} /> {t("Open as administrator")}</button>
          : <button className="btn" onClick={() => void load()}>{t("Try again")}</button>}
      </div>
    );
  if (!containers) return <Loading text={t("Reading Docker…")} />;
  const running = containers.filter((c) => c.state === "running").length;
  return (
    <DockerContext.Provider value={api}>
      <div className="docker">
        <div className="toolbar">
          <div className="tabs" role="tablist">
            {TABS.map(([id, text]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => api.go(id)}>{text}</button>
            ))}
          </div>
          <small className="summary">{containers.length ? t("{0} running, {1} stopped", running, containers.length - running) : t("No containers")}</small>
        </div>
        <div className="docker-body">
          {tab === "containers" && <Containers />}
          {tab === "images" && <Images />}
          {tab === "volumes" && <Volumes />}
          {tab === "networks" && <Networks />}
          {tab === "cleanup" && <Cleanup />}
        </div>
      </div>
    </DockerContext.Provider>
  );
}
