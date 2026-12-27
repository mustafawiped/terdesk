import { ChevronRight, CircleHelp, Globe, Lock, LockOpen, TriangleAlert, Unplug } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { brokenStops, type Flow, type Paces, type Trace, type Way } from "../../lib/flow";
import { t } from "../../i18n";
import { calm, travel } from "../../motion";
import { doorKey, entry, goalKey, laneKey, otherY, place, single, type Placed } from "./layout";
import { END_ICON, ENGINE_ICON, lanePath, pace, stopText, wayName } from "./names";

/** Bir seçimin haritada aydınlattığı her şey: kapılar, satırlar, raylar, duraklar. */
export function lit(flow: Flow, picked: string | null, trace: Trace | null): Set<string> | null {
  const on = new Set<string>();
  const enter = (way: Way) => {
    const gate = flow.gates.find((g) => g.id === way.gate)!;
    on.add(gate.id).add(way.id);
    const doors = gate.doors.filter((d) => !d.local);
    for (const d of doors) if (way.ports.includes(d.port)) on.add(doorKey(gate.id, d.port)).add(`door:${gate.id}`);
    // Dışarıya açık kapısı yoksa istek ona yalnızca başka bir karşılayandan gelir.
    if (!doors.some((d) => way.ports.includes(d.port))) for (const w of flow.gates.flatMap((g) => g.ways)) w.lanes.forEach((l, i) => l.goals.forEach((o, j) => { if (o.gate === gate.id) { on.add(goalKey(w, i, j)).add(laneKey(w, i)); enter(w); } }));
  };
  if (trace) {
    trace.hops.forEach((h, n) => {
      const i = h.way.lanes.indexOf(h.lane);
      on.add(h.gate.id).add(h.way.id).add(laneKey(h.way, i));
      if (n === 0) on.add(doorKey(h.gate.id, trace.port)).add(`door:${h.gate.id}`);
      h.lane.goals.forEach((o, j) => { if (o.gate ? o.gate === trace.hops[n + 1]?.gate.id : true) { on.add(goalKey(h.way, i, j)); if (o.stop) on.add(o.stop); } });
    });
    return on;
  }
  if (!picked) return null;
  for (const g of flow.gates)
    for (const w of g.ways) {
      const whole = w.id === picked || g.id === picked;
      w.lanes.forEach((l, i) => l.goals.forEach((o, j) => {
        if (!whole && o.stop !== picked) return;
        enter(w);
        on.add(laneKey(w, i)).add(goalKey(w, i, j)).add(o.stop ?? o.gate ?? "");
      }));
      if (whole) enter(w);
    }
  return on;
}

/** İsteğin üzerinden geçtiği raylar; karşılayanın içinden geçerken görünmez, seçilen satır parlar. */
function legs(p: Placed, way: Way, lane: number, goal: number | null): { d: string; row: string }[] {
  const g = p.gates.find((x) => x.gate.id === way.gate);
  const door = g?.doors.find((d) => d.ports.some((x) => way.ports.includes(x)));
  const out = g && door ? [{ d: entry(g.x, door.y), row: way.id }] : [];
  const wire = goal === null ? undefined : p.wires.find((w) => w.key === goalKey(way, lane, goal));
  return wire ? [...out, { d: wire.d, row: "" }] : out;
}

/** Haritadaki her nokta gerçek bir istektir: sayaçtaki hızla, sayacın söylediği yola girer. */
function useTraffic(layer: React.RefObject<HTMLDivElement | null>, flow: Flow, placed: Placed, paces: Paces) {
  const now = useRef({ flow, placed, paces });
  now.current = { flow, placed, paces };
  useEffect(() => {
    if (calm()) return;
    const timer = setInterval(() => {
      const el = layer.current;
      if (!el || document.hidden) return;
      const { flow: f, placed: p, paces: x } = now.current;
      const ways = f.gates.flatMap((g) => g.ways);
      // Sınıra gelinince hep listenin başındakiler görünmesin diye her seferinde başka bir adresten başlanır.
      const first = Math.floor(Math.random() * ways.length);
      for (let n = 0; n < ways.length && el.childElementCount <= 26; n++) {
        const w = ways[(first + n) % ways.length]!;
        const total = x.ways.get(w.id);
        if (!total?.count || Math.random() > (total.count / 60) * 0.25) continue;
        const known = w.lanes.flatMap((l, i) => l.goals.map((_, j) => ({ i, j, n: x.goals.get(goalKey(w, i, j)) ?? 0 }))).filter((k) => k.n);
        let at = Math.random() * Math.max(total.count, known.reduce((n, k) => n + k.n, 0));
        const hit = known.find((k) => (at -= k.n) < 0);
        void travel(el, legs(p, w, hit?.i ?? 0, hit?.j ?? null), { bad: Math.random() < total.errors / total.count });
      }
    }, 250);
    return () => clearInterval(timer);
  }, [layer]);
}

export function RouteMap({ flow, paces, picked, trace, sent, onPick }: {
  flow: Flow; paces: Paces; picked: string | null; trace: Trace | null;
  /** Artınca denenen adres haritada baştan sona yürütülür. */
  sent: number;
  onPick(id: string | null): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [hover, setHover] = useState<string | null>(null);
  const [fresh, setFresh] = useState(true);
  useLayoutEffect(() => {
    const el = box.current!;
    const o = new ResizeObserver(() => setWidth(el.clientWidth - 1));
    o.observe(el);
    // Kesirli ekran ölçeğinde yuvarlama bir piksel taşırır.
    setWidth(el.clientWidth - 1);
    return () => o.disconnect();
  }, []);
  // Açılış canlandırması bir kez oynar; sonraki değişiklikler yerinde kayar.
  useEffect(() => {
    const id = setTimeout(() => setFresh(false), 1400);
    return () => clearTimeout(id);
  }, []);

  const placed = useMemo(() => place(flow, width, closed), [flow, width, closed]);
  const on = useMemo(() => lit(flow, picked, trace), [flow, picked, trace]);
  const near = useMemo(() => (hover && !on ? lit(flow, hover, null) : null), [flow, hover, on]);
  const broken = useMemo(() => brokenStops(flow), [flow]);
  useTraffic(layer, flow, placed, paces);

  const latest = useRef({ placed, trace });
  latest.current = { placed, trace };
  useEffect(() => {
    const { placed: p, trace: x } = latest.current;
    if (!sent || !x || !layer.current) return;
    const path = x.hops.flatMap((h, n) => {
      const i = h.way.lanes.indexOf(h.lane);
      const j = h.lane.goals.findIndex((o) => (n < x.hops.length - 1 ? o.gate === x.hops[n + 1]!.gate.id : !o.down));
      const all = legs(p, h.way, i, Math.max(j, 0));
      return n === 0 ? all : all.slice(-1);
    });
    void travel(layer.current, path, { big: true, bad: x.ends.length > 0 && x.ends.every((e) => e.down) });
  }, [sent]);

  const look = (...keys: string[]) => (on ? (keys.some((k) => on.has(k)) ? "on" : "dim") : near && keys.some((k) => near.has(k)) ? "near" : "");
  const pick = (id: string) => onPick(picked === id && !trace ? null : id);
  const over = (id: string) => ({ onPointerEnter: () => setHover(id), onPointerLeave: () => setHover((h) => (h === id ? null : h)) });
  const order = (n: number) => ({ "--n": n }) as CSSProperties;

  return (
    <div className={`route-map ${fresh ? "fresh" : ""}`} ref={box} onPointerDown={(e) => (e.target as Element).closest("button, .route-gate") || onPick(null)}>
      {width > 0 && (
        <div className="route-stage" style={{ height: placed.height, width: placed.width }}>
          <svg width={placed.width} height={placed.height} aria-hidden="true">
            <path className="trunk" pathLength={1} d={`M41 30L41 ${Math.max(placed.trunk, 30)}`} />
            {[...placed.wires].sort((a, b) => Number(look(a.key) === "on") - Number(look(b.key) === "on")).map((w) => (
              <g key={w.key} className={`wire ${w.kind} ${w.down ? "down" : (paces.goals.get(w.key) ?? 0) > 0 ? "flow" : "idle"} ${look(w.key)}`}>
                <path pathLength={fresh ? 1 : undefined} style={{ d: `path("${w.d}")` } as CSSProperties} d={w.d} />
              </g>
            ))}
          </svg>
          <p className="route-column" style={{ left: 32 }}><Globe size={17} /> {t("Internet")}</p>
          <p className="route-column" style={{ left: placed.gateX }}>{t("Who receives the request")}</p>
          <p className="route-column" style={{ left: placed.stopX }}>{t("Who answers it")}</p>
          <div className="packets" ref={layer} aria-hidden="true" />
          {placed.gates.flatMap((g) => g.doors.map((d) => (
            <span key={d.key} className={`route-door ${look(d.key, ...d.ports.map((p) => doorKey(g.gate.id, p)))}`} title={t("Port {0}", d.ports.join(", "))} style={{ transform: `translate(66px, ${d.y - 11}px)` }}>{d.text}</span>
          )))}
          {placed.gates.map((g, n) => {
            const Icon = ENGINE_ICON[g.gate.engine];
            const sum = g.ways.reduce((a, w) => a + (paces.ways.get(w.way.id)?.count ?? 0), 0);
            const measured = g.ways.some((w) => paces.ways.has(w.way.id));
            return (
              <section key={g.gate.id} className={`route-gate ${g.gate.up ? "" : "off"} ${g.closed ? "closed" : ""} ${look(g.gate.id)}`}
                style={{ transform: `translate(${g.x}px, ${g.y}px)`, width: g.w, height: g.h, ...order(n) }}>
                <button className="route-head" aria-expanded={!g.closed}
                  onClick={() => setClosed((c) => { const next = new Set(c); if (!next.delete(g.gate.id)) next.add(g.gate.id); return next; })}>
                  <Icon size={19} />
                  <b>{g.gate.name}</b>
                  <span>{!g.gate.up ? t("Stopped") : g.gate.box ? t("in the container {0}", g.gate.box) : g.gate.engine === "docker" ? t("Ports open directly") : g.gate.engine === "swarm" ? t("Shares requests between copies") : ""}</span>
                  {measured && <small>{pace(sum)}</small>}
                  <ChevronRight size={16} />
                </button>
                {!g.closed && g.ways.map(({ way, y, h }) => {
                  const p = paces.ways.get(way.id);
                  const bad = way.lanes.some((l) => l.goals.length > 0 && l.goals.every((o) => o.down));
                  const inline = single(way) ? way.lanes[0]!.goals.find((o) => !o.stop && !o.gate) : undefined;
                  return (
                    <button key={way.id} data-row={way.id} aria-pressed={picked === way.id} className={`route-site ${look(way.id)}`} style={{ top: y - g.y - 1, height: h }} onClick={() => pick(way.id)} {...over(way.id)}>
                      <span className="route-title">
                        {bad ? <TriangleAlert size={15} className="error" /> : !way.names.length ? <CircleHelp size={15} /> : way.https ? <Lock size={15} className="good" aria-label="HTTPS" /> : <LockOpen size={15} aria-label={t("no HTTPS")} />}
                        <b title={way.names.join(", ")}>{wayName(way)}</b>
                        {way.names.length > 1 && <small>+{way.names.length - 1}</small>}
                        {!way.names.length && g.gate.engine === "haproxy" && <small>{way.ports.map((x) => `:${x}`).join(", ")}</small>}
                        {inline && <small className="route-inline">{inline.end.kind === "redirect" ? t("sent to {0}", inline.end.name) : t("answers {0}", inline.end.name)}</small>}
                        {p && <small className="route-pace">{pace(p.count)}{p.errors > 0 && <em>{t("{0} errors", p.errors)}</em>}</small>}
                      </span>
                      {!single(way) && way.lanes.map((l, i) => {
                        const flat = l.goals.find((o) => !o.stop && !o.gate);
                        return (
                          <span key={i} className={`route-lane ${look(laneKey(way, i))}`}>
                            <code title={lanePath(l)}>{lanePath(l)}</code>
                            {flat && <small className="route-inline">{flat.end.kind === "redirect" ? t("sent to {0}", flat.end.name) : t("answers {0}", flat.end.name)}</small>}
                          </span>
                        );
                      })}
                    </button>
                  );
                })}
              </section>
            );
          })}
          {placed.groups.map((g) => (
            <div key={g.name} className="route-group" style={{ transform: `translate(${placed.stopX - 8}px, ${g.y}px)`, width: placed.stopW + 16, height: g.h }}>
              <small>{g.swarm ? t("{0} stack", g.name) : t("{0} project", g.name)}</small>
            </div>
          ))}
          {placed.stops.map(({ stop, y, h }, n) => {
            const down = broken.get(stop.id)?.whole || stop.end.up === false;
            const Icon = down ? TriangleAlert : END_ICON[stop.end.kind];
            return (
              <button key={stop.id} aria-pressed={picked === stop.id} className={`route-node ${stop.end.kind} ${down ? "down" : ""} ${look(stop.id)}`} onClick={() => pick(stop.id)} {...over(stop.id)}
                style={{ transform: `translate(${placed.stopX}px, ${y}px)`, width: placed.stopW, height: h, ...order(n) }}>
                <i><Icon size={18} /></i>
                <span><b title={stop.end.name}>{stop.end.name}</b><small>{stopText(stop, down)}</small></span>
                {stop.copies.length > 0 && (
                  <span className="copies">
                    {stop.copies.map((c) => <u key={c.name} className={c.state} title={`${t("Copy {0}", c.name)}, ${c.node}`}>{/^\d+$/.test(c.name) ? c.name : ""}</u>)}
                  </span>
                )}
              </button>
            );
          })}
          {placed.others && (
            <>
              {placed.others.list.map((l, i) => <span key={l.port} className="route-door plain" style={{ transform: `translate(66px, ${otherY(placed.others!, i) - 11}px)` }}>{l.port}</span>)}
              <section className="route-gate others" style={{ transform: `translate(${placed.others.x}px, ${placed.others.y}px)`, width: placed.others.w, height: placed.others.h }}>
                <div className="route-head"><Unplug size={18} /><b>{t("Other open ports")}</b><span>{t("Do not pass through a router")}</span></div>
                {placed.others.list.map((l) => <p key={l.port}>{l.process || t("Unknown program")}</p>)}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}
