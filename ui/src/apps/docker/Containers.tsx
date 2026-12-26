import { Play, RotateCw, Square, SquareTerminal, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { must, useDesk, usePoll, useWin } from "../../desk";
import { matches } from "../../lib/format";
import { parseContainerStats, type Container, type Load } from "../../lib/parse";
import * as sh from "../../lib/shell";
import { LogView } from "../LogView";
import { dot, STATE, useDocker } from "./shared";

const DONE = { start: "başlatıldı", stop: "durduruldu", restart: "yeniden başlatıldı", rm: "silindi" };

export function Containers() {
  const desk = useDesk();
  const win = useWin();
  const d = useDocker();
  const [filter, setFilter] = useState("");
  const [loads, setLoads] = useState<Map<string, Load>>(new Map());
  const running = d.containers.some((c) => c.state === "running");
  usePoll(async () => setLoads(parseContainerStats(must(await win.run(sh.containerStats(), { sudo: d.admin, background: true })).stdout)), d.pace, running);

  const shown = useMemo(() => d.containers.filter((c) => !filter || [c.name, c.image, c.project].some((t) => matches(t, filter))), [d.containers, filter]);
  const current = d.containers.find((c) => c.id === d.picked);
  const load = current?.state === "running" ? loads.get(current.id) : undefined;

  const act = (c: Container, action: sh.ContainerAction) =>
    void d.act(sh.container(action, c.name), `${c.name}: ${DONE[action]}`,
      action === "rm" ? { title: `${c.name} silinsin mi?`, body: "Kapsayıcı ve birimlere yazılmamış verisi kalıcı olarak silinir. Geri alınamaz.", action: "Kalıcı olarak sil", danger: true }
        : action === "stop" ? { title: `${c.name} durdurulsun mu?`, body: c.image, action: "Durdur", danger: true } : undefined);

  if (d.containers.length === 0)
    return <div className="empty"><p>Bu sunucuda hiç kapsayıcı yok. Bir imajdan başlatabilirsin.</p><button className="btn" onClick={() => d.go("images")}>İmajlara git</button></div>;
  return (
    <div className="split">
      <div className="split-list">
        <div className="toolbar">
          <input className="search" type="search" placeholder="Ad, imaj ya da proje" aria-label="Kapsayıcılarda ara" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="rows">
          {shown.length === 0 && <p className="empty">Eşleşen kapsayıcı yok.</p>}
          {shown.map((c, i) => {
            const l = c.state === "running" ? loads.get(c.id) : undefined;
            return (
              <div key={c.id}>
                {c.project && c.project !== shown[i - 1]?.project && <h4 className="group">{c.project}</h4>}
                <button className={`item ${d.picked === c.id ? "on" : ""}`} onClick={() => d.go("containers", c.id)}>
                  <i className={`state ${dot(c.state)}`} />
                  <span><b>{c.name}</b><small>{c.image}</small></span>
                  <small className="right">{STATE[c.state] ?? c.state}{l && <><br />{l.cpu}, {l.mem}</>}</small>
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {current ? (
        <div className="split-detail">
          <header>
            <h3>{current.name}</h3>
            <p><button className="link" onClick={() => d.go("images", current.imageId)}>{current.image}</button></p>
            <p className="tags">
              <span><i className={`state ${dot(current.state)}`} /> {current.status}</span>
              {load && <span>İşlemci {load.cpu}</span>}
              {load && <span>Bellek {load.mem}</span>}
              {current.ports && <span>{current.ports}</span>}
            </p>
            <div className="actions">
              {current.state === "running" ? (
                <>
                  <button className="btn" onClick={() => desk.open("terminal", { command: sh.containerShell(current.name, d.admin && !desk.info.root), title: current.name })}><SquareTerminal size={15} /> İçine gir</button>
                  <button className="btn" disabled={d.busy} onClick={() => act(current, "restart")}><RotateCw size={15} /> Yeniden başlat</button>
                  <button className="btn" disabled={d.busy} onClick={() => act(current, "stop")}><Square size={14} /> Durdur</button>
                </>
              ) : (
                <>
                  <button className="btn primary" disabled={d.busy} onClick={() => act(current, "start")}><Play size={15} /> Başlat</button>
                  <button className="btn" disabled={d.busy} onClick={() => act(current, "rm")}><Trash2 size={15} /> Sil</button>
                </>
              )}
            </div>
          </header>
          <LogView key={current.id} command={sh.containerLogs(current.name)} sudo={d.admin} version={d.version} />
        </div>
      ) : (
        <p className="empty split-detail">Kayıtlarını görmek ve yönetmek için bir kapsayıcı seç.</p>
      )}
    </div>
  );
}
