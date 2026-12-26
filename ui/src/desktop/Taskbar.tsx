import { ChevronUp, Lock, LockOpen, LogOut, Plus } from "lucide-react";
import { useState, type Dispatch } from "react";
import type { SessionState } from "../App";
import { APPS, EMPTY_PROPS, pinnedApps } from "../apps/registry";
import { hexOf } from "../colors";
import { useDesk, useLive, useMeters, type AppId } from "../desk";
import { bytes } from "../lib/format";
import type { WmAction, WmState } from "../lib/wm";
import { Menu, type MenuState } from "../ui";

export function Taskbar(p: {
  state: WmState;
  front: number | undefined;
  dispatch: Dispatch<WmAction>;
  onClose(id: number): void;
  unlocked: boolean;
  onLock(): void;
  onUnlock(): void;
  sessions: SessionState[];
  onSwitch(id: number): void;
  onAdd(): void;
  onLeave(): void;
}) {
  const desk = useDesk();
  const { online, updates } = useLive();
  const { stats, history } = useMeters();
  const waiting = updates?.list.filter((u) => u.ready).length ?? 0;
  const news = waiting ? `${waiting} güncelleme hazır` : updates?.reboot ? "Sunucu yeniden başlatılmalı" : "";
  const [menu, setMenu] = useState<MenuState | null>(null);
  const pinned = pinnedApps(desk.info);
  const others = [...new Set(p.state.windows.map((w) => w.app as AppId))].filter((a) => !pinned.includes(a));
  const cpu = history.at(-1)?.cpu ?? 0;
  const mem = history.at(-1)?.mem ?? 0;
  const disk = stats?.disks[0];

  const launch = (app: AppId, el: HTMLElement) => {
    const wins = p.state.windows.filter((w) => w.app === app);
    if (wins.length === 0) return desk.open(app, EMPTY_PROPS[app]());
    if (wins.length === 1) {
      const w = wins[0]!;
      return p.dispatch({ type: w.id === p.front ? "minimize" : "focus", id: w.id });
    }
    const box = el.getBoundingClientRect();
    setMenu({
      x: box.left, y: box.top - 6, up: true,
      items: wins.map((w) => ({ label: w.title, icon: APPS[app].icon, run: () => p.dispatch({ type: "focus", id: w.id }) })),
    });
  };

  const appMenu = (app: AppId, el: HTMLElement) => {
    const wins = p.state.windows.filter((w) => w.app === app);
    const box = el.getBoundingClientRect();
    const items: MenuState["items"] = [];
    if (pinned.includes(app) && (!APPS[app].only || wins.length === 0))
      items.push({ label: "Yeni pencere", icon: Plus, run: () => desk.open(app, EMPTY_PROPS[app]()) });
    if (wins.length > 0)
      items.push({ label: wins.length > 1 ? "Tüm pencereleri kapat" : "Pencereyi kapat", run: () => wins.forEach((w) => p.onClose(w.id)) });
    if (items.length) setMenu({ x: box.left, y: box.top - 6, up: true, items });
  };

  const serverMenu = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    setMenu({
      x: box.left, y: box.top - 6, up: true,
      items: [
        ...p.sessions.map((s) => ({
          label: s.profile.name || s.info.hostname, dot: hexOf(s.profile.color), checked: s.id === desk.id,
          run: () => p.onSwitch(s.id),
        })),
        null,
        { label: "Başka sunucuya bağlan", icon: Plus, run: p.onAdd },
        { label: "Bağlantıyı kes", icon: LogOut, run: p.onLeave },
      ],
    });
  };

  return (
    <nav className="taskbar" aria-label="Görev çubuğu">
      <button className="server-btn" onClick={(e) => serverMenu(e.currentTarget)} title={`${desk.info.os}, çekirdek ${desk.info.kernel}`}>
        <i className={online ? "" : "off"} />
        <span>{desk.info.user}@{desk.info.hostname}</span>
        <ChevronUp size={14} />
      </button>
      <div className="task-apps">
        {[...pinned, ...others].map((app) => {
          const wins = p.state.windows.filter((w) => w.app === app);
          const Icon = APPS[app].icon;
          return (
            <button
              key={app} aria-label={APPS[app].name} title={APPS[app].name} aria-description={app === "updates" && news ? news : undefined}
              className={`task ${wins.length ? "running" : ""} ${wins.some((w) => w.id === p.front) ? "front" : ""}`}
              onClick={(e) => launch(app, e.currentTarget)} onContextMenu={(e) => appMenu(app, e.currentTarget)}
            >
              <Icon size={21} strokeWidth={1.75} />
              {app === "updates" && news && <span className="badge" aria-hidden="true">{waiting ? Math.min(waiting, 99) : "!"}</span>}
            </button>
          );
        })}
      </div>
      <button className="gauges" onClick={() => desk.open("monitor", null)} title="Sistem penceresini aç">
        <Gauge label="İşlemci" value={cpu} detail={`%${Math.round(cpu)}`} />
        <Gauge label="Bellek" value={mem} detail={stats ? bytes(stats.memUsed) : "-"} />
        {disk && <Gauge label="Disk" value={(100 * disk.used) / disk.size} detail={`${bytes(disk.size - disk.used)} boş`} />}
      </button>
      <button className={`lock ${p.unlocked ? "on" : ""}`} onClick={p.unlocked ? p.onLock : p.onUnlock}
        aria-label={p.unlocked ? "Yönetici yetkisi açık, kapat" : "Yönetici yetkisi kapalı, aç"}
        title={p.unlocked ? "Yönetici yetkisi açık. Kapatmak için tıkla." : "Yönetici yetkisi kapalı. Açmak için tıkla."}>
        {p.unlocked ? <LockOpen size={17} /> : <Lock size={17} />}
      </button>
      <span className="clock" title="Sunucunun saati">{stats?.clock.split(" ")[0] ?? "--:--"}</span>
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </nav>
  );
}

function Gauge({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <span className="gauge" title={`${label}: %${Math.round(value)}`}>
      <span>{label}</span> <b>{detail}</b>
      <i><i className={value >= 90 ? "high" : ""} style={{ width: `${Math.min(100, value)}%` }} /></i>
    </span>
  );
}
