import { Container, ExternalLink, FileText, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useDesk } from "../../desk";
import { api, explain } from "../../ipc";
import type { Flow, Goal, Pace, Stop, Trace, Way } from "../../lib/flow";
import { isOurs, type Routing, type Rule, type World } from "../../lib/nginx";
import { plural, t } from "../../i18n";
import { portOf, TargetPicker } from "./Connect";
import { END_ICON, endText, lanePath, pace, stopText, wayName } from "./names";

function Panel({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  return (
    <aside className="route-detail">
      <header><h3>{title}</h3><button className="icon-btn" title={t("Close")} aria-label={t("Close details")} onClick={onClose}><X size={16} /></button></header>
      {children}
    </aside>
  );
}

function Ends({ goals, flow, onPick }: { goals: Goal[]; flow: Flow; onPick(id: string): void }) {
  return goals.map((o, i) => {
    const stop = flow.stops.find((s) => s.id === o.stop);
    const gate = flow.gates.find((g) => g.id === o.gate);
    const Icon = END_ICON[o.end.kind];
    const text = gate ? t("Passes it on to {0}", gate.name) : stop ? stopText({ ...stop, ports: o.end.port ? [o.end.port] : [] }, o.down) : endText(o.end);
    const inside = <><Icon size={16} /><span><b>{gate ? gate.name : o.end.name}</b><small className={o.down ? "error" : ""}>{text}</small></span></>;
    return stop ? <button key={i} className="route-end" onClick={() => onPick(stop.id)}>{inside}</button> : <div key={i} className="route-end">{inside}</div>;
  });
}

export function WayPanel(p: {
  way: Way; flow: Flow; routing: Routing; world: World; pace: Pace | undefined; measured: boolean; expires: number | null; busy: boolean;
  onEdit(): void; onRemove(): void; onRetarget(rule: Rule, port: number): void; onPick(id: string): void; onClose(): void;
}) {
  const desk = useDesk();
  const { way } = p;
  const { site } = way;
  const gate = p.flow.gates.find((g) => g.id === way.gate)!;
  const [editing, setEditing] = useState<string | null>(null);
  const [port, setPort] = useState("");
  const ours = site !== null && isOurs(site, p.routing);
  const days = p.expires === null ? null : Math.floor((p.expires - Date.now()) / 86_400_000);
  const open = way.ports.filter((x) => gate.doors.some((d) => d.port === x && !d.local));
  const usual = way.https ? 443 : 80;
  const at = open.includes(usual) ? "" : open.length ? `:${open[0]}` : null;
  const url = at !== null && way.names[0] && !/[*~^$\\]/.test(way.names[0]) ? `${way.https ? "https" : "http"}://${way.names[0]}${at}` : null;
  const file = site?.file ?? gate.file;
  return (
    <Panel title={wayName(way)} onClose={p.onClose}>
      {way.names.length > 1 && <p className="muted selectable">{way.names.slice(1).join(", ")}</p>}
      {way.names.length === 0 && <p className="muted">{gate.engine === "docker" || gate.engine === "swarm" ? t("Anyone who knows port {0} reaches it directly, without a domain or HTTPS.", way.ports.join(", ")) : t("Requests that match none of the other names end up here.")}</p>}
      {(url || ours) && (
        <div className="actions">
          {url && <button className="btn" onClick={() => void api.openSite(url).catch((e) => desk.toast(explain(e), "error"))}><ExternalLink size={15} /> {t("Open site")}</button>}
          {ours && <button className="btn" disabled={p.busy} onClick={p.onEdit}><Pencil size={15} /> {t("Change")}</button>}
          {ours && <button className="icon-btn" title={t("Disconnect")} aria-label={t("Disconnect {0}", wayName(way))} disabled={p.busy} onClick={p.onRemove}><Trash2 size={16} /></button>}
        </div>
      )}
      <ul className="route-rules">
        {way.lanes.map((l, i) => {
          const rule = site?.rules[i];
          return (
            <li key={i}>
              {(way.lanes.length > 1 || l.path !== "/" || l.extra) && <code>{lanePath(l)}</code>}
              <Ends goals={l.goals} flow={p.flow} onPick={p.onPick} />
              {!ours && rule?.target.kind === "proxy" && rule.target.edit && (editing === l.path ? (
                <form onSubmit={(e) => { e.preventDefault(); const n = portOf(port); if (n) p.onRetarget(rule, n); }}>
                  <TargetPicker world={p.world} port={port} onChange={setPort} />
                  <div className="actions">
                    <button className="btn primary" disabled={!portOf(port) || p.busy}>{t("Continue")}</button>
                    <button type="button" className="btn quiet" onClick={() => setEditing(null)}>{t("Cancel")}</button>
                  </div>
                </form>
              ) : <button className="link" onClick={() => { setEditing(l.path); setPort(""); }}>{t("Send it somewhere else")}</button>)}
            </li>
          );
        })}
      </ul>
      <dl>
        <dt>{t("Ports")}</dt><dd>{open.length ? open.join(", ") : t("Not open to the outside")}</dd>
        {(way.names.length > 0 || way.https) && <><dt>HTTPS</dt>
          <dd className={days !== null && days < 10 ? "error" : ""}>{!way.https ? t("Off") : days === null ? t("On") : days < 0 ? t("The certificate has expired") : plural(days, "On, certificate valid for {0} day", "On, certificate valid for {0} days")}{way.https && site && !way.forced && way.names.length > 0 && <><br /><small>{t("Visitors are not sent to HTTPS on their own")}</small></>}</dd></>}
        <dt>{t("Traffic")}</dt>
        <dd>{p.pace ? pace(p.pace.count) : site && p.measured ? t("Not measured: this site keeps its own log") : t("Not measured")}{p.pace && p.pace.errors > 0 && <><br /><small className="error">{plural(p.pace.errors, "{0} of them failed on the server", "{0} of them failed on the server")}</small></>}</dd>
        {file && <><dt>{t("Settings")}</dt>
          <dd><button className="link path" onClick={() => desk.open("editor", { path: file, sudo: true })}>{file}</button>{!ours && <><br /><small>{site ? t("Written by hand: TerDesk only changes the target, the rest stays as it is.") : t("TerDesk only shows {0}; it is changed in its own file.", gate.name)}</small></>}</dd></>}
      </dl>
    </Panel>
  );
}

export function StopPanel({ stop, flow, port, onConnect, onPick, onClose }: { stop: Stop; flow: Flow; /** Alan adı bağlanabilecek kapı. */ port: number | null; onConnect(port: number): void; onPick(id: string): void; onClose(): void }) {
  const desk = useDesk();
  const uses = flow.gates.flatMap((g) => g.ways.flatMap((w) => w.lanes.flatMap((l) => l.goals.filter((o) => o.stop === stop.id).map((o) => ({ g, w, l, o })))));
  const down = uses.length > 0 && uses.every((u) => u.o.down);
  const many = new Set(stop.copies.map((c) => c.node)).size > 1;
  return (
    <Panel title={stop.end.name} onClose={onClose}>
      <p className={down || stop.end.up === false ? "error" : "muted"}>{stopText(stop, down)}</p>
      <div className="actions">
        {port && <button className="btn" onClick={() => onConnect(port)}><Plus size={15} /> {t("Connect a domain")}</button>}
        {stop.end.kind === "container" && <button className="btn" onClick={() => desk.open("docker", { pick: stop.end.name })}><Container size={15} /> {t("Open in {0}", "Docker")}</button>}
        {stop.end.kind === "project" && <button className="btn" onClick={() => desk.open("projects", {})}>{t("Open in {0}", t("Projects"))}</button>}
        {stop.end.kind === "files" && <button className="btn" onClick={() => desk.open("files", { path: stop.end.name })}>{t("Open the folder")}</button>}
      </div>
      <h4>{t("Requests that reach it")}</h4>
      <ul className="route-uses">
        {uses.map((u, i) => (
          <li key={i}><button className="route-end" onClick={() => onPick(u.w.id)}>
            <span><b>{wayName(u.w)}{u.l.path !== "/" && <code> {lanePath(u.l)}</code>}</b><small className={u.o.down ? "error" : ""}>{u.o.down ? t("{0} gets no answer from it", u.g.name) : t("through {0}, port {1}", u.g.name, u.w.ports.join(", ") || "?")}</small></span>
          </button></li>
        ))}
      </ul>
      {stop.copies.length > 0 && (
        <>
          <h4>{t("Copies")}</h4>
          <ul className="route-copies">
            {stop.copies.map((c) => (
              <li key={c.name}><i className={`state ${c.state === "running" ? "active" : c.state === "starting" ? "activating" : "failed"}`} />
                <span>{/^\d+$/.test(c.name) ? t("Copy {0}", c.name) : c.name}{(many || c.state !== "running") && <small>{[many && c.node, c.state === "starting" && t("Starting"), c.state === "failed" && t("Failed"), c.state !== "running" && c.error].filter(Boolean).join(", ")}</small>}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** Denenen adresin yolu, sırasıyla. */
export function TracePanel({ trace, flow, onSend, onPick, onClose }: { trace: Trace; flow: Flow; onSend(): void; onPick(id: string): void; onClose(): void }) {
  const live = trace.ends.filter((e) => !e.down);
  return (
    <Panel title={`${trace.host || t("Port {0}", trace.port)}${trace.path === "/" ? "" : trace.path}`} onClose={onClose}>
      {trace.hops.length === 0 ? <p className="error">{t("Nothing answers on port {0} from outside, so this request never gets in.", trace.port)}</p> : (
        <>
          <ol className="route-steps">
            <li>{t("Enters through port {0}", trace.port)}</li>
            {trace.hops.map((h) => (
              <li key={h.gate.id}><b>{h.gate.name}</b> {h.way.names.length ? t("recognises {0}", wayName(h.way)) : t("has no rule for this name and uses its default")}{h.lane.path !== "/" && <> <code>{lanePath(h.lane)}</code></>}</li>
            ))}
            <li className={trace.ends.length && !live.length ? "error" : ""}>
              {!trace.ends.length ? t("The settings do not say where it goes next.") : !live.length ? t("Nobody answers there: the visitor sees an error") : live.length < trace.ends.length ? t("Shared between {0} places, {1} of them answer", trace.ends.length, live.length) : trace.ends.length > 1 ? t("Shared between {0} places", live.length) : t("Arrives")}
              <Ends goals={trace.ends} flow={flow} onPick={onPick} />
            </li>
          </ol>
          {trace.hops[0]!.way.forced && trace.port === 80 && <p className="muted">{t("Visitors without HTTPS are sent to HTTPS first.")}</p>}
          <div className="actions"><button className="btn" onClick={onSend}>{t("Play again")}</button></div>
        </>
      )}
    </Panel>
  );
}

export const FileButton = ({ path }: { path: string }) => {
  const desk = useDesk();
  return <button className="btn" onClick={() => desk.open("editor", { path, sudo: true })}><FileText size={15} /> {t("Open the file")}</button>;
};
