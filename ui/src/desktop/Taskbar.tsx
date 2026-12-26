import { ChevronUp, Lock, LockOpen, LogOut, Plus } from "lucide-react";
import { useState, type Dispatch } from "react";
import type { SessionState } from "../App";
import { APPS, EMPTY_PROPS, pinnedApps } from "../apps/registry";
import { hexOf } from "../colors";
import { useDesk, useLive, useMeters, type AppId } from "../desk";
import { bytes, percent } from "../lib/format";
import type { WmAction, WmState } from "../lib/wm";
import { Menu, type MenuState } from "../ui";
import { plural, t } from "../i18n";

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
  const news = waiting ? plural(waiting, "{0} update ready", "{0} updates ready") : updates?.reboot ? t("The server needs a restart") : "";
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
      items.push({ label: t("New window"), icon: Plus, run: () => desk.open(app, EMPTY_PROPS[app]()) });
    if (wins.length > 0)
      items.push({ label: wins.length > 1 ? t("Close all windows") : t("Close window"), run: () => wins.forEach((w) => p.onClose(w.id)) });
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
        { label: t("Connect to another server"), icon: Plus, run: p.onAdd },
        { label: t("Disconnect"), icon: LogOut, run: p.onLeave },
      ],
    });
  };

  return (
    <nav className="taskbar" aria-label={t("Taskbar")}>
      <button className="server-btn" onClick={(e) => serverMenu(e.currentTarget)} title={t("{0}, kernel {1}", desk.info.os, desk.info.kernel)}>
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
      <button className="gauges" onClick={() => desk.open("monitor", null)} title={t("Open the System window")}>
        <Gauge label={t("CPU")} value={cpu} detail={percent(cpu)} />
        <Gauge label={t("Memory")} value={mem} detail={stats ? bytes(stats.memUsed) : "-"} />
        {disk && <Gauge label={t("Disk")} value={(100 * disk.used) / disk.size} detail={t("{0} free", bytes(disk.size - disk.used))} />}
      </button>
      <button className={`lock ${p.unlocked ? "on" : ""}`} onClick={p.unlocked ? p.onLock : p.onUnlock}
        aria-label={p.unlocked ? t("Administrator rights are on, turn off") : t("Administrator rights are off, turn on")}
        title={p.unlocked ? t("Administrator rights are on. Click to turn off.") : t("Administrator rights are off. Click to turn on.")}>
        {p.unlocked ? <LockOpen size={17} /> : <Lock size={17} />}
      </button>
      <span className="clock" title={t("Server time")}>{stats?.clock.split(" ")[0] ?? "--:--"}</span>
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </nav>
  );
}

function Gauge({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <span className="gauge" title={`${label}: ${percent(value)}`}>
      <span>{label}</span> <b>{detail}</b>
      <i><i className={value >= 90 ? "high" : ""} style={{ width: `${Math.min(100, value)}%` }} /></i>
    </span>
  );
}
