import { ChevronRight } from "lucide-react";
import { useDesk } from "../../desk";
import { api, explain } from "../../ipc";
import type { Issue, Worst } from "../../lib/guard";
import { plural, t } from "../../i18n";

export const WORST: Record<Worst, string> = { critical: t("critical"), high: t("high"), medium: t("medium"), low: t("low"), unknown: t("not rated") };

function why(i: Issue): string {
  if (i.state === "auto") return t("Will be closed by itself on the next run.");
  if (i.state === "off") return t("It has a fix, but automatic closing is off.");
  if (i.state === "skipped") return t("Left alone because of your settings.");
  return i.why;
}

export function IssueRow({ issue: i, on }: { issue: Issue; on?: string }) {
  const desk = useDesk();
  return (
    <li className={`hole ${i.state}`}>
      <div className="hole-head">
        <i className={`worst ${i.worst}`}>{WORST[i.worst]}</i>
        <b>{on ? `${on}: ` : ""}{i.package}</b>
        {i.from && <span className="hole-way">{i.to ? <>{i.from} <ChevronRight size={13} aria-label={t("to")} /> <em>{i.to}</em></> : i.from}</span>}
      </div>
      <p>{why(i)}</p>
      <details>
        <summary>{plural(i.count, "{0} known hole", "{0} known holes")}</summary>
        {i.parts && <p className="mono selectable">{i.parts.join(", ")}</p>}
        <ul className="hole-list">
          {i.holes.map((h) => (
            <li key={h.id}>
              {h.url ? <button className="link" onClick={() => void api.openSite(h.url).catch((e) => desk.toast(explain(e), "error"))}>{h.id}</button> : <b>{h.id}</b>}
              <small>{WORST[h.severity]}</small>
              <span className="selectable">{h.text}</span>
            </li>
          ))}
        </ul>
        {i.count > i.holes.length && <small>{t("and {0} more", i.count - i.holes.length)}</small>}
      </details>
    </li>
  );
}
