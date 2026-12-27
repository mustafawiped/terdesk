import { Check, Loader, TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Advice } from "../../lib/ai";
import { risks, type Recipe, type Step } from "../../lib/project";
import { t } from "../../i18n";

const words = (s: string) => s.split(/[\s,]+/).filter(Boolean);
const number = (s: string) => (s.trim() === "" ? null : Number(s));

/** Projenin nasıl çalışacağı. Kurallardan ya da yapay zekâdan gelen değerler de burada düzeltilebilir. */
export function RecipeForm({ value: r, onChange }: { value: Recipe; onChange(r: Recipe): void }) {
  const set = (patch: Partial<Recipe>) => onChange({ ...r, ...patch });
  const service = r.kind === "service";
  return (
    <>
      {service && (
        <>
          <label>{t("Setup commands, one per line")}
            <textarea className="mono" rows={Math.min(Math.max(r.setup.length + 1, 2), 8)} spellCheck={false} value={r.setup.join("\n")}
              onChange={(e) => set({ setup: e.target.value.split("\n") })} />
          </label>
          <label>{t("Start command")}
            <input className="mono" spellCheck={false} value={r.start} placeholder="npm start" onChange={(e) => set({ start: e.target.value })} />
          </label>
        </>
      )}
      <div className="row">
        {r.kind !== "compose" && (
          <label className="port">{t("Port")}
            <input inputMode="numeric" value={r.port ?? ""} placeholder={t("none")} onChange={(e) => set({ port: number(e.target.value) })} />
          </label>
        )}
        {r.kind === "container" && (
          <label className="port">{t("Port inside")}
            <input inputMode="numeric" value={r.inner ?? ""} onChange={(e) => set({ inner: number(e.target.value) })} />
          </label>
        )}
        <label className="grow">{t("Subfolder")}
          <input className="mono" spellCheck={false} value={r.cwd} placeholder={t("the project itself")} onChange={(e) => set({ cwd: e.target.value.trim() })} />
        </label>
        {service && (
          <label className="grow">{t("Ubuntu packages")}
            <input className="mono" spellCheck={false} defaultValue={r.packages.join(" ")} key={r.packages.join(" ")} placeholder={t("none")} onBlur={(e) => set({ packages: words(e.target.value) })} />
          </label>
        )}
      </div>
    </>
  );
}
/** Boş satırlar yazarken kalır, onaya giderken atılır. */
export const tidy = (r: Recipe): Recipe => ({ ...r, start: r.start.trim(), setup: r.setup.map((l) => l.trim()).filter(Boolean) });

export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="steps">
      {steps.map((s, i) => {
        const warnings = [...new Set(s.foreign.flatMap(risks))];
        return (
          <li key={s.id}>
            <h4>{i + 1}. {s.title}{s.sudo && <span className="admin-tag">{t("administrator")}</span>}</h4>
            <pre className="command selectable">{s.lines.map((l, n) => <span key={n}><b>{s.sudo ? "#" : "$"}</b> {l}{"\n"}</span>)}</pre>
            {s.content !== undefined && <pre className="command selectable">{s.content}</pre>}
            {s.warning && <p className="risk"><TriangleAlert size={15} /> {s.warning}</p>}
            {warnings.map((w) => <p key={w} className="risk"><TriangleAlert size={15} /> {t("Look closely: this {0}.", w)}</p>)}
            <details>
              <summary>{t("Full command")}</summary>
              <pre className="command selectable">{s.sudo && "sudo "}{s.command}</pre>
            </details>
            {s.stdin !== undefined && s.content === undefined && <details><summary>{t("What is sent to it")}</summary><pre className="command selectable">{s.stdin}</pre></details>}
          </li>
        );
      })}
    </ol>
  );
}

/** Yürüyen adımlar: biten, süren ya da takılan, bekleyen. */
export function Progress({ steps, at, failed }: { steps: Step[]; at: number; failed: boolean }) {
  return (
    <ol className="progress">
      {steps.map((s, i) => (
        <li key={s.id} className={i < at ? "done" : i === at ? (failed ? "failed" : "now") : ""} aria-current={i === at ? "step" : undefined}>
          {i < at ? <Check size={16} /> : i === at ? (failed ? <TriangleAlert size={16} /> : <Loader size={16} className="spin" />) : <i />}
          {s.title}
        </li>
      ))}
    </ol>
  );
}

export function AdviceNote({ advice }: { advice: Advice }) {
  const box = useRef<HTMLDivElement>(null);
  // Öneri, uzun formun görünmeyen bir yerine düşebiliyor.
  // Süslü ayraç şart: yeni WebView2 burada bir Promise döndürür, React onu temizlik işlevi sanıp çöker.
  useEffect(() => { box.current!.scrollIntoView({ block: "nearest" }); }, [advice]);
  return (
    <div ref={box} className="note advice">
      <div>
        {advice.cause && <p><b>{advice.cause}</b></p>}
        {advice.summary && <p>{advice.summary}</p>}
        {!advice.canRun && <p className="error">{t("The AI thinks this project cannot run on a server.")}</p>}
        {advice.questions.length > 0 && <><p>{t("Only you can answer or provide these:")}</p><ul>{advice.questions.map((q) => <li key={q}>{q}</li>)}</ul></>}
        {advice.env.length > 0 && <><p>{t("Values it expects in .env:")}</p><ul>{advice.env.map((e) => <li key={e.name}><code>{e.name}</code>{e.why && `: ${e.why}`}</li>)}</ul></>}
        <p className="muted">{t("This is a suggestion and it can be wrong. Nothing runs until you approve it.")}</p>
      </div>
    </div>
  );
}
