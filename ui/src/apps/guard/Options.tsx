import { Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { must, useDesk, useWin } from "../../desk";
import type { Guard, Report, Target } from "../../lib/guard";
import type { Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { lang, t } from "../../i18n";
import { Steps } from "../projects/Form";
import { Requests } from "./Requests";
import { configStep, installSteps } from "./steps";
import { Telegram } from "./Telegram";

const clock = (h: number) => `${String(h).padStart(2, "0")}:00`;

function Row({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <section className="look-row"><div><h3>{title}</h3><small>{note}</small></div><div className="look-set">{children}</div></section>;
}

function Choices({ value: c, targets, onChange }: { value: sh.GuardConfig; targets: Target[]; onChange(c: sh.GuardConfig): void }) {
  const id = useId();
  const known = new Set(targets.map((x) => x.id));
  // Şu an durmuş kapsayıcı raporda yoktur ama dışarıda bırakıldığı unutulmamalı.
  const rows = [...targets.map((x) => ({ id: x.id, name: x.name, detail: x.detail })), ...c.skip.filter((s) => !known.has(s)).map((s) => ({ id: s, name: s.replace(/^\w+:/, ""), detail: t("not running now") }))];
  return (
    <>
      <Row title={t("When")} note={t("The server's own clock. A container that is upgraded is down for a few seconds, so pick a quiet hour.")}>
        <select aria-label={t("When")} value={c.hour} onChange={(e) => onChange({ ...c, hour: Number(e.target.value) })}>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{clock(h)}</option>)}
        </select>
      </Row>
      <Row title={t("Which holes")} note={t("The others are still listed here.")}>
        <div className="segments" role="radiogroup" aria-label={t("Which holes")}>
          {([["all", t("All that have a fix")], ["high", t("High and critical only")]] as const).map(([v, text]) => (
            <label key={v}><input type="radio" name={id} checked={c.level === v} onChange={() => onChange({ ...c, level: v })} /><span>{text}</span></label>
          ))}
        </div>
      </Row>
      {rows.length > 0 && (
        <Row title={t("What it may change")} note={t("Turn off the ones you want to upgrade yourself. They are still checked.")}>
          <div className="guard-may">
            {rows.map((x) => (
              <label key={x.id} className="check">
                <input type="checkbox" checked={!c.skip.includes(x.id)} onChange={(e) => onChange({ ...c, skip: e.target.checked ? c.skip.filter((s) => s !== x.id) : [...c.skip, x.id] })} />
                <span><b>{x.name}</b> <small>{x.detail}</small></span>
              </label>
            ))}
          </div>
        </Row>
      )}
    </>
  );
}

/** Kurulumun izni bir kez burada alınır; sonrasında görev sormadan çalışır. O yüzden ne yapabileceği açıkça yazılır. */
export function Setup({ report, onClose, onRun }: { report: Report | null; onClose(): void; onRun(steps: Step[]): Promise<void> }) {
  const desk = useDesk();
  const [c, setC] = useState<sh.GuardConfig>({ on: true, hour: 4, level: "all", skip: [], lang });
  const steps = installSteps(c, desk.info.user);
  return (
    <div className="wizard">
      <div className="wizard-body guard-setup">
        <h3>{t("Close holes automatically")}</h3>
        <p>{t("You approve this once. From then on it works without asking, even when your computer is off, and tells you afterwards.")}</p>
        <div className="guard-deal">
          <div><h4>{t("It will")}</h4><ul>
            <li>{t("install Ubuntu's security updates and restart the services that use them")}</li>
            <li>{t("upgrade official PostgreSQL containers within the same major version, after a full backup")}</li>
            <li>{t("upgrade Next.js within the same major version and build it again, if the source is on this server")}</li>
            <li>{t("change the version in compose.yaml or package.json when it has to")}</li>
            <li>{t("go back to the old version if the new one does not answer")}</li>
          </ul></div>
          <div><h4>{t("It will not")}</h4><ul>
            <li>{t("restart the server")}</li>
            <li>{t("move to a new major version")}</li>
            <li>{t("touch anything you leave out below")}</li>
            <li>{t("delete a database or its volume")}</li>
          </ul></div>
        </div>
        <Choices value={c} targets={report?.targets ?? []} onChange={setC} />
        <h4>{t("What is put on the server now")}</h4>
        <Steps steps={steps} />
      </div>
      <footer>
        <button className="btn quiet" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn primary" onClick={() => void onRun(steps)}>{t("Approve, set up and run now")}</button>
      </footer>
    </div>
  );
}

export function Options({ state, config, targets, busy, attempt, onChange }: {
  state: Guard; config: sh.GuardConfig; targets: Target[]; busy: boolean; attempt(work: () => Promise<unknown>): Promise<void>; onChange(): Promise<void>;
}) {
  const desk = useDesk();
  const win = useWin();
  const [draft, setDraft] = useState(config);
  const changed = JSON.stringify(draft) !== JSON.stringify(config);

  const save = (next: sh.GuardConfig) =>
    attempt(async () => {
      const command = configStep({ ...next, lang }, desk.info.user).command + (next.hour === config.hour ? "" : ` && ${sh.guardUnits(next.hour)}`);
      must(await win.run(command, { sudo: true }));
      desk.toast(t("Saved"));
    });
  const flip = async () => {
    const on = !config.on;
    const next = { ...config, on, lang };
    const ok = await desk.confirm({
      title: on ? t("Close holes automatically?") : t("Stop closing holes automatically?"),
      body: on ? t("From the next run on, fixes are installed without asking.") : t("The server is still checked every night and you still hear about holes, but nothing is changed."),
      command: sh.guardConfig(next, desk.info.user), sudo: true, action: on ? t("Turn on") : t("Turn off"), danger: !on,
    });
    if (ok) { setDraft((d) => ({ ...d, on })); await save(next); }
  };
  const remove = async () => {
    const ok = await desk.confirm({
      title: t("Remove the security check from the server?"),
      body: t("The nightly check, its settings and the Telegram key are deleted. Database backups in {0} stay.", `${sh.GUARD.state}/yedek`),
      command: sh.guardRemove(), sudo: true, action: t("Remove"), danger: true,
    });
    if (ok) await attempt(async () => void must(await win.run(sh.guardRemove(), { sudo: true, timeout: 600 })));
  };

  return (
    <div className="look-list guard-options">
      <Row title={t("Close automatically")} note={t("When this is off, the server is only checked and you are told.")}>
        <label className="check"><input type="checkbox" checked={config.on} disabled={busy} onChange={() => void flip()} /> {config.on ? t("On") : t("Off")}</label>
      </Row>
      <Row title={t("Messages on your phone")} note={t("You get one when something was closed, went wrong or needs you, and a short summary once a week.")}>
        <Telegram key={state.telegram?.bot ?? ""} now={state.telegram} onChange={onChange} />
      </Row>
      {state.telegram?.ok && (
        <Row title={t("Requests from Telegram")} note={t("Write to the bot from your phone: ask for a report, or give the server work to do.")}>
          <Requests now={state.bot} busy={busy} attempt={attempt} />
        </Row>
      )}
      <Choices value={draft} targets={targets} onChange={setDraft} />
      {changed && <div className="guard-save"><button className="btn" onClick={() => setDraft(config)}>{t("Cancel")}</button><button className="btn primary" disabled={busy} onClick={() => void save(draft)}>{t("Save")}</button></div>}
      <Row title={t("Remove")} note={t("Everything it put on the server is taken away.")}>
        <button className="btn" disabled={busy} onClick={() => void remove()}><Trash2 size={15} /> {t("Remove the security check")}</button>
      </Row>
    </div>
  );
}
