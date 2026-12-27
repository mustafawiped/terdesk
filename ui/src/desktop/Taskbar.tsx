import { ChevronUp, Ellipsis, Lock, LockOpen, LogOut, Palette, Pin, PinOff, Plus } from "lucide-react";
import { useLayoutEffect, useState, type Dispatch } from "react";
import type { SessionState } from "../App";
import { APPS, EMPTY_PROPS, PINNABLE, pinnedApps } from "../apps/registry";
import { useReorder } from "../apps/settings/reorder";
import { hexOf } from "../colors";
import { AppIcon } from "../AppIcon";
import { useDesk, useLive, useMeters, type AppId } from "../desk";
import { bytes, percent } from "../lib/format";
import type { WmAction, WmState } from "../lib/wm";
import { arrange, place, prefs, setPrefs, usePrefs } from "../prefs";
import { Menu, type MenuState } from "../ui";
import { plural, t } from "../i18n";

/** Bir simgenin ve arasındaki boşluğun eni. */
const CELL = 45;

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
  const look = usePrefs();
  const { on: pinned, off } = arrange(pinnedApps(desk.info), look);
  const running = [...new Set(p.state.windows.map((w) => w.app as AppId))];
  const others = running.filter((a) => !pinned.includes(a));
  const strip = useReorder(pinned, (id, target, after) => setPrefs({ order: place(PINNABLE, prefs().order, id, target, after) }));
  const [room, setRoom] = useState(Infinity);
  useLayoutEffect(() => {
    const box = strip.ref.current!.parentElement!;
    const measure = () => box.clientWidth > 0 && setRoom(box.clientWidth);
    measure();
    const o = new ResizeObserver(measure);
    o.observe(box);
    return () => o.disconnect();
  }, [strip.ref]);
  // Sığmayan simgeler sondan başlayarak "diğer uygulamalar" menüsüne geçer; açık olanlar çubukta kalır.
  const all = [...pinned, ...others];
  const spare = off.filter((a) => !running.includes(a));
  const most = Math.floor(room / CELL);
  let extra = all.length > most || spare.length ? all.length + 1 - most : 0;
  const shown = all.toReversed().filter((a) => running.includes(a) || extra-- <= 0).reverse();
  const rest = [...all.filter((a) => !shown.includes(a)), ...spare];
  const labels = look.labels && room - (shown.length + 1) * CELL >= running.length * 40;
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
    if (pinned.includes(app)) items.push({ label: t("Take off the taskbar"), icon: PinOff, run: () => setPrefs({ off: [...look.off, app] }) });
    else if (PINNABLE.includes(app)) items.push({ label: t("Keep on the taskbar"), icon: Pin, run: () => setPrefs({ off: look.off.filter((a) => a !== app) }) });
    if (items.length) setMenu({ x: box.left, y: box.top - 6, up: true, items });
  };

  const restMenu = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    setMenu({ x: box.left, y: box.top - 6, up: true, items: rest.map((app) => ({ label: APPS[app].name, icon: APPS[app].icon, run: () => launch(app, el) })) });
  };

  const serverMenu = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    setMenu({
      x: box.left, y: box.top - 6, up: true,
      items: [
        ...p.sessions.map((s) => ({
          label: s.profile.name || s.info.hostname, dot: hexOf(s.color), checked: s.id === desk.id,
          run: () => p.onSwitch(s.id),
        })),
        null,
        { label: t("Connect to another server"), icon: Plus, run: p.onAdd },
        { label: t("Disconnect"), icon: LogOut, run: p.onLeave },
      ],
    });
  };

  return (
    <nav className="taskbar" aria-label={t("Taskbar")}
      onContextMenu={(e) =>
        !(e.target as HTMLElement).closest("button, .menu") &&
        setMenu({ x: e.clientX, y: e.clientY, up: true, items: [{ label: t("Appearance"), icon: Palette, run: () => desk.open("settings", null) }] })
      }
    >
      <button className="server-btn" onClick={(e) => serverMenu(e.currentTarget)} title={t("{0}, kernel {1}", desk.info.os, desk.info.kernel)}>
        <i className={online ? "" : "off"} />
        <span>{desk.info.user}@{desk.info.hostname}</span>
        <ChevronUp size={14} />
      </button>
      <div className="task-room">
      <div className={`task-apps ${labels ? "labels" : ""}`} {...strip}>
        {shown.map((app) => {
          const wins = p.state.windows.filter((w) => w.app === app);
          return (
            <button
              key={app} data-app={app} aria-label={APPS[app].name} title={APPS[app].name} aria-description={app === "updates" && news ? news : undefined}
              className={`task ${wins.length ? "running" : ""} ${wins.some((w) => w.id === p.front) ? "front" : ""}`}
              onClick={(e) => launch(app, e.currentTarget)} onContextMenu={(e) => appMenu(app, e.currentTarget)}
            >
              <AppIcon app={app} size={30} />
              {labels && wins.length > 0 && <span className="task-name">{APPS[app].name}</span>}
              {app === "updates" && news && <span key={waiting} className="badge" aria-hidden="true">{waiting ? Math.min(waiting, 99) : "!"}</span>}
            </button>
          );
        })}
      </div>
      {rest.length > 0 && (
        <button className="task-more" aria-label={t("Other apps")} title={t("Other apps")} aria-haspopup="menu" onClick={(e) => restMenu(e.currentTarget)}><Ellipsis size={18} /></button>
      )}
      </div>
      {look.gauges && <button className="gauges" onClick={() => desk.open("monitor", null)} title={t("Open the System window")}>
        <Gauge label={t("CPU")} value={cpu} detail={percent(cpu)} />
        <Gauge label={t("Memory")} value={mem} detail={stats ? bytes(stats.memUsed) : "-"} />
        {disk && <Gauge label={t("Disk")} value={(100 * disk.used) / disk.size} detail={t("{0} free", bytes(disk.size - disk.used))} />}
      </button>}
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
      <i><i className={value >= 90 ? "high" : ""} style={{ translate: `${Math.min(100, value) - 100}%` }} /></i>
    </span>
  );
}
