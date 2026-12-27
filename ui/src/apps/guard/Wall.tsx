import { Check, CircleHelp, Container, Hammer, Info, LockOpen, Rocket, Server, TriangleAlert } from "lucide-react";
import { fixable, health, leftOpen, needsYou, type Health, type Target } from "../../lib/guard";
import { plural, t } from "../../i18n";

const KIND = { ubuntu: Server, container: Container, project: Rocket };
const SIGN: Record<Health, typeof Check> = { clean: Check, unknown: CircleHelp, low: Info, left: LockOpen, soon: Hammer, open: TriangleAlert };

export function healthText(x: Target, auto: boolean): string {
  const h = health(x);
  const waiting = x.issues.filter(fixable).reduce((n, i) => n + i.count, 0);
  const left = x.issues.filter(leftOpen).reduce((n, i) => n + i.count, 0);
  if (h === "open" || h === "soon" || h === "left") {
    const yours = x.issues.filter(needsYou).length;
    return [
      waiting > 0 && (auto ? plural(waiting, "{0} hole will be closed", "{0} holes will be closed") : plural(waiting, "{0} hole can be closed", "{0} holes can be closed")),
      left > 0 && plural(left, "{0} hole left open", "{0} holes left open"),
      yours > 0 && plural(yours, "{0} thing needs you", "{0} things need you"),
    ].filter(Boolean).join(", ");
  }
  if (h === "low") return plural(x.issues.reduce((n, i) => n + i.count, 0), "{0} hole, not rated high", "{0} holes, none rated high");
  return h === "unknown" ? t("Not recognised") : t("No known holes");
}

/**
 * Sunucu bir duvardır: altta Ubuntu, üstünde onun taşıdığı kapsayıcılar ve projeler. Açık olan tuğla çatlak görünür,
 * bakılmakta olan aydınlanır. Tuğlanın durumu her zaman yazıyla da söylenir.
 */
export function Wall({ targets, picked, now, auto, onPick }: { targets: Target[]; picked: string | null; now: string; auto: boolean; onPick(id: string | null): void }) {
  const brick = (x: Target) => {
    const h = health(x);
    const Icon = KIND[x.kind];
    const Sign = SIGN[h];
    const looked = now !== "" && now.includes(x.kind === "ubuntu" ? "Ubuntu" : x.name);
    return (
      <button key={x.id} className={`brick ${h} ${looked ? "looked-at" : ""}`} aria-pressed={picked === x.id} onClick={() => onPick(picked === x.id ? null : x.id)}>
        <span className="brick-name"><Icon size={16} aria-hidden="true" /><b>{x.name}</b></span>
        <small>{x.checked.length ? x.checked.map((c) => `${c.name} ${c.version}`).join(", ") : x.kind === "ubuntu" ? plural(x.packages, "{0} package", "{0} packages") : x.detail}</small>
        <span className="brick-state"><Sign size={14} aria-hidden="true" />{healthText(x, auto)}</span>
      </button>
    );
  };
  const base = targets.filter((x) => x.kind === "ubuntu");
  const above = targets.filter((x) => x.kind !== "ubuntu");
  return (
    <div className="guard-wall">
      {above.length > 0 && <div className="course">{above.map(brick)}</div>}
      <div className="course base">{base.map(brick)}</div>
    </div>
  );
}
