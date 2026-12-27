import { Sparkles } from "lucide-react";
import { useState } from "react";
import { askAi, connectAi, destination, forgetAi, pickModel, PROVIDERS, useAi } from "../../ai";
import { useBusy } from "../../desk";
import { api, explain, isCancelled } from "../../ipc";
import type { Prompt } from "../../lib/ai";
import { t } from "../../i18n";

/** Sağlayıcı seçimi ve anahtar. Anahtar alanı bağlanınca boşalır. */
export function AiConnect({ only }: { only?: string }) {
  const ai = useAi();
  const [provider, setProvider] = useState(PROVIDERS.find((p) => p.id === (only ?? ai.provider))!);
  const [url, setUrl] = useState(only && only !== ai.provider ? provider.url : ai.url);
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, during] = useBusy();
  const local = provider.kind === "ollama";

  const connect = () =>
    during(async () => {
      setError("");
      try {
        await connectAi(provider, url, key);
        setKey("");
      } catch (e) {
        setError(explain(e));
      }
    });

  return (
    <form className="ai-connect" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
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
        <button className="btn primary" disabled={busy || !url || (!key && !local && provider.id !== "other")}>{busy ? t("Checking…") : t("Connect")}</button>
      </div>
      {error ? <p className="error" role="alert">{error}</p>
        : <p className="muted">{local ? t("Runs on your own computer; nothing leaves it.") : t("Your own key; the provider bills you. It stays in memory until you close TerDesk and is never written to disk.")}</p>}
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
