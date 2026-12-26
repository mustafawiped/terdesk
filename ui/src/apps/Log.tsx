import { Copy } from "lucide-react";
import { useState } from "react";
import { useDesk } from "../desk";
import { matches } from "../lib/format";
import { logClear, useLog } from "../log";
import { locale, t } from "../i18n";

export function Log() {
  const desk = useDesk();
  const all = useLog(desk.id);
  const [background, setBackground] = useState(false);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const shown = all.filter((i) => (background || !i.background) && (!filter || matches(i.command, filter) || matches(i.source, filter))).reverse();
  return (
    <div className="cmdlog">
      <div className="toolbar">
        <input className="search" type="search" placeholder={t("Search commands")} aria-label={t("Search commands")} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="check"><input type="checkbox" checked={background} onChange={(e) => setBackground(e.target.checked)} /> {t("Show periodic refreshes")}</label>
        <button className="btn" onClick={() => logClear(desk.id)}>{t("Clear")}</button>
      </div>
      <div className="rows">
        {shown.length === 0 && <p className="empty">{t("The command behind everything you do on the desktop appears here.")}</p>}
        {shown.map((i) => (
          <div key={i.id} className={`cmd ${i.error || (i.code !== null && i.code !== 0) ? "bad" : ""}`}>
            <button aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? null : i.id)}>
              <time>{new Date(i.at).toLocaleTimeString(locale, { hourCycle: "h23" })}</time>
              <span>{i.source}</span>
              <code><b>{i.sudo ? "#" : "$"}</b> {i.sudo && "sudo "}{i.command}</code>
              <small>{i.ms === null ? t("running") : i.code === 0 ? `${i.ms} ms` : i.code === null ? t("interrupted") : t("code {0}", i.code)}</small>
            </button>
            {open === i.id && (
              <div className="cmd-more">
                <pre className="selectable">{i.command}</pre>
                {i.error && <p className="error">{i.error}</p>}
                <button className="btn" onClick={() => void navigator.clipboard.writeText(i.command).then(() => desk.toast(t("Command copied")))}><Copy size={14} /> {t("Copy")}</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
