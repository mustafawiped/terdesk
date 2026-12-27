import { Play, RotateCw, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { must, useBusy, useDesk, useLive, usePoll, useWin } from "../desk";
import { explain, isCancelled } from "../ipc";
import { bytes, matches } from "../lib/format";
import { parseProperties, parseServices, type Service } from "../lib/parse";
import * as sh from "../lib/shell";
import { LogView } from "./LogView";
import { Loading } from "../ui";
import { t } from "../i18n";

const STATE: Record<string, string> = {
  active: t("Running"), inactive: t("Stopped"), failed: t("Failed"), activating: t("Starting"), deactivating: t("Stopping"), reloading: t("Reloading"),
};
const stateText = (s: Service) => (s.active === "active" && s.sub === "exited" ? t("Finished") : (STATE[s.active] ?? s.active));
const STARTUP: Record<string, string> = {
  enabled: t("Starts at boot"), disabled: t("Does not start at boot"), static: t("Started by another service"), masked: t("Masked"), "enabled-runtime": t("Enabled until reboot"),
};
/** Durursa kullanıcının kendi bağlantısını da kesebilecek servisler. */
const LIFELINE = /^(sshd?|systemd-networkd|NetworkManager|networking|systemd-resolved|tailscaled|wg-quick@.*)\.service$/;

type Tab = "running" | "failed" | "all";

export function Services() {
  const desk = useDesk();
  const win = useWin();
  const { online } = useLive();
  const [list, setList] = useState<Service[] | null>(null);
  const [problem, setProblem] = useState("");
  const [tab, setTab] = useState<Tab>("running");
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, during] = useBusy();

  const load = useCallback(async (background = false) => {
    try {
      const r = await win.run(sh.services(), { background });
      const found = parseServices(r.stdout);
      if (found.length === 0 && r.stderr) setProblem(explain({ kind: "other", message: r.stderr }));
      else setProblem("");
      setList(found);
    } catch (e) {
      setProblem(explain(e));
    }
  }, [win]);
  useEffect(() => {
    if (online) void load();
  }, [load, online]);
  usePoll(() => load(true), 10000);

  const failed = list?.filter((s) => s.active === "failed").length ?? 0;
  const shown = useMemo(
    () =>
      (list ?? []).filter(
        (s) =>
          (filter || tab === "all" || (tab === "failed" ? s.active === "failed" : s.active === "active" && s.sub !== "exited")) &&
          (!filter || matches(s.unit, filter) || matches(s.description, filter)),
      ),
    [list, tab, filter],
  );
  const current = list?.find((s) => s.unit === picked);

  const act = (s: Service, action: sh.ServiceAction) =>
    during(async () => {
      const command = sh.service(action, s.unit);
      const risky = LIFELINE.test(s.unit) && action !== "start" && action !== "enable";
      if (action === "stop" || action === "disable" || risky) {
        const ok = await desk.confirm({
          title: { stop: t("Stop {0}?", s.unit), restart: t("Restart {0}?", s.unit), disable: t("Stop starting {0} at boot?", s.unit), start: "", enable: "" }[action],
          body: risky ? t("Your connection may depend on this service. If it does not come back, you cannot reach the server remotely.") : (s.description || undefined),
          command, sudo: true, action: { stop: t("Stop"), restart: t("Restart"), disable: t("Disable at boot"), start: "", enable: "" }[action], danger: true,
        });
        if (!ok) return;
      }
      try {
        must(await win.run(command, { sudo: true, timeout: 120 }));
        desk.toast(`${s.unit}: ${{ start: t("started"), stop: t("stopped"), restart: t("restarted"), enable: t("will start at boot"), disable: t("will not start at boot") }[action]}`);
      } catch (e) {
        if (!isCancelled(e)) desk.toast(explain(e), "error");
      }
      await load(true);
    });

  if (problem) return <div className="empty"><p>{problem}</p><button className="btn" onClick={() => void load()}>{t("Try again")}</button></div>;
  if (!list) return <Loading text={t("Reading services…")} />;
  return (
    <div className="split">
      <div className="split-list">
        <div className="toolbar">
          <div className="tabs" role="tablist">
            {([["running", t("Active")], ["failed", failed ? t("With errors ({0})", failed) : t("With errors")], ["all", t("All")]] as const).map(([id, text]) => (
              <button key={id} role="tab" aria-selected={tab === id && !filter} onClick={() => { setTab(id); setFilter(""); }}>{text}</button>
            ))}
          </div>
          <input className="search" type="search" placeholder={t("Search")} aria-label={t("Search services")} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="rows">
          {shown.length === 0 && <p className="empty">{filter ? t("No matching services.") : tab === "failed" ? t("No failed services.") : t("No running services.")}</p>}
          {shown.map((s) => (
            <button key={s.unit} className={`item ${picked === s.unit ? "on" : ""}`} onClick={() => setPicked(s.unit)}>
              <i className={`state ${s.active}`} />
              <span><b>{s.unit.replace(/\.service$/, "")}</b><small>{s.description || STARTUP[s.startup] || s.startup}</small></span>
              <small>{stateText(s)}</small>
            </button>
          ))}
        </div>
      </div>
      {current ? (
        <div className="split-detail">
          <header key={`h ${current.unit}`}>
            <h3>{current.unit}</h3>
            <p>{current.description}</p>
            <p className="tags"><span><i className={`state ${current.active}`} /> {stateText(current)}</span><span>{STARTUP[current.startup] ?? current.startup}</span><Facts unit={current.unit} active={current.active} /></p>
            <div className="actions">
              {current.active === "active" || current.active === "activating" ? (
                <>
                  <button className="btn" disabled={busy} onClick={() => void act(current, "restart")}><RotateCw size={15} /> {t("Restart")}</button>
                  <button className="btn" disabled={busy} onClick={() => void act(current, "stop")}><Square size={14} /> {t("Stop")}</button>
                </>
              ) : (
                <button className="btn primary" disabled={busy || current.startup === "masked"} onClick={() => void act(current, "start")}><Play size={15} /> {t("Start")}</button>
              )}
              {(current.startup === "enabled" || current.startup === "disabled") && (
                <label className="check"><input type="checkbox" disabled={busy} checked={current.startup === "enabled"} onChange={(e) => void act(current, e.target.checked ? "enable" : "disable")} /> {t("Start at boot")}</label>
              )}
            </div>
          </header>
          <LogView key={current.unit} command={sh.journal(current.unit)} />
        </div>
      ) : (
        <p className="empty split-detail">{t("Select a service to see its logs and manage it.")}</p>
      )}
    </div>
  );
}

function Facts({ unit, active }: { unit: string; active: string }) {
  const desk = useDesk();
  const [info, setInfo] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    desk.run(sh.serviceInfo(unit), { background: true }, t("Services")).then((r) => live && setInfo(parseProperties(r.stdout)), () => {});
    return () => void (live = false);
  }, [desk, unit, active]);
  const memory = Number(info.MemoryCurrent);
  const file = info.FragmentPath;
  return (
    <>
      {memory > 0 && Number.isSafeInteger(memory) && <span>{t("{0} memory", bytes(memory))}</span>}
      {file && <button className="link" title={file} onClick={() => desk.open("editor", { path: file })}>{t("Open service file")}</button>}
    </>
  );
}
