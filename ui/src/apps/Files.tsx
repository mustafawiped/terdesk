import {
  ArrowLeft, ArrowRight, ArrowUp, ClipboardPaste, Copy, Download, Eye, EyeOff, FilePlus2, FolderPlus, HardDrive, House, Info,
  Pencil, RefreshCw, Scissors, ShieldCheck, SquareTerminal, Trash2, Upload, Folder,
  CodeXml,
} from "lucide-react";
import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { must, useDesk, useLive, useWin, type AppProps } from "../desk";
import { badName, openEntry } from "../desktop/Desktop";
import { api, explain, isCancelled, isDenied } from "../ipc";
import { byName, bytes, matches, when } from "../lib/format";
import { modeText, parseList, type Entry } from "../lib/parse";
import * as sh from "../lib/shell";
import { step as slide } from "../motion";
import { EntryIcon, Menu, type MenuState } from "../ui";
import { locale, plural, t } from "../i18n";

type SortKey = "name" | "size" | "mtime" | "owner";

/** `.file-row` yüksekliği. */
const ROW = 30;

/** Yalnızca ekrandaki satırların aralığı: on binlerce dosyada da tıklama anında yanıt verir. */
function useVisibleRows(box: RefObject<HTMLDivElement | null>) {
  const [range, setRange] = useState({ from: 0, to: 40 });
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => {
      const from = Math.max(0, Math.floor(el.scrollTop / ROW) - 10);
      const to = Math.ceil((el.scrollTop + el.clientHeight) / ROW) + 10;
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      o.disconnect();
    };
  }, [box]);
  return range;
}

export function Files(props: AppProps["files"]) {
  const desk = useDesk();
  const win = useWin();
  const { touched, online } = useLive();
  const [trail, setTrail] = useState({ paths: [props.path ?? desk.info.home], at: 0 });
  const [admin, setAdminState] = useState(props.sudo === true);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [problem, setProblem] = useState<{ text: string; denied: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "name", down: false });
  const [showHidden, setShowHidden] = useState(false);
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [details, setDetails] = useState<Entry | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const listEl = useRef<HTMLDivElement>(null);
  const rows = useVisibleRows(listEl);
  const turn = useRef(0);
  const lastShown = useRef("");
  const path = trail.paths[trail.at]!;

  const load = useCallback(async () => {
    const mine = ++turn.current;
    setLoading(true);
    try {
      // Aynı klasörün yenilenmesi, şeritte duran asıl komutun (silme, taşıma…) yerini almasın.
      const key = `${admin} ${path}`;
      const again = lastShown.current === key;
      const deeper = path.length > lastShown.current.length - `${admin} `.length;
      lastShown.current = key;
      const r = await win.run(sh.list(path), { sudo: admin, background: again });
      if (mine !== turn.current) return;
      const found = parseList(r.stdout);
      setEntries(found);
      if (!again) slide(listEl.current, deeper ? 26 : -26);
      // Tek bir okunamayan öğe yüzünden bütün klasörü hatalı sayma.
      if (r.code !== 0 && found.length === 0) {
        const denied = isDenied(r.stderr);
        setProblem({ text: denied ? t("You do not have permission to open this folder.") : explain({ kind: "other", message: r.stderr }), denied });
      } else setProblem(null);
    } catch (e) {
      if (mine !== turn.current) return;
      if (isCancelled(e)) setAdminState(false);
      else setProblem({ text: explain(e), denied: false });
    } finally {
      if (mine === turn.current) setLoading(false);
    }
  }, [win, path, admin]);

  useEffect(() => {
    if (online) void load();
  }, [load, touched, online]);
  useEffect(() => win.setTitle(path === desk.info.home ? t("Home") : sh.basename(path)), [win, path, desk]);
  useEffect(() => win.setAdmin(admin), [win, admin]);

  const go = useCallback((to: string) => {
    setTrail((t) => (t.paths[t.at] === to ? t : { paths: [...t.paths.slice(0, t.at + 1), to], at: t.at + 1 }));
    setPicked(new Set());
    setCursor(null);
    setFilter("");
    setTyped(null);
  }, []);
  const step = (n: number) => {
    setTrail((t) => ({ ...t, at: Math.min(Math.max(t.at + n, 0), t.paths.length - 1) }));
    setPicked(new Set());
  };

  const shown = useMemo(() => {
    const dir = sort.down ? -1 : 1;
    return entries
      .filter((e) => (showHidden || !e.name.startsWith(".")) && (!filter || matches(e.name, filter)))
      .sort((a, b) => {
        const folders = Number(b.kind === "dir") - Number(a.kind === "dir");
        if (folders) return folders;
        const d = sort.key === "name" ? 0 : sort.key === "owner" ? byName(a.owner, b.owner) : a[sort.key] - b[sort.key];
        return dir * (d || byName(a.name, b.name));
      });
  }, [entries, sort, showHidden, filter]);
  const hiddenCount = useMemo(() => entries.filter((e) => e.name.startsWith(".")).length, [entries]);
  const chosen = useMemo(() => shown.filter((e) => picked.has(e.name)), [shown, picked]);

  const act = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (e) {
      if (!isCancelled(e)) desk.toast(explain(e), "error");
    }
    desk.touch();
  };

  const select = (e: Entry, ev: { ctrlKey: boolean; shiftKey: boolean }) => {
    if (ev.shiftKey && cursor) {
      const a = shown.findIndex((x) => x.name === cursor);
      const b = shown.indexOf(e);
      setPicked(new Set(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.name)));
      return;
    }
    setPicked((old) => {
      if (!ev.ctrlKey) return new Set([e.name]);
      const next = new Set(old);
      if (!next.delete(e.name)) next.add(e.name);
      return next;
    });
    setCursor(e.name);
  };
  const openOne = (e: Entry) => (e.kind === "dir" ? go(sh.join(path, e.name)) : openEntry(desk, path, e, admin));

  const create = async (folder: boolean) => {
    const name = await desk.ask({ title: folder ? t("New folder") : t("New file"), label: t("Name"), action: t("Create"), validate: (v) => badName(v, entries) });
    if (name) await act(async () => {
      must(await win.run((folder ? sh.mkdir : sh.newFile)(sh.join(path, name)), { sudo: admin }));
      setPicked(new Set([name]));
    });
  };
  const rename = async (e: Entry) => {
    const name = await desk.ask({
      title: t("Rename"), label: t("New name"), value: e.name, action: t("Rename"),
      validate: (v) => (v === e.name ? null : badName(v, entries)),
    });
    if (name && name !== e.name) await act(async () => {
      must(await win.run(sh.move(sh.join(path, e.name), sh.join(path, name)), { sudo: admin }));
      setPicked(new Set([name]));
    });
  };
  const remove = async (list: Entry[]) => {
    if (list.length === 0) return;
    const paths = list.map((e) => sh.join(path, e.name));
    const command = sh.remove(paths);
    const vital = paths.find(sh.isVital);
    const one = list.length === 1 ? list[0]! : null;
    const ok = await desk.confirm({
      title: one ? t("Delete \"{0}\"?", one.name) : t("Delete {0} items?", list.length),
      body: vital
        ? t("The server may need {0} to work. If you delete it, the server may never start again. This cannot be undone.", vital)
        : one?.kind === "dir" && one.link === null
          ? t("The folder and everything in it are deleted permanently. This cannot be undone.")
          : t("Deleted permanently, without a trash folder. This cannot be undone."),
      command, sudo: admin, action: t("Delete permanently"), danger: true, typed: vital ? sh.basename(vital) : undefined,
    });
    if (ok) await act(async () => {
      must(await win.run(command, { sudo: admin, timeout: 600 }));
      setPicked(new Set());
      desk.toast(one ? t("{0} deleted", one.name) : t("{0} items deleted", list.length));
    });
  };
  const take = (list: Entry[], mode: "copy" | "move") => {
    if (!list.length) return;
    desk.clipboard.set({ mode, sudo: admin, entries: list.map((e) => ({ path: sh.join(path, e.name), name: e.name })) });
    const what = list.length === 1 ? list[0]!.name : t("{0} items", list.length);
    desk.toast(mode === "copy" ? t("{0} copied. Paste in the target folder.", what) : t("{0} cut. Paste in the target folder.", what));
  };
  const paste = async () => {
    const clip = desk.clipboard.get();
    if (!clip) return;
    await act(async () => {
      const taken = new Set(entries.map((e) => e.name));
      for (const item of clip.entries) {
        if (clip.mode === "move" && sh.dirname(item.path) === path) continue;
        const name = clip.mode === "copy" ? sh.freeName(item.name, taken) : item.name;
        const command = (clip.mode === "copy" ? sh.copy : sh.move)(item.path, sh.join(path, name));
        must(await win.run(command, { sudo: admin || clip.sudo, timeout: 3600 }));
        taken.add(name);
      }
      if (clip.mode === "move") desk.clipboard.set(null);
    });
  };
  const upload = () => act(async () => {
    const files = await pickFiles({ multiple: true, title: t("Choose files to upload") });
    if (files?.length) await desk.upload(await api.localFileInfo(files), path, admin);
  });

  const itemMenu = (list: Entry[], ev: MouseEvent) => {
    const one = list.length === 1 ? list[0]! : null;
    setMenu({
      x: ev.clientX, y: ev.clientY,
      items: [
        ...(one ? [{ label: t("Open"), icon: Eye, keys: "Enter", run: () => openOne(one) }] : []),
        ...(one?.kind === "dir" ? [{ label: t("Open in new window"), icon: Folder, run: () => desk.open("files", { path: sh.join(path, one.name), sudo: admin }) }] : []),
        ...(one && (one.kind === "dir" || one.kind === "file") ? [{ label: one.kind === "dir" ? t("Download as archive") : t("Download"), icon: Download, run: () => void act(() => desk.download(one, path, admin)) }] : []),
        null,
        { label: t("Cut"), icon: Scissors, keys: "Ctrl+X", run: () => take(list, "move") },
        { label: t("Copy"), icon: Copy, keys: "Ctrl+C", run: () => take(list, "copy") },
        ...(one ? [{ label: t("Rename"), icon: Pencil, keys: "F2", run: () => void rename(one) }] : []),
        null,
        { label: t("Delete"), icon: Trash2, keys: "Delete", danger: true, run: () => void remove(list) },
        ...(one ? [null, { label: t("Properties"), icon: Info, run: () => setDetails(one) }] : []),
      ],
    });
  };
  const emptyMenu = (ev: MouseEvent) =>
    setMenu({
      x: ev.clientX, y: ev.clientY,
      items: [
        { label: t("New folder"), icon: FolderPlus, run: () => void create(true) },
        { label: t("New file"), icon: FilePlus2, run: () => void create(false) },
        { label: t("Upload files"), icon: Upload, run: () => void upload() },
        { label: t("Paste"), icon: ClipboardPaste, keys: "Ctrl+V", disabled: !desk.clipboard.get(), run: () => void paste() },
        null,
        { label: t("Open Claude Code here"), icon: CodeXml, run: () => desk.open("code", { dir: path }) },
        { label: t("Open terminal here"), icon: SquareTerminal, run: () => desk.open("terminal", { typed: `cd ${sh.q(path)}` }) },
        { label: t("Refresh"), icon: RefreshCw, keys: "F5", run: () => void load() },
      ],
    });

  const keys = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey && !e.altKey;
    const k = e.key.toLowerCase();
    const at = shown.findIndex((x) => x.name === cursor);
    let hit = true;
    if (!e.altKey && (k === "arrowdown" || k === "arrowup")) {
      const to = Math.min(Math.max(at + (k === "arrowdown" ? 1 : -1), 0), shown.length - 1);
      const next = shown[to];
      if (next) {
        setPicked(new Set([next.name]));
        setCursor(next.name);
        // Satır henüz çizilmemiş olabilir: yeri sırasından hesaplanır.
        const el = listEl.current!;
        if (to * ROW < el.scrollTop) el.scrollTop = to * ROW;
        else if ((to + 1) * ROW + 8 > el.scrollTop + el.clientHeight) el.scrollTop = (to + 1) * ROW + 8 - el.clientHeight;
      }
    } else if (k === "enter" && chosen.length === 1) openOne(chosen[0]!);
    else if (k === "backspace" || (e.altKey && k === "arrowup")) go(sh.dirname(path));
    else if (e.altKey && k === "arrowleft") step(-1);
    else if (e.altKey && k === "arrowright") step(1);
    else if (k === "delete") void remove(chosen);
    else if (k === "f2" && chosen.length === 1) void rename(chosen[0]!);
    else if (k === "f5") void load();
    else if (ctrl && k === "c") take(chosen, "copy");
    else if (ctrl && k === "x") take(chosen, "move");
    else if (ctrl && k === "v") void paste();
    else if (ctrl && k === "l") setTyped(path);
    else if (ctrl && k === "a") setPicked(new Set(shown.map((x) => x.name)));
    else hit = false;
    if (hit) e.preventDefault();
  };

  const crumbs = path.split("/").filter(Boolean);
  const head = (key: SortKey, text: string) => (
    <button className={`th ${key}`} aria-sort={sort.key === key ? (sort.down ? "descending" : "ascending") : "none"}
      onClick={() => setSort((s) => ({ key, down: s.key === key ? !s.down : key === "size" || key === "mtime" }))}>
      {text}{sort.key === key && <span aria-hidden>{sort.down ? "▾" : "▴"}</span>}
    </button>
  );

  return (
    <div className="files">
      <aside>
        {[
          { path: desk.info.home, name: t("Home"), icon: House },
          { path: "/", name: t("Server root"), icon: HardDrive },
          ...desk.info.places.map((p) => ({ path: p, name: p, icon: Folder })),
        ].map((p) => (
          <button key={p.path} className={path === p.path ? "on" : ""} onClick={() => go(p.path)}><p.icon size={16} />{p.name}</button>
        ))}
        <label className="check admin-switch">
          <input type="checkbox" checked={admin} onChange={(e) => setAdminState(e.target.checked)} /> {t("As administrator")}
        </label>
      </aside>
      <div className="files-main">
        <div className="toolbar">
          <button className="icon-btn" title={t("Back")} aria-label={t("Back")} disabled={trail.at === 0} onClick={() => step(-1)}><ArrowLeft size={17} /></button>
          <button className="icon-btn" title={t("Forward")} aria-label={t("Forward")} disabled={trail.at === trail.paths.length - 1} onClick={() => step(1)}><ArrowRight size={17} /></button>
          <button className="icon-btn" title={t("Parent folder")} aria-label={t("Parent folder")} disabled={path === "/"} onClick={() => go(sh.dirname(path))}><ArrowUp size={17} /></button>
          {typed === null ? (
            <div className="crumbs" title={t("Click the empty space or press Ctrl+L to type a path")} onClick={(e) => e.target === e.currentTarget && setTyped(path)}>
              <button onClick={() => go("/")}>/</button>
              {crumbs.map((c, i) => (
                <button key={i} onClick={() => go(`/${crumbs.slice(0, i + 1).join("/")}`)}>{c}</button>
              ))}
            </div>
          ) : (
            <input className="path-input" autoFocus spellCheck={false} aria-label={t("Path")} value={typed} onChange={(e) => setTyped(e.target.value)}
              onBlur={() => setTyped(null)}
              onKeyDown={(e) => {
                if (e.key === "Enter") go(sh.resolve(path, desk.info.home, typed));
                if (e.key === "Escape") setTyped(null);
              }} />
          )}
          <input className="search" type="search" placeholder={t("Search this folder")} aria-label={t("Search this folder")} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button className="icon-btn" title={t("New folder")} aria-label={t("New folder")} onClick={() => void create(true)}><FolderPlus size={17} /></button>
          <button className="icon-btn" title={t("Upload files")} aria-label={t("Upload files")} onClick={() => void upload()}><Upload size={17} /></button>
          <button className="icon-btn" title={showHidden ? t("Hide hidden files") : t("Show hidden files")} aria-label={t("Hidden files")} aria-pressed={showHidden} onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? <Eye size={17} /> : <EyeOff size={17} />}
          </button>
        </div>
        <div className="file-head">{head("name", t("Name"))}{head("size", t("Size"))}{head("mtime", t("Modified"))}{head("owner", t("Owner"))}<span className="th mode">{t("Permissions")}</span></div>
        <div
          ref={listEl} className="file-list" role="listbox" aria-multiselectable tabIndex={0} aria-label={path} aria-busy={loading}
          data-drop={path} data-admin={admin} onKeyDown={keys}
          onClick={(e) => e.target === e.currentTarget && setPicked(new Set())}
          onContextMenu={(e) => e.target === e.currentTarget && emptyMenu(e)}
        >
          {problem ? (
            <div className="empty">
              <p>{problem.text}</p>
              {problem.denied && !admin && <button className="btn" onClick={() => setAdminState(true)}><ShieldCheck size={16} /> {t("Open as administrator")}</button>}
            </div>
          ) : shown.length === 0 && !loading ? (
            <div className="empty" onContextMenu={emptyMenu}>
              <p>{filter ? t("No files match \"{0}\".", filter) : hiddenCount ? t("There are only hidden files here.") : t("This folder is empty. You can drag and drop files from Windows.")}</p>
            </div>
          ) : (
            <>
            <div role="presentation" style={{ height: Math.min(rows.from, shown.length) * ROW }} />
            {shown.slice(rows.from, rows.to).map((e, i) => (
              <div
                key={e.name} data-name={e.name} role="option" aria-selected={picked.has(e.name)} aria-setsize={shown.length} aria-posinset={rows.from + i + 1}
                className={`file-row ${e.name.startsWith(".") ? "dim" : ""}`}
                onClick={(ev) => select(e, ev)} onDoubleClick={() => openOne(e)}
                onContextMenu={(ev) => {
                  const list = picked.has(e.name) ? chosen : [e];
                  if (!picked.has(e.name)) select(e, { ctrlKey: false, shiftKey: false });
                  itemMenu(list, ev);
                }}
              >
                <span className="name"><EntryIcon entry={e} /><span>{e.name}</span>{e.link !== null && <small>{e.link}</small>}</span>
                <span className="size">{e.kind === "dir" ? "" : bytes(e.size)}</span>
                <span className="mtime">{when(e.mtime)}</span>
                <span className="owner">{e.owner}</span>
                <span className="mode">{modeText(e.mode)}</span>
              </div>
            ))}
            <div role="presentation" style={{ height: Math.max(0, shown.length - rows.to) * ROW }} />
            </>
          )}
        </div>
        <p className="status">
          {chosen.length > 0
            ? t("{0} selected{1}", chosen.length, chosen.some((e) => e.kind === "file") ? `, ${bytes(chosen.reduce((n, e) => n + (e.kind === "file" ? e.size : 0), 0))}` : "")
            : plural(shown.length, "{0} item", "{0} items") + (!showHidden && hiddenCount ? t(", {0} hidden", hiddenCount) : "")}
        </p>
      </div>
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {details && <Details entry={details} dir={path} admin={admin} onClose={() => setDetails(null)} />}
    </div>
  );
}

const WHO = [t("User"), t("Group"), t("Everyone")] as const;
const BITS = [[4, t("Read")], [2, t("Write")], [1, t("Execute")]] as const;

function Details({ entry, dir, admin, onClose }: { entry: Entry; dir: string; admin: boolean; onClose(): void }) {
  const desk = useDesk();
  const win = useWin();
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(entry.mode);
  const [owner, setOwner] = useState(`${entry.owner}:${entry.group}`);
  const [total, setTotal] = useState<string | null>(null);
  const [error, setError] = useState("");
  const path = sh.join(dir, entry.name);
  useEffect(() => ref.current!.showModal(), []);

  const measure = async () => {
    setTotal(t("Calculating…"));
    try {
      const r = await win.run(sh.diskUsage(path), { sudo: admin, timeout: 300 });
      const n = parseInt(r.stdout);
      setTotal(Number.isNaN(n) ? t("Could not calculate") : `${bytes(n)}${r.code ? t(" (without unreadable parts)") : ""}`);
    } catch (e) {
      setTotal(explain(e));
    }
  };
  const apply = async () => {
    setError("");
    try {
      if (owner !== `${entry.owner}:${entry.group}`) {
        if (!/^[A-Za-z0-9_][\w.-]*\$?(:[A-Za-z0-9_][\w.-]*)?$/.test(owner)) throw new Error(t("Write the owner as user:group."));
        // Sahip değiştirmeyi yalnızca root yapabilir.
        must(await win.run(sh.chown(owner, path), { sudo: true }));
      }
      if (mode !== entry.mode) must(await win.run(sh.chmod(mode, path), { sudo: admin }));
      desk.touch();
      onClose();
    } catch (e) {
      if (!isCancelled(e)) setError(explain(e));
    }
  };
  const flip = (who: number, bit: number) => {
    const digits = mode.padStart(4, "0").split("").map(Number);
    digits[who + 1]! ^= bit;
    setMode(digits.join("").replace(/^0/, ""));
  };

  return (
    <dialog ref={ref} className="details" aria-label={t("Properties of {0}", entry.name)} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form onSubmit={(e) => { e.preventDefault(); void apply(); }}>
        <h2><EntryIcon entry={entry} size={26} /> {entry.name}</h2>
        <dl>
          <dt>{t("Location")}</dt><dd className="selectable">{path}</dd>
          {entry.link !== null && <><dt>{t("Link target")}</dt><dd>{entry.link}</dd></>}
          <dt>{t("Size")}</dt>
          <dd>{entry.kind === "dir" ? (total ?? <button type="button" className="btn" onClick={() => void measure()}>{t("Calculate")}</button>) : bytes(entry.size)}</dd>
          <dt>{t("Modified")}</dt><dd>{new Date(entry.mtime * 1000).toLocaleString(locale)}</dd>
        </dl>
        <label>{t("Owner and group")}
          <input spellCheck={false} value={owner} onChange={(e) => setOwner(e.target.value)} />
        </label>
        {entry.link === null && (
          <table className="perm">
            <thead><tr><th>{t("Permissions")} <code>{mode}</code></th>{BITS.map(([, t]) => <th key={t}>{t}</th>)}</tr></thead>
            <tbody>
              {WHO.map((w, i) => (
                <tr key={w}><th>{w}</th>
                  {BITS.map(([b, t]) => (
                    <td key={b}><input type="checkbox" aria-label={`${w}, ${t}`} checked={(Number(mode.slice(-3)[i]) & b) !== 0} onChange={() => flip(i, b)} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <footer><button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button><button className="btn primary">{t("Save")}</button></footer>
      </form>
    </dialog>
  );
}
