import { ChevronDown, Copy, Maximize2, Minimize2, Minus, SquareTerminal, X } from "lucide-react";
import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type Dispatch, type PointerEvent as RPointerEvent } from "react";
import { AppIcon } from "../AppIcon";
import { APPS } from "../apps/registry";
import { useDesk, WinActiveContext, WinContext, type AppId, type WinApi } from "../desk";
import { frame, MIN_H, MIN_W, type Area, type Rect, type Snap, type Win, type WmAction } from "../lib/wm";
import { hop, reshape } from "../motion";
import { ErrorBoundary, Loading } from "../ui";
import { t } from "../i18n";

export type Guard = () => Promise<boolean>;

const EDGES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;

export const WindowFrame = memo(function WindowFrame(props: {
  win: Win;
  area: Area;
  active: boolean;
  dispatch: Dispatch<WmAction>;
  guards: Map<number, Guard>;
  onClose(id: number): void;
  dropDir: string | null;
}) {
  const { win, area, active, dispatch, guards, onClose } = props;
  const desk = useDesk();
  const def = APPS[win.app as AppId];
  const [last, setLast] = useState<{ text: string; sudo: boolean } | null>(null);
  const [admin, setAdmin] = useState(false);
  const [hint, setHint] = useState<Snap>(null);
  const [moving, setMoving] = useState(false);
  const root = useRef<HTMLElement>(null);
  const r = frame(win, area);

  // Pencere görev çubuğundaki simgesinden çıkar, küçültülünce oraya iner.
  const [away, setAway] = useState(win.minimized);
  const seen = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (seen.current === win.minimized) return;
    seen.current = win.minimized;
    let live = true;
    if (win.minimized) void hop(root.current!, win.app, false).then(() => live && setAway(true));
    else {
      root.current!.hidden = false;
      setAway(false);
      void hop(root.current!, win.app, true);
    }
    return () => void (live = false);
  }, [win.minimized, win.app]);
  const shape = useRef({ snap: win.snap, r });
  useLayoutEffect(() => {
    if (shape.current.snap !== win.snap && !moving) reshape(root.current!, shape.current.r, r);
    shape.current = { snap: win.snap, r };
  });

  const api = useMemo<WinApi>(
    () => ({
      id: win.id,
      run: (command, o) => {
        if (!o?.background) setLast({ text: command, sudo: o?.sudo === true });
        return desk.run(command, o, def.name);
      },
      setTitle: (title) => dispatch({ type: "title", id: win.id, title }),
      setAdmin,
      setGuard: (g) => void (g ? guards.set(win.id, g) : guards.delete(win.id)),
      close: () => onClose(win.id),
    }),
    [win.id, desk, def, dispatch, guards, onClose],
  );

  // Öne gelen pencere klavyeyi de alır, içinde zaten odak varsa ona dokunulmaz.
  useEffect(() => {
    if (active && !root.current!.contains(document.activeElement)) root.current!.focus({ preventScroll: true });
  }, [active]);

  const track = (e: RPointerEvent, onMove: (dx: number, dy: number, ev: PointerEvent) => void, onEnd?: () => void) => {
    const el = e.currentTarget as HTMLElement;
    const { clientX, clientY } = e;
    el.setPointerCapture(e.pointerId);
    setMoving(true);
    const move = (ev: PointerEvent) => onMove(ev.clientX - clientX, ev.clientY - clientY, ev);
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", end);
      setMoving(false);
      onEnd?.();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", end);
  };

  const drag = (e: RPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const start: Rect = win.snap ? { ...r } : r;
    const grab = (e.clientX - r.x) / r.w;
    let snap: Snap = null;
    let from = start;
    track(
      e,
      (dx, dy, ev) => {
        if (Math.abs(dx) + Math.abs(dy) < 4 && from === start) return;
        if (win.snap && from === start) {
          // Yaslı pencere tutulup çekilince eski boyutuna imlecin altında döner.
          from = { x: e.clientX - win.w * grab, y: 0, w: win.w, h: win.h };
        } else if (from === start) from = { ...start };
        dispatch({ type: "place", id: win.id, rect: { ...from, x: from.x + dx, y: Math.max(0, from.y + dy) } });
        snap = ev.clientY <= 2 ? "full" : ev.clientX <= 2 ? "left" : ev.clientX >= area.w - 3 ? "right" : null;
        setHint(snap);
      },
      () => {
        setHint(null);
        if (snap) dispatch({ type: "snap", id: win.id, snap });
      },
    );
  };

  const resize = (edge: (typeof EDGES)[number]) => (e: RPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dispatch({ type: "focus", id: win.id });
    track(e, (dx, dy) => {
      const next = { ...r };
      if (edge.includes("e")) next.w = Math.max(MIN_W, r.w + dx);
      if (edge.includes("s")) next.h = Math.max(MIN_H, r.h + dy);
      if (edge.includes("w")) {
        next.w = Math.max(MIN_W, r.w - dx);
        next.x = r.x + r.w - next.w;
      }
      if (edge.includes("n")) {
        next.h = Math.max(MIN_H, r.h - dy);
        next.y = Math.max(0, r.y + r.h - next.h);
      }
      dispatch({ type: "place", id: win.id, rect: next });
    });
  };

  const toggleFull = () => dispatch({ type: "snap", id: win.id, snap: win.snap ? null : "full" });

  return (
    <>
      {hint && <div className={`snap-hint ${hint}`} />}
      <section
        ref={root} data-win={win.id} tabIndex={-1} aria-label={win.title} hidden={win.minimized && away} inert={win.minimized}
        className={`win ${active ? "active" : ""} ${win.snap ? `snap-${win.snap}` : ""} ${moving ? "moving" : ""}`}
        style={{ left: r.x, top: r.y, width: r.w, height: r.h, zIndex: win.z }}
        onPointerDownCapture={() => dispatch({ type: "focus", id: win.id })}
      >
        <header
          onPointerDown={drag}
          // Başlığa basmak yazı imlecini terminalden ya da düzenleyiciden çalmasın.
          onMouseDown={(e) => e.preventDefault()}
          onDoubleClick={(e) => !(e.target as HTMLElement).closest("button") && toggleFull()}>
          <AppIcon app={win.app as AppId} size={21} />
          <h2>{win.title}</h2>
          {admin && <span className="admin-tag" title={t("This window's commands run with sudo")}>{t("administrator")}</span>}
          <span className="win-btns">
            <button aria-label={t("Minimize")} title={t("Minimize")} onClick={() => dispatch({ type: "minimize", id: win.id })}><Minus size={15} /></button>
            <button aria-label={win.snap ? t("Restore") : t("Maximize")} title={win.snap ? t("Restore") : t("Maximize")} onClick={toggleFull}>
              {win.snap ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button className="x" aria-label={t("Close")} title={t("Close")} onClick={() => onClose(win.id)}><X size={16} /></button>
          </span>
        </header>
        <WinContext.Provider value={api}>
          <WinActiveContext.Provider value={active}>
            <div className="win-body">
              <ErrorBoundary>
                <Suspense fallback={<Loading text={t("Opening…")} />}>
                  <Body view={def.view as ComponentType<object>} appProps={(win.props ?? {}) as object} />
                </Suspense>
              </ErrorBoundary>
            </div>
          </WinActiveContext.Provider>
        </WinContext.Provider>
        {last && <CommandStrip {...last} />}
        {!win.snap && EDGES.map((d) => <i key={d} className={`edge ${d}`} onPointerDown={resize(d)} />)}
      </section>
    </>
  );
});

// Pencere sürüklenirken içeriği yeniden çizilmesin.
const Body = memo(({ view: View, appProps }: { view: ComponentType<object>; appProps: object }) => <View {...appProps} />);

/** Pencerede görünen şeyi üreten komut. TerDesk'in özü: arayüzün arkasındaki terminal hep görünür. */
function CommandStrip({ text, sudo }: { text: string; sudo: boolean }) {
  const desk = useDesk();
  const [open, setOpen] = useState(false);
  const full = (sudo ? "sudo " : "") + text;
  // Birden çok adımlı betikler sudo ile ancak bir kabuk içinde bütün olarak çalışır.
  const runnable = sudo ? `sudo sh -c '${text.replaceAll("'", `'\\''`)}'` : text;
  return (
    <footer className={`strip ${open ? "open" : ""}`}>
      <button className="strip-line" aria-expanded={open} title={t("The command behind this view")} onClick={() => setOpen(!open)}>
        <b>{sudo ? "#" : "$"}</b>
        <code>{full}</code>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="strip-more">
          <pre className="selectable">{full}</pre>
          <button className="btn" onClick={() => void navigator.clipboard.writeText(runnable).then(() => desk.toast(t("Command copied")))}>
            <Copy size={14} /> {t("Copy")}
          </button>
          <button className="btn" onClick={() => desk.open("terminal", { typed: runnable })}>
            <SquareTerminal size={14} /> {t("Type into terminal")}
          </button>
        </div>
      )}
    </footer>
  );
}
