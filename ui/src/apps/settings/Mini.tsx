import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { AppIcon } from "../../AppIcon";
import { useDesk, useMeters, type AppId } from "../../desk";
import { still } from "../../motion";
import { prefs, setPrefs, usePrefs, place } from "../../prefs";
import { EntryIcon } from "../../ui";
import { t } from "../../i18n";
import { APPS, PINNABLE } from "../registry";
import { useReorder } from "./reorder";

/** Küçük pencere, seçilen hareket düzeyinde simgesinden açılır. */
function show(win: HTMLElement, from: HTMLElement | null) {
  const { motion } = prefs();
  win.getAnimations().forEach((a) => a.cancel());
  if (still() || motion === "off") return;
  if (motion === "less" || !from) return void win.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: "ease-out" });
  const a = from.getBoundingClientRect(), b = win.getBoundingClientRect();
  const far = `translate(${a.x + a.width / 2 - b.x - b.width / 2}px, ${a.y + a.height / 2 - b.y - b.height / 2}px) scale(.12)`;
  win.animate([{ transform: far, opacity: 0 }, { opacity: 1, offset: .45 }, { transform: "none", opacity: 1 }], { duration: 280, easing: "cubic-bezier(.2, .8, .2, 1)" });
}

export const moveBy = (on: AppId[], app: AppId, by: -1 | 1) => {
  const next = on[on.indexOf(app) + by];
  if (next) setPrefs({ order: place(PINNABLE, prefs().order, app, next, by > 0) });
};

/** Masaüstünün küçüğü. Görev çubuğu gerçeğinin aynısıdır: simgeler burada dizilir. */
export function Mini({ on, picked, onPick, body }: { on: AppId[]; picked: AppId | null; onPick(app: AppId): void; body: RefObject<HTMLElement | null> }) {
  const desk = useDesk();
  const { history, stats } = useMeters();
  const look = usePrefs();
  const strip = useReorder(on, (id, target, after) => setPrefs({ order: place(PINNABLE, prefs().order, id, target, after) }));
  const win = useRef<HTMLDivElement>(null);
  const last = history.at(-1);
  const disk = stats?.disks[0];
  const { hostname, os, kernel } = desk.info;

  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) return void (first.current = false);
    if (win.current) show(win.current, body.current?.querySelector<HTMLElement>(`.mini-task[data-app="${picked}"]`) ?? null);
  }, [picked, look.motion, body]);

  const keys = (e: KeyboardEvent) => {
    if (!picked || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const by = e.key === "ArrowLeft" ? -1 : 1;
    if (e.ctrlKey && e.key.startsWith("Arrow")) return moveBy(on, picked, by);
    const next = e.key === "Home" ? on[0] : e.key === "End" ? on.at(-1) : on[on.indexOf(picked) + by];
    if (!next) return;
    onPick(next);
    strip.ref.current?.querySelector<HTMLElement>(`[data-app="${next}"]`)?.focus();
  };

  return (
    <div className="mini">
      <div className="mini-wall">
        <b className="mini-name" style={{ fontSize: `min(110px, ${Math.round(150 / hostname.length)}cqw)` }} aria-hidden="true">{hostname}</b>
        <EntryIcon entry={{ kind: "dir", link: null, mode: "", name: "" }} size={34} />
        <EntryIcon entry={{ kind: "file", link: null, mode: "", name: "" }} size={34} />
        {picked && (
          <div ref={win} className="mini-win" aria-hidden="true">
            <header><AppIcon app={picked} size={18} /><span>{APPS[picked].name}</span></header>
            <p>{os}<small>{kernel}</small></p>
            <footer><b>$</b> <code>uname -r</code></footer>
          </div>
        )}
      </div>
      <div className="mini-bar">
        <i className="mini-server" />
        <div className={`mini-apps ${look.labels ? "labels" : ""}`} role="listbox" aria-orientation="horizontal" aria-label={t("Icons on the taskbar")} {...strip} onKeyDown={keys}>
          {on.map((app) => (
            <button key={app} data-app={app} className="mini-task" role="option" aria-selected={app === picked} aria-label={APPS[app].name} title={APPS[app].name}
              tabIndex={app === picked ? 0 : -1} onPointerDown={() => onPick(app)} onClick={() => onPick(app)}>
              <AppIcon app={app} size={30} />
              {look.labels && app === picked && <span className="task-name">{APPS[app].name}</span>}
            </button>
          ))}
        </div>
        {look.gauges && (
          <div className="mini-gauges" aria-hidden="true">
            {[last?.cpu ?? 0, last?.mem ?? 0, disk ? (100 * disk.used) / disk.size : 0].map((v, i) => <i key={i}><i style={{ width: `${v}%` }} /></i>)}
          </div>
        )}
        <span className="mini-clock" aria-hidden="true">{stats?.clock.split(" ")[0] ?? "--:--"}</span>
      </div>
    </div>
  );
}
