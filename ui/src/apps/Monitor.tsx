import { useMemo, useRef, useState, type PointerEvent } from "react";
import { must, useDesk, useMeters, usePoll, useWin, type Sample } from "../desk";
import { explain, isCancelled } from "../ipc";
import { bytes, duration, matches } from "../lib/format";
import { parseProcesses, type Process } from "../lib/parse";
import * as sh from "../lib/shell";
import { Menu, type MenuState } from "../ui";

const pct = (n: number) => `%${Math.round(n)}`;
const rate = (n: number) => `${bytes(n)}/sn`;
type Row = Process & { cpu: number };
type Key = "cpu" | "rss" | "age" | "pid" | "command" | "user";

export function Monitor() {
  const desk = useDesk();
  const win = useWin();
  const { stats, history } = useMeters();
  const before = useRef<{ total: number; ticks: Map<number, number> } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: "cpu", down: true });
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const shownCommand = useRef(false);

  usePoll(async () => {
    // Şeritte ilk seferde görünsün, sonraki yenilemeler günlüğü doldurmasın.
    const r = await win.run(sh.processes(), { background: shownCommand.current });
    shownCommand.current = true;
    const { list, total } = parseProcesses(r.stdout);
    const old = before.current;
    const span = old ? total - old.total : 0;
    setRows(list.map((p) => ({ ...p, cpu: span > 0 && old!.ticks.has(p.pid) ? Math.max(0, (100 * (p.ticks - old!.ticks.get(p.pid)!)) / span) : 0 })));
    before.current = { total, ticks: new Map(list.map((p) => [p.pid, p.ticks])) };
  }, 3000);

  const net = useMemo(() => {
    const speed = (k: "rx" | "tx") =>
      history.slice(1).map((s, i) => {
        const prev = history[i]!;
        return { at: s.at, value: Math.max(0, (s[k] - prev[k]) / ((s.at - prev.at) / 1000)) };
      });
    return { rx: speed("rx"), tx: speed("tx") };
  }, [history]);
  const of = (k: "cpu" | "mem") => history.slice(1).map((s: Sample) => ({ at: s.at, value: s[k] }));

  const shown = useMemo(
    () =>
      rows
        .filter((r) => !filter || matches(r.command, filter) || r.user === filter || String(r.pid) === filter)
        .sort((a, b) => {
          const x = a[sort.key], y = b[sort.key];
          const d = typeof x === "number" ? x - (y as number) : x.localeCompare(y as string);
          return (sort.down ? -d : d) || a.pid - b.pid;
        })
        .slice(0, 300),
    [rows, filter, sort],
  );

  const kill = async (p: Row, signal: "TERM" | "KILL") => {
    const sudo = p.user !== desk.info.user;
    const command = sh.kill(p.pid, signal);
    const ok = await desk.confirm({
      title: signal === "TERM" ? "Süreç kapatılsın mı?" : "Süreç zorla kapatılsın mı?",
      body: `${p.command}${signal === "KILL" ? "\nKaydedilmemiş verisi kaybolabilir." : ""}`,
      command, sudo, action: signal === "TERM" ? "Kapat" : "Zorla kapat", danger: true,
    });
    if (!ok) return;
    try {
      must(await win.run(command, { sudo }));
      desk.toast(`${p.pid} numaralı sürece kapanma isteği gönderildi`);
    } catch (e) {
      if (!isCancelled(e)) desk.toast(explain(e), "error");
    }
  };

  const th = (key: Key, text: string) => (
    <th className={key} aria-sort={sort.key === key ? (sort.down ? "descending" : "ascending") : "none"}>
      <button onClick={() => setSort((s) => ({ key, down: s.key === key ? !s.down : ["cpu", "rss", "age"].includes(key) }))}>
        {text}{sort.key === key && <span aria-hidden>{sort.down ? "▾" : "▴"}</span>}
      </button>
    </th>
  );

  if (!stats) return <p className="empty">Ölçümler alınıyor…</p>;
  return (
    <div className="monitor">
      <p className="facts">
        <span>{desk.info.os}</span><span>{stats.cores.length} çekirdek</span><span>{duration(stats.uptime)} önce açıldı</span>
        <span title="Son 1, 5 ve 15 dakikanın ortalama yükü">Yük {stats.load.map((l) => l.toLocaleString("tr")).join("  ")}</span>
      </p>
      <div className="charts">
        <Chart title="İşlemci" points={of("cpu")} max={100} format={pct} />
        <Chart title="Bellek" points={of("mem")} max={100} format={pct} detail={`${bytes(stats.memUsed)} / ${bytes(stats.memTotal)}`} />
        <Chart title="Gelen ağ" points={net.rx} format={rate} />
        <Chart title="Giden ağ" points={net.tx} format={rate} />
      </div>
      <div className="disks">
        {stats.disks.map((d) => {
          const full = (100 * d.used) / d.size;
          return (
            <div key={d.mount} className="disk">
              <span><b>{d.mount}</b> <small>{d.device}</small></span>
              <i className="bar"><i className={full >= 90 ? "high" : ""} style={{ width: `${full}%` }} /></i>
              <span>{bytes(d.size - d.used)} boş, toplam {bytes(d.size)} ({pct(full)} dolu)</span>
            </div>
          );
        })}
      </div>
      <div className="toolbar">
        <h3>Süreçler</h3>
        <input className="search" type="search" placeholder="Program, kullanıcı, no" aria-label="Süreçlerde ara" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="btn" disabled={!shown.some((p) => p.pid === picked)} onClick={() => void kill(shown.find((p) => p.pid === picked)!, "TERM")}>Süreci kapat</button>
      </div>
      <div className="table-wrap">
        <table className="grid procs">
          <thead><tr>{th("command", "Program")}{th("user", "Kullanıcı")}{th("cpu", "İşlemci")}{th("rss", "Bellek")}{th("age", "Süre")}{th("pid", "No")}</tr></thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.pid} aria-selected={p.pid === picked} onClick={() => setPicked(p.pid)}
                onContextMenu={(e) => {
                  setPicked(p.pid);
                  setMenu({ x: e.clientX, y: e.clientY, items: [
                    { label: "Kapat", run: () => void kill(p, "TERM") },
                    { label: "Zorla kapat", danger: true, run: () => void kill(p, "KILL") },
                  ] });
                }}>
                <td className="command" title={p.command}>{p.command}</td><td>{p.user}</td>
                <td className="num">%{p.cpu.toLocaleString("tr", { maximumFractionDigits: 1 })}</td>
                <td className="num">{bytes(p.rss)}</td><td className="num">{duration(p.age)}</td><td className="num">{p.pid}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

const W = 240;
const H = 64;
const SLOTS = 99;

/** Tek serilik zaman çizgisi: son beş dakika, sağ uç şu an. */
function Chart(p: { title: string; points: { at: number; value: number }[]; max?: number; format(n: number): string; detail?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = p.max ?? Math.max(1024, ...p.points.map((x) => x.value)) * 1.1;
  const x = (i: number) => W - (p.points.length - 1 - i) * (W / (SLOTS - 1));
  const y = (v: number) => H - (v / top) * (H - 2) - 1;
  const line = p.points.map((pt, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(pt.value).toFixed(1)}`).join("");
  const now = p.points.at(-1);
  const at = hover !== null ? p.points[hover] : undefined;
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(p.points.length - 1 - (W - ((e.clientX - box.left) / box.width) * W) / (W / (SLOTS - 1)));
    setHover(i >= 0 && i < p.points.length ? i : null);
  };
  return (
    <figure className="chart">
      <figcaption>
        <span>{p.title}</span>
        <b>{at ? p.format(at.value) : now ? p.format(now.value) : "-"}</b>
        <small>{at ? new Date(at.at).toLocaleTimeString("tr") : (p.detail ?? "")}</small>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerMove={move} onPointerLeave={() => setHover(null)}
        role="img" aria-label={`${p.title}, son beş dakika. Şu an ${now ? p.format(now.value) : "bilinmiyor"}`}>
        <path className="mid" d={`M0 ${H / 2}H${W}`} />
        {p.points.length > 1 && <><path className="area" d={`${line}L${W} ${H}L${x(0).toFixed(1)} ${H}Z`} /><path className="line" d={line} /></>}
        {at && <path className="cross" d={`M${x(hover!)} 0V${H}`} />}
      </svg>
    </figure>
  );
}
