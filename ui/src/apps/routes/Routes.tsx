import { Activity, CornerDownLeft, Play, Plus, RefreshCw, Search, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { must, useBusy, useDesk, useLive, usePoll, useWin, type AppProps } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { answer, brokenStops, buildFlow, haPace, paces as measure, type Stop } from "../../lib/flow";
import {
  choices, commonStep, hasCommon, installNginx, parseCerts, parseRouting, parseTraffic, planRemove, planRetarget, retarget, whoIs, world as makeWorld,
  type Routing, type Rule, type Site, type Traffic, type World,
} from "../../lib/nginx";
import type { Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { plural, t } from "../../i18n";
import { runSteps, type Run } from "../projects/engine";
import { Progress, Steps } from "../projects/Form";
import { Connect } from "./Connect";
import { RouteMap } from "./Map";
import { siteName } from "./names";
import { FileButton, StopPanel, TracePanel, WayPanel } from "./Panel";

type View =
  | { kind: "map" }
  | { kind: "connect"; now: Site | null; port: number | null }
  | { kind: "approve"; title: string; steps: Step[]; done: string; pick: string | null }
  | { kind: "run"; run: Run; done: string };

export function Routes({ target }: AppProps["routes"]) {
  const desk = useDesk();
  const win = useWin();
  const { online, touched } = useLive();
  const home = desk.info.home;
  const [data, setData] = useState<{ routing: Routing; world: World } | null>(null);
  const [locked, setLocked] = useState(false);
  const [problem, setProblem] = useState("");
  const [traffic, setTraffic] = useState<Traffic | null>(null);
  const [certs, setCerts] = useState<Map<string, number>>(new Map());
  const [view, setView] = useState<View>({ kind: "map" });
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sent, setSent] = useState(0);
  const [rates, setRates] = useState<Map<string, number>>(new Map());
  const before = useRef<Routing["haproxy"]>(null);
  /** Son okunan ham metin: değişmediyse harita baştan kurulmaz. */
  const read = useRef("");
  const [busy, during] = useBusy();
  const working = useRef(false);
  const turn = useRef(0);

  useEffect(() => {
    if (target && !working.current) setView({ kind: "connect", now: null, port: target.port });
  }, [target]);

  const load = useCallback(async (background = false) => {
    const mine = ++turn.current;
    try {
      const text = must(await win.run(sh.routing(), { sudo: true, background, timeout: 60 })).stdout;
      const projects = (await win.run(sh.projects(home), { background: true })).stdout;
      if (mine !== turn.current) return;
      const now = text + projects;
      // HAProxy'nin hızı iki okumanın arasındaki süreden çıkar: metin aynı kalsa da yeniden hesaplanır.
      if (now !== read.current || before.current) {
        const routing = parseRouting(text);
        setRates((old) => { const next = haPace(before.current, routing.haproxy); return next.size ? next : routing.haproxy ? old : new Map(); });
        if (routing.haproxy) before.current = routing.haproxy;
        setData({ routing, world: makeWorld(routing, projects) });
        read.current = now;
      }
      setLocked(false);
      setProblem("");
    } catch (e) {
      if (mine !== turn.current) return;
      if (isCancelled(e)) setLocked(true);
      else setProblem(explain(e));
    }
  }, [win, home]);
  useEffect(() => {
    if (online) void load();
  }, [load, online, touched]);
  // Ayarı okumak yetki ister ve her sudo komutu güvenlik kaydına yazılır; canlı trafik ise yetkisiz okunur.
  usePoll(() => load(true), desk.info.root ? 8000 : 30000, data !== null && !locked && view.kind === "map");
  const counting = data !== null && hasCommon(data.routing);
  usePoll(async () => setTraffic(parseTraffic((await win.run(sh.traffic(), { background: true })).stdout)), 3000, counting && view.kind === "map");

  const wanted = useMemo(() => [...new Set((data?.routing.sites ?? []).flatMap((s) => s.cert ?? []))].join("\n"), [data]);
  useEffect(() => {
    if (!wanted) return setCerts(new Map());
    win.run(sh.certificates(wanted.split("\n")), { sudo: true, background: true }).then((r) => setCerts(parseCerts(r.stdout)), () => {});
  }, [win, wanted]);

  const guard = useCallback((on: boolean) => {
    working.current = on;
    win.setGuard(on ? () => desk.confirm({ title: t("The change is still being applied"), body: t("The step that is running finishes on the server either way, but the remaining steps do not start."), action: t("Close anyway"), danger: true }) : null);
  }, [win, desk]);

  const execute = async (steps: Step[], done: string, pick: string | null) => {
    guard(true);
    const show = (run: Run) => setView({ kind: "run", run, done });
    let ok = false;
    try {
      ok = await runSteps({ desk, win }, steps, show);
    } finally {
      guard(false);
      await load(true);
    }
    if (!ok) return;
    desk.toast(done);
    setPicked(pick);
    setView({ kind: "map" });
  };
  const flow = useMemo(() => (data ? buildFlow(data.routing, data.world) : null), [data]);
  const broken = useMemo(() => (flow ? brokenStops(flow) : new Map()), [flow]);
  const asked = useDeferredValue(query);
  const said = useMemo(() => (flow && asked.trim() ? answer(flow, asked) : null), [flow, asked]);
  const shown = said?.kind === "search" ? said.flow : flow;
  const rate = useMemo(() => (flow ? measure(flow, traffic, rates) : null), [flow, traffic, rates]);
  const attempt = (work: () => Promise<unknown>) =>
    during(async () => {
      try {
        await work();
      } catch (e) {
        if (!isCancelled(e)) desk.toast(explain(e), "error");
      }
    });

  if (view.kind === "run") return <Running {...view} onBack={() => setView({ kind: "map" })} />;
  if (locked && !data) {
    return (
      <div className="empty"><p>{t("The routing settings can only be read with administrator rights.")}</p>
        <button className="btn" onClick={() => void load()}><ShieldCheck size={16} /> {t("Open as administrator")}</button>
      </div>
    );
  }
  if (problem && !data) return <div className="empty"><p>{problem}</p><button className="btn" onClick={() => void load()}>{t("Try again")}</button></div>;
  if (!data || !flow || !shown || !rate) return <div className="empty"><i className="tracks" aria-hidden="true"><b /><b /><b /></i><p>{t("Following the roads into the server…")}</p></div>;
  const { routing, world } = data;

  if (view.kind === "approve") {
    return (
      <div className="wizard">
        <div className="wizard-body"><h3>{view.title}</h3><Steps steps={view.steps} /></div>
        <footer>
          <button className="btn quiet" onClick={() => setView({ kind: "map" })}>{t("Cancel")}</button>
          <button className="btn primary" onClick={() => void execute(view.steps, view.done, view.pick)}>{t("Approve and apply")}</button>
        </footer>
      </div>
    );
  }
  if (view.kind === "connect") {
    return (
      <Connect key={`${view.now?.id}:${view.port}`} routing={routing} world={world} now={view.now} port={view.port} onClose={() => setView({ kind: "map" })}
        onRun={(plan, name) => void execute(plan.steps, t("{0} is connected", name), null)} />
    );
  }

  const way = flow.gates.flatMap((g) => g.ways).find((x) => x.id === picked);
  const stop = flow.stops.find((s) => s.id === picked);
  const path = said?.kind === "trace" ? said.trace : null;
  const bad = flow.stops.filter((s) => broken.has(s.id));
  const names = flow.gates.reduce((n, g) => n + g.ways.filter((x) => x.names.length).length, 0);
  const pick = (id: string | null) => {
    setPicked(id);
    if (path) setQuery("");
  };
  const connect = () => (routing.installed ? setView({ kind: "connect", now: null, port: null }) : setView({ kind: "approve", title: t("Install Nginx"), steps: installNginx(), done: t("Nginx is installed"), pick: null }));
  /** Bu durağa alan adı bağlanabilecek kapı: sunucunun içinden ulaşılabilen. */
  const portFor = (s: Stop) => (routing.installed && !routing.problem ? (choices(world).find((x) => whoIs({ host: "127.0.0.1", port: x.port }, world).id === s.id)?.port ?? null) : null);
  const brokenAt = / in (\/\S+):\d+/.exec(routing.problem)?.[1];
  return (
    <div className="routes">
      <form className="route-bar" onSubmit={(e) => { e.preventDefault(); if (path) setSent((n) => n + 1); }}>
        <label className="route-ask">
          <Search size={17} />
          <input type="text" spellCheck={false} autoComplete="off" aria-label={t("Try an address or search")} placeholder={t("Try an address: example.com/api")} value={query} onChange={(e) => { setQuery(e.target.value); setPicked(null); }} />
          {query && <button type="button" className="icon-btn" aria-label={t("Clear")} onClick={() => setQuery("")}><X size={15} /></button>}
          {path && <button className="btn" title={t("Send a sample along its path. Nothing is sent to the server.")}>{t("Show the way")} <CornerDownLeft size={14} /></button>}
        </label>
        {routing.installed && !routing.problem && !counting && <button type="button" className="btn" title={t("Nginx does not record which domain a request came to. This adds a small counter without visitor details.")}
          onClick={() => setView({ kind: "approve", title: t("Show live traffic"), steps: [commonStep()], done: t("Live traffic is on"), pick: picked })}><Activity size={15} /> {t("Show live traffic")}</button>}
        {!routing.problem && <button type="button" className="btn primary" disabled={!routing.installed && !!routing.rival} title={!routing.installed && routing.rival ? t("Web traffic already goes to {0} on this server. Nginx cannot use the same port, so TerDesk does not install it.", routing.rival) : ""} onClick={connect}><Plus size={15} /> {t("Connect a domain")}</button>}
        <button type="button" className="icon-btn" title={t("Refresh")} aria-label={t("Refresh")} onClick={() => void load()}><RefreshCw size={15} /></button>
      </form>
      {routing.problem && (
        <div className="note danger"><TriangleAlert size={18} />
          <div>
            <p><b>{t("Nginx's settings have an error, so they cannot be read. Running sites keep working until Nginx restarts.")}</b></p>
            <pre className="command selectable">{routing.problem}</pre>
            <div className="actions">{brokenAt && <FileButton path={brokenAt} />}<button className="btn" onClick={() => void load()}>{t("Try again")}</button></div>
          </div>
        </div>
      )}
      {routing.installed && !routing.problem && !routing.active && (
        <div className="banner" role="alert"><TriangleAlert size={17} /><span>{t("Nginx is stopped, so none of these sites open.")}</span>
          <button className="btn" disabled={busy} onClick={() => void attempt(async () => { must(await win.run(sh.service("start", "nginx.service"), { sudo: true })); await load(true); })}><Play size={15} /> {t("Start")}</button>
        </div>
      )}
      {problem && <p className="error status" role="alert">{problem}</p>}
      <div className={`routes-body ${path || way || stop ? "with-detail" : ""}`}>
        {said?.kind === "none" ? <p className="empty">{t("Nothing here is called {0}.", asked.trim())}</p>
          : <RouteMap flow={shown} paces={rate} picked={picked} trace={path} sent={sent} onPick={pick} />}
        {path ? <TracePanel trace={path} flow={flow} onSend={() => setSent((n) => n + 1)} onPick={pick} onClose={() => setQuery("")} />
          : way ? (
            <WayPanel key={way.id} way={way} flow={flow} routing={routing} world={world} pace={rate.ways.get(way.id)} measured={traffic !== null} expires={way.site?.cert ? (certs.get(way.site.cert) ?? null) : null} busy={busy}
              onPick={pick} onClose={() => setPicked(null)}
              onEdit={() => setView({ kind: "connect", now: way.site, port: null })}
              onRemove={() => setView({ kind: "approve", title: t("Disconnect {0}?", siteName(way.site!)), steps: planRemove(way.site!), done: t("{0} is disconnected", siteName(way.site!)), pick: null })}
              onRetarget={(rule: Rule, port) => void attempt(async () => {
                if (rule.target.kind !== "proxy" || !rule.target.edit) return;
                const { file, at } = rule.target.edit;
                const next = retarget(routing.files.get(file) ?? "", at, port);
                if (!next) throw new Error(t("TerDesk cannot change this line safely. Open the file and change it by hand."));
                const name = siteName(way.site!);
                setView({ kind: "approve", title: t("Change where {0} goes", `${name}${rule.path === "/" ? "" : rule.path}`), steps: planRetarget(file, next, port, name), done: t("{0} now goes to port {1}", name, port), pick: way.id });
              })} />
          ) : stop && <StopPanel key={stop.id} stop={stop} flow={flow} port={portFor(stop)} onConnect={(port) => setView({ kind: "connect", now: null, port })} onPick={pick} onClose={() => setPicked(null)} />}
      </div>
      <footer className="route-foot">
        <span>{plural(names, "{0} address", "{0} addresses")}{routing.swarm.role !== "none" && <>, {plural(routing.swarm.nodes.length || 1, "Docker Swarm with {0} server", "Docker Swarm with {0} servers")}</>}</span>
        {routing.swarm.role === "worker" && <span>{t("This server is a Swarm worker: the full list of services is only visible on a manager.")}</span>}
        {bad.length > 0 && <button className="link error" onClick={() => pick(bad[0]!.id)}>{plural(bad.length, "{0} place does not answer", "{0} places do not answer")}</button>}
        {flow.unreached.length > 0 && <span title={flow.unreached.join(", ")}>{t("No request from outside reaches: {0}", flow.unreached.join(", "))}</span>}
      </footer>
    </div>
  );
}

function Running({ run, onBack }: { run: Run; onBack(): void }) {
  const failed = !!run.error;
  return (
    <div className="wizard">
      <div className="wizard-body">
        <h3>{failed ? t("It could not be completed") : t("Applying…")}</h3>
        <Progress steps={run.steps} at={run.at} failed={failed} />
        {failed && (
          <>
            <pre className="command selectable" role="alert">{run.error}</pre>
            {run.steps[run.at]?.id === "certificate" && <p>{t("The site is open without HTTPS. Certificates usually fail because the domain does not point to this server yet, or port 80 is closed at the hosting provider. Fix that, then select the site and turn HTTPS on again.")}</p>}
            {run.steps[run.at]?.command.includes("nginx -t") && <p>{t("The previous settings were put back, so your running sites are not affected.")}</p>}
          </>
        )}
      </div>
      <footer>{failed && <button className="btn primary" onClick={onBack}>{t("Back to the map")}</button>}</footer>
    </div>
  );
}
