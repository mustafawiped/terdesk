import { Play, RotateCw, Square, SquareTerminal, Trash2, Waypoints } from "lucide-react";
import { useMemo, useState } from "react";
import { must, useDesk, usePoll, useWin } from "../../desk";
import { matches } from "../../lib/format";
import { parseContainerStats, type Container, type Load } from "../../lib/parse";
import * as sh from "../../lib/shell";
import { LogView } from "../LogView";
import { dot, STATE, useDocker } from "./shared";
import { t } from "../../i18n";

const DONE = { start: t("started"), stop: t("stopped"), restart: t("restarted"), rm: t("deleted") };

const group = (c?: Container) => c?.project || c?.service || "";

export function Containers() {
  const desk = useDesk();
  const win = useWin();
  const d = useDocker();
  const [filter, setFilter] = useState("");
  const [loads, setLoads] = useState<Map<string, Load>>(new Map());
  const running = d.containers.some((c) => c.state === "running");
  usePoll(async () => setLoads(parseContainerStats(must(await win.run(sh.containerStats(), { sudo: d.admin, background: true })).stdout)), d.pace, running);

  const shown = useMemo(() => d.containers.filter((c) => !filter || [c.name, c.image, c.project, c.service].some((t) => matches(t, filter))), [d.containers, filter]);
  const current = d.containers.find((c) => c.id === d.picked);
  const load = current?.state === "running" ? loads.get(current.id) : undefined;

  /** Bilgisayara açılmış ilk kapı: "0.0.0.0:8080->80/tcp". */
  const port = Number(/:(\d+)->/.exec(current?.ports ?? "")?.[1]) || null;

  const act = (c: Container, action: sh.ContainerAction) =>
    void d.act(sh.container(action, c.name), `${c.name}: ${DONE[action]}`,
      action === "rm" ? { title: t("Delete {0}?", c.name), body: t("The container and any data not stored in volumes are deleted permanently. This cannot be undone."), action: t("Delete permanently"), danger: true }
        : action === "stop" ? { title: t("Stop {0}?", c.name), body: c.image, action: t("Stop"), danger: true } : undefined);

  if (d.containers.length === 0)
    return <div className="empty"><p>{t("This server has no containers. You can start one from an image.")}</p><button className="btn" onClick={() => d.go("images")}>{t("Go to images")}</button></div>;
  return (
    <div className="split">
      <div className="split-list">
        <div className="toolbar">
          <input className="search" type="search" placeholder={t("Name, image or project")} aria-label={t("Search containers")} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="rows">
          {shown.length === 0 && <p className="empty">{t("No matching containers.")}</p>}
          {shown.map((c, i) => {
            const l = c.state === "running" ? loads.get(c.id) : undefined;
            return (
              <div key={c.id}>
                {group(c) && group(c) !== group(shown[i - 1]) && <h4 className="group">{group(c)}{c.service && !c.project && <small> {t("Docker Swarm service")}</small>}</h4>}
                <button className={`item ${d.picked === c.id ? "on" : ""}`} onClick={() => d.go("containers", c.id)}>
                  <i className={`state ${dot(c.state)}`} />
                  <span title={c.name}><b>{c.copy ? t("Copy {0}", c.copy) : c.name}</b><small>{c.image}</small></span>
                  <small className="right">{STATE[c.state] ?? c.state}{l && <><br />{l.cpu}, {l.mem}</>}{l && <i className="load"><i style={{ translate: `${Math.min(100, Math.max(4, l.busy)) - 100}%` }} /></i>}</small>
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {current ? (
        <div className="split-detail">
          <header key={`h ${current.id}`}>
            <h3>{current.copy ? t("{0}, copy {1}", current.service, current.copy) : current.name}</h3>
            <p><button className="link" onClick={() => d.go("images", current.imageId)}>{current.image}</button></p>
            <p className="tags">
              <span><i className={`state ${dot(current.state)}`} /> {current.status}</span>
              {load && <span>{t("CPU {0}", load.cpu)}</span>}
              {load && <span>{t("Memory {0}", load.mem)}</span>}
              {current.ports && <span>{current.ports}</span>}
            </p>
            <div className="actions">
              {current.state === "running" ? (
                <>
                  <button className="btn" onClick={() => desk.open("terminal", { command: sh.containerShell(current.name, d.admin && !desk.info.root), title: current.name })}><SquareTerminal size={15} /> {t("Open shell")}</button>
                  <button className="btn" disabled={d.busy} onClick={() => act(current, "restart")}><RotateCw size={15} /> {t("Restart")}</button>
                  <button className="btn" disabled={d.busy} onClick={() => act(current, "stop")}><Square size={14} /> {t("Stop")}</button>
                  {port && <button className="btn" onClick={() => desk.open("routes", { target: { port } })}><Waypoints size={15} /> {t("Connect a domain")}</button>}
                </>
              ) : (
                <>
                  <button className="btn primary" disabled={d.busy} onClick={() => act(current, "start")}><Play size={15} /> {t("Start")}</button>
                  <button className="btn" disabled={d.busy} onClick={() => act(current, "rm")}><Trash2 size={15} /> {t("Delete")}</button>
                </>
              )}
            </div>
          </header>
          <LogView key={current.id} command={sh.containerLogs(current.name)} sudo={d.admin} version={d.version} />
        </div>
      ) : (
        <p className="empty split-detail">{t("Select a container to see its logs and manage it.")}</p>
      )}
    </div>
  );
}
