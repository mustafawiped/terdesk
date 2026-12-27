import { LockKeyhole, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { askAi, autoConnects, connectAi, destination, forgetAi, pickModel, PROVIDERS, restoreAi, useAi } from "../../ai";
import { useBusy, useDesk } from "../../desk";
import { api, explain, isCancelled } from "../../ipc";
import type { Prompt } from "../../lib/ai";
import { t } from "../../i18n";

/** Sağlayıcı seçimi ve anahtar. Anahtar alanı bağlanınca boşalır. Saklanan bir anahtar varsa kendiliğinden bağlanılır. */
export function AiConnect({ only }: { only?: string }) {
  const ai = useAi();
  const desk = useDesk();
  const [provider, setProvider] = useState(PROVIDERS.find((p) => p.id === (only ?? ai.provider))!);
  const [url, setUrl] = useState(only && only !== ai.provider ? provider.url : ai.url);
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, during] = useBusy();
  const [remember, setRemember] = useState(true);
  const [saved, setSaved] = useState(false);
  const [opening, setOpening] = useState(false);
  const local = provider.kind === "ollama";

  const restore = useCallback(async () => {
    setOpening(true);
    setError("");
    try {
      await restoreAi(provider);
    } catch (e) {
      setError(explain(e));
    }
    setOpening(false);
  }, [provider]);
  useEffect(() => {
    let gone = false;
    setSaved(false);
    void api.aiSaved(provider.id).then((yes) => {
      if (gone) return;
      setSaved(yes);
      if (yes && autoConnects()) void restore();
    }, () => {});
    return () => { gone = true; };
  }, [provider, restore]);
  const drop = async () => {
    const ok = await desk.confirm({ title: t("Delete the saved key?"), body: t("It is deleted from this computer and cannot be brought back. The key itself stays valid; to cancel it, use the provider's own page."), action: t("Delete"), danger: true });
    if (!ok) return;
    try {
      await api.aiDeleteKey(provider.id);
      setSaved(false);
      setError("");
    } catch (e) {
      setError(explain(e));
    }
  };

  const connect = () =>
    during(async () => {
      setError("");
      try {
        const r = await connectAi(provider, url, key, remember);
        setKey("");
        if (r.notSaved) desk.toast(r.notSaved, "error");
        else if (r.onChip !== null) desk.toast(r.onChip ? t("The key was saved, locked to this computer's security chip.") : t("The key was saved, encrypted for your Windows account. This computer's security chip could not be used."));
      } catch (e) {
        setError(explain(e));
      }
    });

  return (
    <form className="ai-connect" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      {opening ? <p className="muted" role="status"><LockKeyhole size={15} /> {t("Connecting with the saved key…")}</p>
        : saved && (
          <div className="ai-saved">
            <span><LockKeyhole size={15} /> {t("A key for {0} is saved on this computer, encrypted.", provider.name)}</span>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void restore()}>{t("Use the saved key")}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => void drop()}>{t("Delete")}</button>
          </div>
        )}
      <div className="row">
        {!only && <label>{t("AI provider")}
          <select value={provider.id} onChange={(e) => {
            const p = PROVIDERS.find((x) => x.id === e.target.value)!;
            setProvider(p);
            setUrl(p.url);
            setKey("");
            setError("");
          }}>
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>}
        {(local || provider.id === "other") && (
          <label className="grow">{t("Address")}
            <input spellCheck={false} value={url} placeholder="https://…/v1" onChange={(e) => setUrl(e.target.value)} />
          </label>
        )}
        {!local && (
          <label className="grow">{t("API key")}
            <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => { setKey(e.target.value); setError(""); }} />
          </label>
        )}
        <button className="btn primary" disabled={busy || opening || !url || (!key && !local && provider.id !== "other")}>{busy ? t("Checking…") : t("Connect")}</button>
      </div>
      {!local && <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {t("Remember it on this computer, encrypted")}</label>}
      {error ? <p className="error" role="alert">{error}</p>
        : <p className="muted">{local ? t("Runs on your own computer; nothing leaves it.") : remember ? t("Your own key; the provider bills you. The saved copy opens only on this computer and only in your Windows account.") : t("Your own key; the provider bills you. It stays in memory until you close TerDesk and is never written to disk.")}</p>}
    </form>
  );
}

function sends(files: string[]): string {
  return files.length ? t("File names and the contents of these files: {0}.", files.join(", ")) : t("The project's commands, its state and the end of its log.");
}

/**
 * Bir soruyu, ne gönderileceğini göstererek sorar. `make` metni düğmeye basılınca ya da kullanıcı bakmak isteyince üretir;
 * gösterilen metin gönderilen metnin kendisidir.
 */
export function AiAsk(p: { action: string; make: () => Promise<Prompt> | Prompt; files?: string[]; disabled?: boolean; onAnswer(text: string): void }) {
  const ai = useAi();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  if (!ai.connected) return <AiConnect />;
  const where = destination(ai.url);

  const prepare = async () => {
    const made = await p.make();
    setPrompt(made);
    return made;
  };
  const ask = async () => {
    setAsking(true);
    setError("");
    try {
      p.onAnswer(await askAi(await prepare()));
    } catch (e) {
      if (!isCancelled(e)) setError(explain(e));
    } finally {
      setAsking(false);
    }
  };
  return (
    <div className="ai-ask">
      <div className="actions">
        {asking ? <button type="button" className="btn" onClick={() => void api.aiCancel()}>{t("Cancel")}</button>
          : <button type="button" className="btn primary" disabled={p.disabled} onClick={() => void ask()}><Sparkles size={15} /> {p.action}</button>}
        <select aria-label={t("Model")} value={ai.model} disabled={asking} onChange={(e) => pickModel(e.target.value)}>
          {ai.models.map((m) => <option key={m}>{m}</option>)}
        </select>
        <button type="button" className="link" disabled={asking} onClick={forgetAi}>{t("Disconnect AI")}</button>
      </div>
      <p className="muted">
        {asking && <b role="status">{t("Waiting for the AI…")} </b>}
        {where ? t("Goes to {0}:", where) : t("Stays on this computer:")} {sends(p.files ?? prompt?.files ?? [])} {t("Passwords, keys and .env values are taken out.")}
      </p>
      <details onToggle={(e) => e.currentTarget.open && !asking && void prepare().catch((x) => setError(explain(x)))}>
        <summary>{t("Show exactly what is sent")}</summary>
        <pre className="command selectable">{prompt ? `${prompt.system}\n\n${prompt.prompt}` : t("Preparing…")}</pre>
      </details>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
