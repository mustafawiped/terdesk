import { BellRing, ChevronRight, Eye, Play, RotateCcw, ScrollText, ShieldCheck, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { must, useBusy, useDesk, useLive, usePoll, useWin } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { applied, byRun, fixable, health, leftOpen, needsYou, parseGuard, parseReport, rank, type Closed, type Guard as State, type Report } from "../../lib/guard";
import { when } from "../../lib/format";
import type { Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { Loading } from "../../ui";
import { lang, plural, t } from "../../i18n";
import { runSteps, type Run } from "../projects/engine";
import { Progress, Steps } from "../projects/Form";
import { IssueRow } from "./Issues";
import { Options, Setup } from "./Options";
import { botStep, SCRIPT, scriptStep, scriptSums } from "./steps";
import { Wall } from "./Wall";

type View = { kind: "home" } | { kind: "setup" } | { kind: "approve"; title: string; text: string; steps: Step[] } | { kind: "run"; run: Run };
type Tab = "now" | "done" | "options";

export default function Guard() {
  const desk = useDesk();
  const win = useWin();
  const { online, touched } = useLive();
  const { root } = desk.info;
  const [state, setState] = useState<State | null>(null);
  const [looked, setLooked] = useState<Report | null>(null);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState("");
  const [view, setView] = useState<View>({ kind: "home" });
  const [tab, setTab] = useState<Tab>("now");
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, during] = useBusy();

  const load = useCallback(async (background = false) => {
    try {
      const [r, sums] = await Promise.all([win.run(sh.guardStatus(), { background }), scriptSums()]);
      setState(parseGuard(r.stdout, ...sums));
      setProblem("");
    } catch (e) {
      if (!isCancelled(e)) setProblem(explain(e));
    }
  }, [win]);
  useEffect(() => {
    if (online) void load();
  }, [load, online, touched]);
  usePoll(() => load(true), state?.running ? 2500 : 20000, state !== null && view.kind === "home");

  const report = useMemo(() => {
    const newest = state?.report && (!looked || state.report.at >= looked.at) ? state.report : looked;
    return newest && applied(newest, state?.installed ? state.config : null);
  }, [state, looked]);

  const attempt = (work: () => Promise<unknown>) =>
    during(async () => {
      try {
        await work();
      } catch (e) {
        if (!isCancelled(e)) desk.toast(explain(e), "error");
      }
      await load(true);
    });
  const look = async () => {
    setLooking(true);
    await attempt(async () => {
      const r = must(await win.run(sh.guardLook(lang), { sudo: !root, stdin: SCRIPT, timeout: 900 }));
      const got = parseReport(r.stdout);
      if (!got) throw new Error(t("The answer from the server could not be read."));
      setLooked(got);
    });
    setLooking(false);
  };
  const start = (again: boolean) =>
    attempt(async () => {
      must(await win.run(sh.guardStart(again), { sudo: true }));
      setTab("now");
    });
  const execute = async (steps: Step[]) => {
    win.setGuard(() => desk.confirm({ title: t("The change is still being applied"), body: t("The step that is running finishes on the server either way, but the remaining steps do not start."), action: t("Close anyway"), danger: true }));
    let ok = false;
    try {
      ok = await runSteps({ desk, win }, steps, (run) => setView({ kind: "run", run }));
    } finally {
      win.setGuard(null);
      await load(true);
    }
    if (ok) setView({ kind: "home" });
    return ok;
  };

  if (view.kind === "run") {
    const { steps, at, error } = view.run;
    return (
      <div className="wizard">
        <div className="wizard-body"><Progress steps={steps} at={at} failed={!!error} />{error && <p className="error selectable" role="alert">{error}</p>}</div>
        {error && <footer><button className="btn" onClick={() => setView({ kind: "home" })}>{t("Back")}</button></footer>}
      </div>
    );
  }
  if (view.kind === "setup") {
    return <Setup report={report} onClose={() => setView({ kind: "home" })} onRun={async (steps) => { if (await execute(steps)) await start(false); }} />;
  }
  if (view.kind === "approve") {
    return (
      <div className="wizard">
        <div className="wizard-body"><h3>{view.title}</h3><p>{view.text}</p><Steps steps={view.steps} /></div>
        <footer><button className="btn quiet" onClick={() => setView({ kind: "home" })}>{t("Cancel")}</button><button className="btn primary" onClick={() => void execute(view.steps)}>{t("Approve and apply")}</button></footer>
      </div>
    );
  }
  if (problem && !state) return <div className="empty"><p>{problem}</p><button className="btn" onClick={() => void load()}>{t("Try again")}</button></div>;
  if (!state) return <Loading text={t("Reading the security check…")} />;

  const { installed, running, config } = state;
  const auto = installed && config?.on === true;
  const now = looking ? t("Comparing what is installed with known holes. The first time takes a minute or two.") : running ? state.now || t("Starting…") : "";

  if (!installed && !report) {
    return (
      <div className="guard-intro">
        <div className={`guard-gap ${looking ? "looked-at" : ""}`} aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} />)}</div>
        <h3>{t("Known holes, closed while you sleep")}</h3>
        <p>{t("Every night the server compares Ubuntu, your containers and your projects with public lists of security holes. If a fix is out, it installs it, checks that everything still works, and undoes it if not.")}</p>
        {looking ? <p className="muted" role="status">{now}</p> : (
          <div className="actions">
            <button className="btn primary" disabled={busy} onClick={() => void look()}><Eye size={16} /> {t("Just look first")}</button>
            <button className="btn" disabled={busy} onClick={() => setView({ kind: "setup" })}><ShieldCheck size={16} /> {t("Set it up")}</button>
          </div>
        )}
        <small>{t("Looking changes nothing on the server. Only package names and versions are sent out, to osv.dev, npm and postgresql.org.")}</small>
      </div>
    );
  }

  const targets = report?.targets ?? [];
  const all = targets.flatMap((x) => x.issues.map((issue) => ({ x, issue }))).sort((a, b) => rank(a.issue.worst) - rank(b.issue.worst));
  const yours = all.filter((a) => needsYou(a.issue));
  const soon = all.filter((a) => fixable(a.issue));
  const left = all.filter((a) => a.issue.state === "skipped");
  const open = left.filter((a) => leftOpen(a.issue)).reduce((n, a) => n + a.issue.count, 0);
  const holes = soon.reduce((n, a) => n + a.issue.count, 0);
  const strange = targets.filter((x) => health(x) === "unknown").length;
  const one = targets.find((x) => x.id === picked);
  const failed = all.some((a) => a.issue.state === "failed");
  const headline = now ? (looking ? t("Looking…") : t("The security check is running"))
    : !report ? t("The first check has not finished yet")
    : soon.length ? (auto ? plural(holes, "{0} hole will be closed on the next run", "{0} holes will be closed on the next run") : plural(holes, "{0} hole can be closed", "{0} holes can be closed"))
    : yours.length ? plural(yours.length, "{0} thing needs you", "{0} things need you")
    : open ? plural(open, "{0} hole left open", "{0} holes left open") : t("No serious known holes");

  return (
    <div className="guard">
      <header>
        <div>
          <h3>{headline}</h3>
          <p className="muted" role="status">
            {now || [
              report && t("Last look: {0}.", when(report.at / 1000)),
              state.timer && state.next && t("Next run: {0} by this computer's clock.", when(state.next / 1000)),
              strange > 0 && plural(strange, "{0} place was not recognised, so nothing can be said about it.", "{0} places were not recognised, so nothing can be said about them."),
            ].filter(Boolean).join(" ")}
          </p>
        </div>
        <div className="actions">
          {installed ? (
            <>
              {failed && <button className="btn" disabled={busy || running} onClick={() => void start(true)}><RotateCcw size={15} /> {t("Retry failed ones")}</button>}
              <button className="btn primary" disabled={busy || running} onClick={() => void start(false)}><Play size={15} /> {t("Run now")}</button>
            </>
          ) : (
            <>
              <button className="btn" disabled={busy} onClick={() => void look()}><Eye size={15} /> {t("Look again")}</button>
              <button className="btn primary" disabled={busy} onClick={() => setView({ kind: "setup" })}><ShieldCheck size={15} /> {t("Close them automatically")}</button>
            </>
          )}
        </div>
      </header>

      {state.report?.error && <Note text={t("The last run did not finish: {0}", state.report.error)}><button className="btn" onClick={() => desk.open("terminal", { command: root ? sh.guardLog() : `sudo ${sh.guardLog()}`, title: t("Security check log") })}><ScrollText size={15} /> {t("Show its log")}</button></Note>}
      {report?.problem && <Note text={report.problem} />}
      {report?.extra.map((x) => <Note key={x} text={x} />)}
      {report?.reboot && <Note text={t("The server needs a restart before some fixes take effect.")}><button className="btn" onClick={() => desk.open("updates", null)}>{t("Open Updates")}</button></Note>}
      {installed && (!state.current || state.bot?.current === false) && (
        <Note text={t("This TerDesk has a newer security check than the one on the server.")}>
          <button className="btn primary" disabled={busy || running} onClick={() => setView({ kind: "approve", title: t("Update the security check"), text: t("Its settings and history stay."), steps: [...(state.current ? [] : [scriptStep()]), ...(state.bot?.current === false ? [botStep()] : [])] })}>{t("Update")}</button>
        </Note>
      )}
      {installed && !state.telegram?.ok && tab !== "options" && (
        <Note icon={BellRing} text={t("Results are only shown here. Connect Telegram to get them on your phone.")}><button className="btn" onClick={() => setTab("options")}>{t("Connect Telegram")}</button></Note>
      )}

      {installed && (
        <div className="guard-tabs segments" role="radiogroup" aria-label={t("Security")}>
          {([["now", t("Now")], ["done", t("History")], ["options", t("Settings")]] as const).map(([id, text]) => (
            <label key={id}><input type="radio" name={`guard-${win.id}`} checked={tab === id} onChange={() => setTab(id)} /><span>{text}</span></label>
          ))}
        </div>
      )}

      <div className="guard-body" key={tab}>
        {tab === "options" && config ? (
          <Options state={state} config={config} targets={targets} busy={busy || running} attempt={attempt} onChange={() => load(true)} />
        ) : tab === "done" ? (
          <History list={state.history} />
        ) : !report ? (
          <p className="empty">{now || t("Press Run now to start the first check.")}</p>
        ) : (
          <>
            <Wall targets={targets} picked={picked} now={now} auto={auto} onPick={setPicked} />
            {one ? (
              <section className="hole-group">
                <h4>{one.name}</h4>
                {one.note && <p className="muted">{one.note}</p>}
                {one.issues.length === 0 && !one.note && <p className="muted">{t("Nothing known against what was recognised here: {0}.", one.checked.map((c) => `${c.name} ${c.version}`).join(", ") || plural(one.packages, "{0} package", "{0} packages"))}</p>}
                <ul>{one.issues.map((i, n) => <IssueRow key={n} issue={i} />)}</ul>
              </section>
            ) : (
              <>
                {yours.length > 0 && <section className="hole-group"><h4>{t("Left for you")}</h4><ul>{yours.map(({ x, issue }, n) => <IssueRow key={n} issue={issue} on={x.name} />)}</ul></section>}
                {soon.length > 0 && <section className="hole-group"><h4>{auto ? t("Closed on the next run") : t("Has a fix")}</h4><ul>{soon.map(({ x, issue }, n) => <IssueRow key={n} issue={issue} on={x.name} />)}</ul></section>}
                {left.length > 0 && <section className="hole-group"><h4>{t("Left alone by your settings")}</h4><ul>{left.map(({ x, issue }, n) => <IssueRow key={n} issue={issue} on={x.name} />)}</ul></section>}
                {!yours.length && !soon.length && !left.length && <p className="muted hole-calm">{t("Click a brick to see what was checked there.")}</p>}
              </>
            )}
            <p className="guard-limits">{t("This only finds published holes in known software. It cannot see mistakes in your own code, weak passwords or holes nobody has published yet.")}</p>
          </>
        )}
      </div>
    </div>
  );
}

function Note({ text, icon: Icon = TriangleAlert, children }: { text: string; icon?: typeof TriangleAlert; children?: React.ReactNode }) {
  return <div className="banner" role="status"><Icon size={18} /><span>{text}</span>{children}</div>;
}

function History({ list }: { list: Closed[] }) {
  if (!list.length) return <p className="empty">{t("Nothing has been closed yet. What the nightly run does is listed here.")}</p>;
  return byRun(list).map((r) => (
    <section key={r.at} className="hole-group">
      <h4>{when(r.at / 1000)}</h4>
      <ul>
        {r.rows.map((c, n) => (
          <li key={n} className={`hole ${c.ok ? "closed" : "failed"}`}>
            <div className="hole-head">
              <i className={`worst ${c.ok ? "done" : "critical"}`}>{c.ok ? t("closed") : t("undone")}</i><b>{c.name}: {c.package}</b>
              <span className="hole-way">{c.from} <ChevronRight size={13} aria-label={t("to")} /> {c.ok ? <em>{c.to}</em> : c.to}</span>
            </div>
            <p>{c.ok ? `${c.ids.slice(0, 4).join(", ")}${c.count > 4 ? ` ${t("and {0} more", c.count - 4)}` : ""}` : c.text}</p>
          </li>
        ))}
      </ul>
    </section>
  ));
}
