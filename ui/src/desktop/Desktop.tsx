import { save } from "@tauri-apps/plugin-dialog";
import { FilePlus2, FolderPlus, Palette, RefreshCw, SquareTerminal, Unplug } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import type { SessionState } from "../App";
import { APPS } from "../apps/registry";
import {
  DeskContext, LiveContext, MetersContext, WallContext, must, useDesk, useLive, usePoll,
  type AppId, type AppProps, type AskOptions, type Clipboard, type ConfirmOptions, type Desk, type Live, type Meters, type RunOptions, type Sample,
} from "../desk";
import { api, asAppError, explain, isCancelled, onFileDrag, onTransferProgress, type ExecResult, type LocalFile } from "../ipc";
import { byName } from "../lib/format";
import { parseList, parseStats, parseUpdates, usage, type Entry, type UpdateInfo } from "../lib/parse";
import * as sh from "../lib/shell";
import { vanish } from "../motion";
import { active, emptyWm, TITLE_H, wm, type Area } from "../lib/wm";
import { logEnd, logStart } from "../log";
import { usePrefs } from "../prefs";
import { EntryIcon, Menu, type MenuState } from "../ui";
import { Dialogs, type DialogRequest } from "./Dialogs";
import { Taskbar } from "./Taskbar";
import { Notices, type Notice, type TransferItem } from "./Notices";
import { WindowFrame, type Guard } from "./WindowFrame";
import { t } from "../i18n";

const HISTORY = 100;
let nextNotice = 1;

export function Desktop(props: {
  session: SessionState;
  visible: boolean;
  sessions: SessionState[];
  onSwitch(id: number): void;
  onAdd(): void;
  onLeave(id: number): void;
  onReconnect(id: number): Promise<void>;
  onLost(id: number): void;
  onColor(profile: string, color: string): void;
}) {
  const { session, visible, onLost, onColor } = props;
  const { id, info, profile } = session;
  const [state, dispatch] = useReducer(wm, emptyWm);
  const [area, setArea] = useState<Area>({ w: 1200, h: 760 });
  const [dialogs, setDialogs] = useState<DialogRequest[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [unlocked, setUnlocked] = useState(false);
  const [touched, setTouched] = useState(0);
  const [updates, setUpdates] = useState<UpdateInfo | null>(null);
  const [dropDir, setDropDir] = useState<string | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const guards = useRef(new Map<number, Guard>());
  const clipboard = useRef<Clipboard | null>(null);
  const ready = useRef(false);
  const unlocking = useRef<Promise<void> | null>(null);

  // Güncel değerlere, `desk` nesnesini değiştirmeden erişmek için.
  const now = useRef({ state, area });
  now.current = { state, area };

  useLayoutEffect(() => {
    const el = surface.current!;
    const measure = () => el.clientWidth > 0 && setArea({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);

  // Yazı büyüyünce masaüstüne daha az şey sığar: taşan pencereler küçülüp içeri girer, yoksa alt kısımlarına ulaşılamazdı.
  const { text } = usePrefs();
  const scaled = useRef({ text, until: 0 });
  useEffect(() => {
    if (scaled.current.text !== text) scaled.current = { text, until: Date.now() + 1000 };
    if (Date.now() > scaled.current.until) return;
    for (const w of now.current.state.windows) {
      const width = Math.min(w.w, area.w - 32), height = Math.min(w.h, area.h - 32);
      const rect = { x: Math.min(w.x, Math.max(0, area.w - width - 16)), y: Math.min(w.y, Math.max(0, area.h - height - 16)), w: width, h: height };
      if (!w.snap && (rect.x !== w.x || rect.y !== w.y || rect.w !== w.w || rect.h !== w.h)) dispatch({ type: "place", id: w.id, rect });
    }
  }, [text, area]);

  const desk = useMemo<Desk>(() => {
    const dialog = <T,>(make: (done: (value: T) => void) => Omit<DialogRequest, "id">) =>
      new Promise<T>((resolve) => {
        const key = crypto.randomUUID();
        const done = (value: T) => {
          setDialogs((d) => d.filter((x) => x.id !== key));
          resolve(value);
        };
        setDialogs((d) => [...d, { ...make(done), id: key } as DialogRequest]);
      });

    const toast: Desk["toast"] = (text, kind = "info") => {
      const n = { id: nextNotice++, text, kind };
      setNotices((all) => [...all.slice(-3), n]);
      setTimeout(() => setNotices((all) => all.filter((x) => x.id !== n.id)), kind === "error" ? 9000 : 4000);
    };

    // Aynı anda birkaç pencere yetki isterse parola bir kez sorulur.
    const unlock = () =>
      (unlocking.current ??= (async () => {
        if (!(await api.sudoStatus(id))) {
          const ok = await dialog<boolean>((done) => ({
            kind: "sudo", user: info.user, done, submit: (password: string) => api.sudoUnlock(id, password),
          }));
          if (!ok) throw { kind: "cancelled" };
        }
        ready.current = true;
        setUnlocked(true);
      })().finally(() => (unlocking.current = null)));

    /** Hatanın masaüstünün durumu hakkında söylediği. true: sudo yetkisi düşmüş. */
    const learn = (e: unknown) => {
      const { kind } = asAppError(e);
      if (kind === "disconnected") onLost(id);
      if (kind !== "sudoRequired") return false;
      ready.current = false;
      setUnlocked(false);
      return true;
    };

    const run = async (command: string, o: RunOptions = {}, source = t("Desktop"), again = false): Promise<ExecResult> => {
      const sudo = o.sudo === true;
      if (sudo && !ready.current) await unlock();
      const entry = logStart(id, { command, sudo, background: o.background === true, source });
      try {
        const r = await api.exec(id, command, sudo, o.stdin, o.timeout);
        logEnd(id, entry, r.code, r.code === 0 ? "" : r.stderr);
        return r;
      } catch (e) {
        logEnd(id, entry, null, explain(e));
        // Komut hiç başlamadı: parola sorulup bir kez daha denenir. Düzenli yenileme sırası gelince sorar.
        if (learn(e) && !again && !o.background) return run(command, o, source, true);
        throw e;
      }
    };

    const open: Desk["open"] = (app, p) => {
      const def = APPS[app];
      const key = def.only?.(p);
      const same = key !== undefined && now.current.state.windows.find((w) => w.app === app && def.only!(w.props as never) === key);
      if (same) {
        if (def.retarget) dispatch({ type: "props", id: same.id, props: p });
        return dispatch({ type: "focus", id: same.id });
      }
      dispatch({ type: "open", app, props: p, title: def.title(p), w: def.size[0], h: def.size[1], area: now.current.area, side: app === "assistant" });
    };

    const transfer = async (item: Omit<TransferItem, "id" | "done">, command: string, sudo: boolean, work: (key: string) => Promise<void>) => {
      const key = crypto.randomUUID();
      setTransfers((t) => [...t, { ...item, id: key, done: 0 }]);
      const entry = logStart(id, { command, sudo, background: false, source: item.up ? t("File upload") : t("File download") });
      try {
        await work(key);
        logEnd(id, entry, 0, "");
        return true;
      } catch (e) {
        logEnd(id, entry, null, explain(e));
        learn(e);
        toast(`${item.name}: ${explain(e)}`, isCancelled(e) ? "info" : "error");
        return false;
      } finally {
        setTransfers((t) => t.filter((x) => x.id !== key));
      }
    };

    const body = (win: number) => surface.current?.querySelector<HTMLElement>(`[data-win="${win}"] .win-body`) ?? null;
    const screen: Desk["screen"] = () => {
      const wins = now.current.state.windows.filter((w) => w.app !== "assistant").sort((a, b) => Number(a.minimized) - Number(b.minimized) || b.z - a.z);
      return wins.map((w, i) => ({
        id: w.id, app: w.app, title: w.title, front: i === 0 && !w.minimized, minimized: w.minimized,
        path: (w.props as { path?: string } | null)?.path ?? null,
        selected: w.minimized ? [] : [...(body(w.id)?.querySelectorAll<HTMLElement>(".on, [aria-selected=true], [aria-pressed=true]") ?? [])]
          .filter((e) => e.innerText?.trim()).slice(0, 6).map((e) => e.innerText.replace(/\s+/g, " ").trim().slice(0, 120)), // Haritanın çizgileri de seçilir ama yazıları yoktur.
      }));
    };

    return {
      id, profile, info, open, screen,
      look: (win) => {
        const w = now.current.state.windows.find((x) => x.id === win);
        // Dosyanın içeriği buradan geçseydi gizli dosya denetimi atlanırdı; onun kendi aracı var.
        return !w || w.minimized || w.app === "editor" || w.app === "image" || w.app === "assistant" ? null : (body(win)?.innerText ?? null);
      },
      run: (command, o, source) => run(command, o, source), toast, setUpdates,
      confirm: (o: ConfirmOptions) => dialog<boolean>((done) => ({ kind: "confirm", o, done })),
      ask: (o: AskOptions) => dialog<string | null>((done) => ({ kind: "ask", o, done })),
      touch: () => setTouched((n) => n + 1),
      clipboard: { get: () => clipboard.current, set: (c) => void (clipboard.current = c) },

      async upload(files: LocalFile[], dir: string, sudo: boolean) {
        const plain = files.filter((f) => !f.isDir);
        const folders = files.filter((f) => f.isDir);
        if (folders.length > 1) toast(t("Drop one folder at a time."), "error");
        // Proje klasörü kullanıcının kendi yetkisiyle kurulur; yönetici penceresine bırakılan ev klasörüne gider.
        else if (folders[0]) open("projects", { drop: { path: folders[0].path, dir: sudo ? info.home : dir } });
        if (plain.length === 0) return;
        const taken = new Set(parseList(must(await run(sh.list(dir), { sudo }, t("File upload"))).stdout).map((e) => e.name));
        const clash = plain.filter((f) => taken.has(f.name));
        if (clash.length > 0) {
          const ok = await this.confirm({
            title: clash.length === 1 ? t("\"{0}\" already exists", clash[0]!.name) : t("{0} files already exist", clash.length),
            body: t("The old content in {0} is replaced: {1}", dir, clash.map((f) => f.name).join(", ")),
            action: t("Overwrite"), danger: true,
          });
          if (!ok) return;
        }
        let sent = 0;
        for (const f of plain) {
          const command = sh.receive(sh.join(dir, f.name), f.size);
          if (await transfer({ name: f.name, total: f.size, up: true }, command, sudo, (key) => api.upload(id, key, f.path, command, sudo))) sent++;
        }
        if (sent > 0) toast(sent === 1 ? t("1 file uploaded") : t("{0} files uploaded", sent));
        this.touch();
      },

      uploadFolder: (name, path, files, command) =>
        transfer({ name, total: files.reduce((n, f) => n + f.size, 0), up: true }, command, false, (key) =>
          api.uploadFolder(id, key, path, files.map((f) => f.path), command),
        ),

      async download(entry, dir, sudo) {
        const folder = entry.kind === "dir";
        const path = sh.join(dir, entry.name);
        const local = await save({ defaultPath: (folder ? `${entry.name}.tar.gz` : entry.name).replace(/[<>:"/\\|?*\n]/g, "_"), title: t("Save to") });
        if (!local) return;
        const command = folder ? sh.sendFolder(path) : sh.send(path);
        const ok = await transfer({ name: entry.name, total: folder ? 0 : entry.size, up: false }, command, sudo, (key) =>
          api.download(id, key, local, command, sudo),
        );
        if (ok) toast(t("{0} downloaded", entry.name));
      },
    };
  }, [id, info, profile, onLost]);

  useEffect(() => {
    if (!visible) return;
    const dirAt = (p?: { x: number; y: number }) => {
      if (!p) return null;
      // Bildirimler kısa süre durur ve bırakılacak yeri örtebilir: altlarındaki yer sayılır.
      const el = document.elementsFromPoint(p.x / devicePixelRatio, p.y / devicePixelRatio).find((x) => !x.closest(".notices"));
      return el?.closest<HTMLElement>("[data-drop]") ?? null;
    };
    const subs = [
      onFileDrag("over", (e) => setDropDir(dirAt(e.position)?.dataset.drop ?? null)),
      onFileDrag("leave", () => setDropDir(null)),
      onFileDrag("drop", (e) => {
        setDropDir(null);
        const target = dirAt(e.position);
        if (!target || !e.paths?.length) return;
        api
          .localFileInfo(e.paths)
          .then((files) => desk.upload(files, target.dataset.drop!, target.dataset.admin === "true"))
          .catch((err) => !isCancelled(err) && desk.toast(explain(err), "error"));
      }),
      onTransferProgress((key, done) => setTransfers((t) => t.map((x) => (x.id === key ? { ...x, done } : x)))),
    ];
    return () => subs.forEach((s) => void s.then((off) => off()));
  }, [visible, desk]);

  const close = useCallback(async (win: number) => {
    const guard = guards.current.get(win);
    if (guard && !(await guard())) return;
    guards.current.delete(win);
    vanish(surface.current?.querySelector<HTMLElement>(`[data-win="${win}"]`) ?? null);
    dispatch({ type: "close", id: win });
  }, []);

  const leave = async () => {
    for (const [win, guard] of [...guards.current]) {
      dispatch({ type: "focus", id: win });
      if (!(await guard())) return;
    }
    props.onLeave(id);
  };

  const [reconnecting, setReconnecting] = useState(false);
  const reconnect = async () => {
    setReconnecting(true);
    try {
      await props.onReconnect(id);
      desk.touch();
    } catch (e) {
      desk.toast(explain(e), "error");
    } finally {
      setReconnecting(false);
    }
  };

  const live = useMemo<Live>(
    () => ({ online: session.online, visible, touched, updates }),
    [session.online, visible, touched, updates],
  );
  const wall = useMemo(() => ({ color: session.color, setColor: (c: string) => onColor(profile.id, c) }), [session.color, profile.id, onColor]);
  const front = active(state)?.id;

  return (
    <DeskContext.Provider value={desk}>
      <LiveContext.Provider value={live}>
        <WallContext.Provider value={wall}>
        <MetersProvider>
        <div className="desktop" hidden={!visible}>
          {info.tools.has("apt-get") && <UpdatesPoller />}
          <div className="surface" ref={surface}>
            <HomeIcons dropDir={dropDir} />
            {state.windows.map((w) => (
              <WindowFrame key={w.id} win={w} area={area} active={w.id === front} dispatch={dispatch} guards={guards.current} onClose={close} dropDir={dropDir} />
            ))}
            {!session.online && (
              <div className="offline" role="alert">
                <Unplug size={18} />
                <span>{t("The connection to the server was lost. Your windows are still open.")}</span>
                <button className="btn primary" disabled={reconnecting} onClick={() => void reconnect()}>
                  {reconnecting ? t("Connecting…") : t("Reconnect")}
                </button>
              </div>
            )}
            <Notices notices={notices} transfers={transfers} onDismiss={(n) => setNotices((all) => all.filter((x) => x.id !== n))} />
          </div>
          <Taskbar
            state={state} front={front} dispatch={dispatch} onClose={close} unlocked={unlocked}
            onLock={async () => {
              await api.sudoLock(id);
              ready.current = false;
              setUnlocked(false);
              desk.toast(t("Administrator rights turned off"));
            }}
            onUnlock={() => void desk.run("true", { sudo: true }).then(() => desk.toast(t("Administrator rights are on")), (e) => !isCancelled(e) && desk.toast(explain(e), "error"))}
            sessions={props.sessions} onSwitch={props.onSwitch} onAdd={props.onAdd} onLeave={() => void leave()}
          />
          {visible && <Dialogs requests={dialogs} />}
        </div>
        </MetersProvider>
        </WallContext.Provider>
      </LiveContext.Provider>
    </DeskContext.Provider>
  );
}

/** Ölçümü kendi içinde tutar: yeni ölçüm yalnızca onu okuyan yerleri çizdirir, masaüstünün tamamını değil. */
function MetersProvider({ children }: { children: ReactNode }) {
  const desk = useDesk();
  const [meters, setMeters] = useState<Meters>({ stats: null, history: [] });
  usePoll(async () => {
    const s = parseStats(must(await desk.run(sh.stats(), { background: true }, t("Taskbar"))).stdout);
    setMeters(({ stats: old, history }) => {
      const last = history.at(-1);
      const sample: Sample = {
        at: Date.now(), ticks: s.cpu,
        cpu: usage(last?.ticks, s.cpu),
        mem: s.memTotal ? (100 * s.memUsed) / s.memTotal : 0,
        rx: s.rx, tx: s.tx,
        cores: s.cores.map((c, i) => usage(old?.cores[i], c)),
      };
      return { stats: s, history: [...history, sample].slice(-HISTORY) };
    });
  }, 3000);
  return <MetersContext.Provider value={meters}>{children}</MetersContext.Provider>;
}

/** Masaüstündeki simgeler sunucudaki ev klasörünün kendisidir. */
const HomeIcons = memo(function HomeIcons({ dropDir }: { dropDir: string | null }) {
  const desk = useDesk();
  const { touched, online } = useLive();
  const home = desk.info.home;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);

  const load = useCallback(async () => {
    const r = await desk.run(sh.list(home));
    setEntries(
      parseList(r.stdout)
        .filter((e) => !e.name.startsWith("."))
        .sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || byName(a.name, b.name)),
    );
  }, [desk, home]);
  useEffect(() => {
    if (online) load().catch(() => {});
  }, [load, touched, online]);

  const create = async (folder: boolean) => {
    const name = await desk.ask({
      title: folder ? t("New folder") : t("New file"), label: t("Name"), action: t("Create"), validate: (v) => badName(v, entries),
    });
    if (!name) return;
    try {
      must(await desk.run((folder ? sh.mkdir : sh.newFile)(sh.join(home, name))));
      desk.touch();
    } catch (e) {
      desk.toast(explain(e), "error");
    }
  };

  return (
    <div
      className={`home ${dropDir === home ? "dropping" : ""}`} data-drop={home} style={{ paddingTop: TITLE_H / 2 }}
      onPointerDown={(e) => e.target === e.currentTarget && setPicked(null)}
      onContextMenu={(e) =>
        e.target === e.currentTarget &&
        setMenu({
          x: e.clientX, y: e.clientY,
          items: [
            { label: t("New folder"), icon: FolderPlus, run: () => void create(true) },
            { label: t("New file"), icon: FilePlus2, run: () => void create(false) },
            null,
            { label: t("Open terminal here"), icon: SquareTerminal, run: () => desk.open("terminal", {}) },
            { label: t("Refresh"), icon: RefreshCw, run: () => void load().catch((err) => desk.toast(explain(err), "error")) },
            null,
            { label: t("Appearance"), icon: Palette, run: () => desk.open("settings", null) },
          ],
        })
      }
    >
      {entries.map((e) => (
        <button
          key={e.name} className={`desk-icon ${picked === e.name ? "on" : ""}`} title={e.name}
          onClick={(ev) => (ev.detail === 0 ? openEntry(desk, home, e, false) : setPicked(e.name))}
          onDoubleClick={() => openEntry(desk, home, e, false)}
        >
          <EntryIcon entry={e} size={44} />
          <span>{e.name}</span>
        </button>
      ))}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
});

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i;

export function openEntry(desk: Desk, dir: string, e: Entry, sudo: boolean) {
  const path = sh.join(dir, e.name);
  const go = <A extends AppId>(app: A, p: AppProps[A]) => desk.open(app, p);
  if (e.kind === "dir") go("files", { path, sudo });
  else if (e.kind === "broken") desk.toast(t("The link points to a missing place: {0}", e.link), "error");
  else if (e.kind === "other") desk.toast(t("This is a device or a socket, so there is no content to open."), "error");
  else if (IMAGE.test(e.name)) go("image", { path, sudo });
  else go("editor", { path, sudo });
}

export function badName(value: string, entries: Entry[]): string | null {
  if (value === "" || value === "." || value === "..") return t("Type a name.");
  if (value.includes("/")) return t("A name cannot contain /.");
  if (new TextEncoder().encode(value).length > 255) return t("The name is too long.");
  if (entries.some((e) => e.name === value)) return t("An item with this name already exists.");
  return null;
}

/** Görev çubuğundaki rozet için. Paket listesini yenilemez, yalnızca sunucunun bildiklerini okur. */
function UpdatesPoller() {
  const desk = useDesk();
  usePoll(async () => desk.setUpdates(parseUpdates(must(await desk.run(sh.updates(), { background: true, timeout: 120 }, t("Taskbar"))).stdout)), 30 * 60_000);
  return null;
}
