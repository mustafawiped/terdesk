import { Download, Trash2 } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState, type FormEvent } from "react";
import { must, useDesk, useLive, useWin } from "../desk";
import { explain } from "../ipc";
import { byName, bytes, matches } from "../lib/format";
import { parseInstalled, parseSearch, type Package } from "../lib/parse";
import * as sh from "../lib/shell";
import { Loading } from "../ui";
import { t } from "../i18n";

type Tab = "installed" | "search";

export function Packages() {
  const desk = useDesk();
  const win = useWin();
  const { online } = useLive();
  const root = desk.info.root;
  const [tab, setTab] = useState<Tab>("installed");
  const [installed, setInstalled] = useState<Package[] | null>(null);
  const [found, setFound] = useState<Package[] | null>(null);
  const [filter, setFilter] = useState("");
  const [term, setTerm] = useState("");
  const [problem, setProblem] = useState("");

  const load = useCallback(async () => {
    setProblem("");
    try {
      setInstalled(parseInstalled(must(await win.run(sh.installed(), { timeout: 60 })).stdout));
    } catch (e) {
      setProblem(explain(e));
    }
  }, [win]);
  useEffect(() => {
    if (online) void load();
  }, [load, online]);

  // Kurulum soruları (onay, ayar dosyası seçimi) kullanıcıya sorulmalı: bu yüzden gerçek terminalde çalışır.
  const inTerminal = (command: string, title: string) => desk.open("terminal", { command, title, onExit: () => void load() });

  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (!term.trim()) return;
    setFound(null);
    try {
      const exact = term.trim();
      const all = parseSearch(must(await win.run(sh.searchPackages(exact), { timeout: 60 })).stdout);
      setFound(all.sort((a, b) => Number(b.name === exact) - Number(a.name === exact) || Number(b.name.startsWith(exact)) - Number(a.name.startsWith(exact)) || Number(b.name.includes(exact)) - Number(a.name.includes(exact)) || byName(a.name, b.name)).slice(0, 200));
    } catch (err) {
      setProblem(explain(err));
    }
  };

  const have = useMemo(() => new Set(installed?.map((p) => p.name)), [installed]);
  const sorted = useMemo(() => (installed ?? []).toSorted((a, b) => byName(a.name, b.name)), [installed]);
  // Binlerce satır yazmayı bekletmesin: kutu hemen, liste ardından güncellenir.
  const asked = useDeferredValue(filter);
  const shownInstalled = useMemo(() => (asked ? sorted.filter((p) => matches(p.name, asked) || matches(p.summary, asked)) : sorted), [sorted, asked]);

  const install = (p: Package) => sh.isPackage(p.name) && inTerminal(sh.aptInstall(root, p.name), t("Installing {0}", p.name));
  const remove = useCallback((p: Package) => {
    if (sh.isPackage(p.name)) desk.open("terminal", { command: sh.aptRemove(root, p.name), title: t("Removing {0}", p.name), onExit: () => void load() });
  }, [desk, root, load]);

  return (
    <div className="packages">
      <div className="toolbar">
        <div className="tabs" role="tablist">
          {([["installed", t("Installed")], ["search", t("New package")]] as const).map(([id, text]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{text}</button>
          ))}
        </div>
        {tab === "installed" && <input className="search" type="search" placeholder={t("Search installed packages")} aria-label={t("Search installed packages")} value={filter} onChange={(e) => setFilter(e.target.value)} />}
        {tab === "search" && (
          <form onSubmit={search} className="with-btn">
            <input autoFocus className="search" type="search" placeholder={t("For example nginx")} aria-label={t("Search packages")} value={term} onChange={(e) => setTerm(e.target.value)} />
            <button className="btn">{t("Search")}</button>
          </form>
        )}
      </div>
      {problem ? <div className="empty"><p>{problem}</p></div> : (
        <div className="rows">
          {tab === "installed" && (installed === null ? <Loading text={t("Reading packages…")} />
            : shownInstalled.length === 0 ? <p className="empty">{t("No matching packages.")}</p>
            : <Installed list={shownInstalled} onRemove={remove} />)}
          {tab === "search" && (found === null ? <p className="empty">{t("Search for the program you want to install.")}</p>
            : found.length === 0 ? <p className="empty">{t("No results. If the package list was never downloaded, check for updates in the Updates window first.")}</p>
            : found.map((p) => (
              <div key={p.name} className="item"><span><b>{p.name}</b><small>{p.summary}</small></span>
                {have.has(p.name) ? <small>{t("Installed")}</small> : <button className="btn" onClick={() => install(p)}><Download size={15} /> {t("Install")}</button>}</div>
            )))}
        </div>
      )}
    </div>
  );
}

/** İlk ekranı dolduracak kadar satır. */
const FIRST = 40;

/** Pencere ilk satırlarla hemen açılır, binlercesi ardından eklenir. */
const Installed = memo(function Installed({ list, onRemove }: { list: Package[]; onRemove(p: Package): void }) {
  const ready = useDeferredValue(list, list.slice(0, FIRST));
  return useMemo(() => ready.map((p) => <InstalledRow key={p.name} p={p} onRemove={onRemove} />), [ready, onRemove]);
});

const InstalledRow = memo(function InstalledRow({ p, onRemove }: { p: Package; onRemove(p: Package): void }) {
  const label = t("Remove package {0}", p.name);
  return (
    <div className="item"><span><b>{p.name}</b><small>{p.summary}</small></span><small>{bytes(p.size)}</small>
      <button className="icon-btn" title={label} aria-label={label} onClick={() => onRemove(p)}><Trash2 size={15} /></button></div>
  );
});
