import { ArrowLeft, ArrowRight, Minus, PinOff, Plus, RotateCcw, Undo2 } from "lucide-react";
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AppIcon } from "../../AppIcon";
import { COLORS, hexOf, MAX_CHROMA, tone, toneOf } from "../../colors";
import { useDesk, WallContext, type AppId } from "../../desk";
import { api, explain } from "../../ipc";
import { calm, still } from "../../motion";
import { arrange, DEFAULTS, setPrefs, TERMINAL_TEXT, usePrefs, zoom, type Prefs } from "../../prefs";
import { t } from "../../i18n";
import { APPS, pinnedApps } from "../registry";
import { Mini, moveBy } from "./Mini";

const HUES = Array.from({ length: 13 }, (_, i) => i * 30);

export function Settings() {
  const desk = useDesk();
  const look = usePrefs();
  const { on, off } = arrange(pinnedApps(desk.info), look);
  const [choice, setChoice] = useState<AppId>("files");
  const picked = on.includes(choice) ? choice : (on[0] ?? null);
  const [before, setBefore] = useState<Prefs | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const change = (patch: Partial<Prefs>) => {
    setBefore(null);
    setPrefs(patch);
  };
  const setText = async (text: Prefs["text"]) => {
    try {
      await zoom(text);
      change({ text });
    } catch (e) {
      desk.toast(explain(e), "error");
    }
  };
  const setTheme = (theme: Prefs["theme"]) => {
    if (calm()) change({ theme });
    else document.startViewTransition(() => change({ theme }));
  };
  const swap = async (next: Prefs, back: Prefs | null) => {
    if (next.text !== look.text) await zoom(next.text).catch((e: unknown) => desk.toast(explain(e), "error"));
    setPrefs(next);
    setBefore(back);
  };
  const takeOff = (app: AppId) => {
    const i = on.indexOf(app);
    setChoice(on[i + 1] ?? on[i - 1] ?? app);
    change({ off: [...look.off, app] });
  };

  return (
    <div className="look" ref={body}>
      <Mini on={on} picked={picked} onPick={setChoice} body={body} />
      <div className="look-list">
        <Row title={t("Taskbar")} note={t("Drag an icon in the picture above, or select it and move it with these buttons.")}>
          {picked && (
            <div className="look-pick">
              <span aria-live="polite"><b>{APPS[picked].name}</b><small>{t("Place {0} of {1}", on.indexOf(picked) + 1, on.length)}</small></span>
              <button className="btn" disabled={picked === on[0]} title={t("Move left")} aria-label={t("Move {0} left", APPS[picked].name)} onClick={() => moveBy(on, picked, -1)}><ArrowLeft size={16} /></button>
              <button className="btn" disabled={picked === on.at(-1)} title={t("Move right")} aria-label={t("Move {0} right", APPS[picked].name)} onClick={() => moveBy(on, picked, 1)}><ArrowRight size={16} /></button>
              <button className="btn" onClick={() => takeOff(picked)}><PinOff size={15} /> {t("Take off")}</button>
            </div>
          )}
          {off.length > 0 && (
            <div className="look-off">
              <small>{t("These open from the three dots on the taskbar. Click one to put it back.")}</small>
              {off.map((app) => (
                <button key={app} className="btn" aria-label={t("Put {0} back on the taskbar", APPS[app].name)}
                  onClick={() => { setChoice(app); change({ off: look.off.filter((a) => a !== app) }); }}>
                  <AppIcon app={app} size={20} /> {APPS[app].name}
                </button>
              ))}
            </div>
          )}
          <label className="check"><input type="checkbox" checked={look.labels} onChange={(e) => change({ labels: e.target.checked })} /> {t("Write the names of open apps")}</label>
          <label className="check"><input type="checkbox" checked={look.gauges} onChange={(e) => change({ gauges: e.target.checked })} /> {t("Show processor, memory and disk")}</label>
        </Row>

        <WallRow />

        <Row title={t("Theme")} note={t("Windows, menus and the taskbar turn light or dark.")}>
          <Choice name={t("Theme")} value={look.theme} onChange={setTheme} of={[["system", t("Same as Windows")], ["light", t("Light")], ["dark", t("Dark")]]} />
        </Row>

        <Row title={t("Text size")} note={t("Icons and windows grow along with the text.")}>
          <Choice name={t("Text size")} value={look.text} onChange={(v) => void setText(v)}
            of={[["small", t("Small")], ["normal", t("Normal")], ["large", t("Large")], ["largest", t("Largest")]]} />
        </Row>

        <Row title={t("Terminal text")} note={t("Only the text inside terminal windows.")}>
          <div className="look-step" role="group" aria-label={t("Terminal text")}>
            <button className="btn" aria-label={t("Make the terminal text smaller")} title={t("Make the terminal text smaller")} disabled={look.terminalText <= TERMINAL_TEXT.min} onClick={() => change({ terminalText: look.terminalText - 1 })}><Minus size={15} /></button>
            <output>{look.terminalText}</output>
            <button className="btn" aria-label={t("Make the terminal text larger")} title={t("Make the terminal text larger")} disabled={look.terminalText >= TERMINAL_TEXT.max} onClick={() => change({ terminalText: look.terminalText + 1 })}><Plus size={15} /></button>
            <code style={{ fontSize: look.terminalText }}>$ ls -l</code>
          </div>
        </Row>

        <Row title={t("Motion")} note={
          still() ? t("Animations are turned off in Windows, so TerDesk stays still whatever you pick here.")
          : look.motion === "full" ? t("Windows come out of their icons and lists slide into place.")
          : look.motion === "less" ? t("Nothing travels across the screen, only colors change softly.")
          : t("Everything changes at once.")
        }>
          <Choice name={t("Motion")} value={look.motion} onChange={(motion) => change({ motion })} of={[["full", t("Full")], ["less", t("Less")], ["off", t("Off")]]} />
        </Row>

        <div className="look-reset">
          {before
            ? <button className="btn" onClick={() => void swap(before, null)}><Undo2 size={15} /> {t("Undo the reset")}</button>
            : <button className="btn" onClick={() => void swap(DEFAULTS, look)}><RotateCcw size={15} /> {t("Reset to how it was at first")}</button>}
          <small>{t("The server's color is not reset.")}</small>
        </div>
      </div>
    </div>
  );
}

/** Rengin sahibi sunucudur: bu bilgisayardaki tercihlere değil, sunucu kaydına yazılır. */
function WallRow() {
  const desk = useDesk();
  const { color, setColor } = useContext(WallContext);
  const [listed, setListed] = useState(true);
  const own = color.startsWith("#");
  const [mix, setMix] = useState(() => toneOf(hexOf(color)));
  const custom = own ? hexOf(color) : tone(mix.hue, mix.chroma);
  const { id } = desk.profile;
  useEffect(() => {
    api.loadProfiles().then((all) => setListed(all.some((p) => p.id === id)), () => {});
  }, [id]);

  const timer = useRef(0);
  const pick = (next: string) => {
    setColor(next);
    clearTimeout(timer.current);
    // Sürgü çekilirken her adım diske yazılmasın.
    timer.current = window.setTimeout(async () => {
      try {
        const all = await api.loadProfiles();
        if (all.some((p) => p.id === id)) await api.saveProfiles(all.map((p) => (p.id === id ? { ...p, color: next } : p)));
      } catch (e) {
        desk.toast(explain(e), "error");
      }
    }, 300);
  };
  const blend = (next: typeof mix) => {
    setMix(next);
    pick(tone(next.hue, next.chroma));
  };
  const track = (stops: string[]) => ({ background: `linear-gradient(90deg, ${stops.join(", ")})` });

  return (
    <Row title={t("Color of {0}", desk.info.hostname)} note={listed ? t("Every server keeps its own color, so you always see which one you are on.") : t("This server is not in your list, so its color lasts until you disconnect.")}>
      <div className="swatches" role="radiogroup" aria-label={t("Desktop color")}>
        {[...COLORS, { id: "", name: t("Custom color"), hex: custom }].map((c) => (
          <label key={c.id} title={c.name}>
            <input type="radio" name="wall" aria-label={c.name} checked={c.id ? color === c.id : own}
              onChange={() => {
                if (!c.id) return pick(custom);
                setMix(toneOf(c.hex));
                pick(c.id);
              }} />
            <span style={{ background: c.hex }}>{!c.id && <Plus size={16} />}</span>
          </label>
        ))}
      </div>
      {own && (
        <div className="look-mix">
          <label>{t("Hue")}<input type="range" min={0} max={360} value={Math.round(mix.hue)} style={track(HUES.map((h) => tone(h, Math.max(.05, mix.chroma))))} onChange={(e) => blend({ ...mix, hue: Number(e.target.value) })} /></label>
          <label>{t("Vividness")}<input type="range" min={0} max={MAX_CHROMA} step={.005} value={mix.chroma} style={track([0, .5, 1].map((c) => tone(mix.hue, c * MAX_CHROMA)))} onChange={(e) => blend({ ...mix, chroma: Number(e.target.value) })} /></label>
        </div>
      )}
    </Row>
  );
}

function Row({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="look-row">
      <div><h3>{title}</h3><small>{note}</small></div>
      <div className="look-set">{children}</div>
    </section>
  );
}

function Choice<T extends string>(p: { name: string; value: T; of: [T, string][]; onChange(v: T): void }) {
  const id = useId();
  return (
    <div className="segments" role="radiogroup" aria-label={p.name}>
      {p.of.map(([v, text]) => (
        <label key={v}><input type="radio" name={id} checked={p.value === v} onChange={() => p.onChange(v)} /><span>{text}</span></label>
      ))}
    </div>
  );
}
