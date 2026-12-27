import { open } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, FolderKey, KeyRound, Languages, Server, ShieldAlert, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SessionState } from "./App";
import { COLORS, hexOf } from "./colors";
import { api, asAppError, explain, type AppError, type AuthKind, type ConfigHost, type Profile } from "./ipc";
import { parseProbe } from "./lib/parse";
import { probe, q } from "./lib/shell";
import { LANGUAGES, lang, setLanguage, t } from "./i18n";

const blank = (): Profile => ({
  id: "", name: "", host: "", port: 22, user: "", auth: "password", keyPath: "", color: "petrol",
});

export function Connect(props: {
  onDraft(d: { name: string; color: string }): void;
  onConnected(s: SessionState): void;
  onBack?: () => void;
}) {
  const [saved, setSaved] = useState<Profile[]>([]);
  const [found, setFound] = useState<ConfigHost[]>([]);
  const [defaultKey, setDefaultKey] = useState("");
  const [form, setForm] = useState(blank);
  const [secret, setSecret] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const secretInput = useRef<HTMLInputElement>(null);
  const hostInput = useRef<HTMLInputElement>(null);

  const { onDraft } = props;
  useEffect(() => onDraft({ name: form.name || form.host, color: form.color }), [form.name, form.host, form.color, onDraft]);

  useEffect(() => {
    api.loadProfiles().then(setSaved, (e) => setError(asAppError(e)));
    api.sshDefaults().then((d) => {
      setFound(d.hosts);
      setDefaultKey(d.defaultKey);
    }, () => {});
  }, []);

  const set = (patch: Partial<Profile>) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
  };

  const pick = (p: Profile) => {
    setForm(p);
    setSecret("");
    setError(null);
    requestAnimationFrame(() => (p.user ? secretInput : hostInput).current?.focus());
  };

  const pickFound = (h: ConfigHost) =>
    pick({
      ...blank(), name: h.alias, host: h.host, port: h.port, user: h.user,
      auth: h.keyPath || defaultKey ? "key" : "password", keyPath: h.keyPath || defaultKey,
    });

  const chooseAuth = (auth: AuthKind) => {
    set({ auth, keyPath: auth === "key" ? form.keyPath || defaultKey : form.keyPath });
    setSecret("");
  };

  const forget = async (p: Profile) => {
    const rest = saved.filter((s) => s.id !== p.id);
    await api.saveProfiles(rest);
    setSaved(rest);
    if (form.id === p.id) setForm(blank());
  };

  const connect = async (acceptFingerprint: string | null) => {
    setBusy(true);
    setError(null);
    const p = { ...form, host: form.host.trim(), user: form.user.trim(), name: form.name.trim() };
    let id: number | null = null;
    try {
      id = await api.connect({
        host: p.host, port: p.port, user: p.user, acceptFingerprint,
        auth:
          p.auth === "password" ? { type: "password", password: secret }
          : p.auth === "key" ? { type: "key", path: p.keyPath, passphrase: secret || null }
          : { type: "agent" },
      });
      const r = await api.exec(id, probe(), false);
      const info = parseProbe(r.stdout);
      const profile = { ...p, id: p.id || crypto.randomUUID() };
      if (keep || p.id) {
        const at = saved.findIndex((s) => s.id === profile.id);
        await api.saveProfiles(at < 0 ? [...saved, profile] : saved.with(at, profile));
      }
      props.onConnected({ id, info, profile, color: profile.color, online: true });
    } catch (e) {
      if (id !== null) void api.disconnect(id);
      setError(asAppError(e));
      setBusy(false);
      if (["auth", "passphraseNeeded"].includes(asAppError(e).kind)) requestAnimationFrame(() => secretInput.current?.select());
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) void connect(null);
  };

  const fresh = found.filter((h) => !saved.some((s) => s.host === h.host && s.port === h.port && (!h.user || s.user === h.user)));

  return (
    <main className="connect">
      <section className="connect-list" aria-label={t("Servers")}>
        {props.onBack && (
          <button className="btn quiet" onClick={props.onBack}><ArrowLeft size={16} /> {t("Back to desktop")}</button>
        )}
        <h1>{t("Servers")}</h1>
        {saved.length === 0 && fresh.length === 0 && (
          <p className="muted">{t("No saved servers yet. Fill in the details and connect; next time it appears here.")}</p>
        )}
        <ul>
          {saved.map((p) => (
            <li key={p.id}>
              <button className={`server plate ${form.id === p.id ? "on" : ""}`} style={{ background: hexOf(p.color) }} onClick={() => pick(p)}>
                <span><b>{p.name || p.host}</b><small>{p.user}@{p.host}{p.port !== 22 && `:${p.port}`}</small></span>
              </button>
              <button className="icon-btn" title={t("Remove from list")} aria-label={t("Remove server {0} from the list", p.name || p.host)} onClick={() => void forget(p)}>
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
        {fresh.length > 0 && (
          <>
            <h2>{t("Found in your SSH config")}</h2>
            <ul>
              {fresh.map((h) => (
                <li key={h.alias}>
                  <button className="server" disabled={h.proxied} onClick={() => pickFound(h)}>
                    <Server size={16} />
                    <span>
                      <b>{h.alias}</b>
                      <small>{h.proxied ? t("Needs a jump host, not supported yet") : `${h.user ? `${h.user}@` : ""}${h.host}`}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {/* Dil değişince sayfa yenilenir; açık oturum varken bu, pencereleri kapatırdı. */}
        {!props.onBack && (
          <label className="lang">
            <Languages size={16} />
            <select aria-label={t("Language")} value={lang} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        )}
      </section>

      <form className="connect-form" aria-busy={busy} onSubmit={submit}>
        <h2>{form.id ? form.name || form.host : t("New connection")}</h2>
        <div className="row">
          <label className="grow">{t("Server address")}
            <input ref={hostInput} required autoFocus spellCheck={false} placeholder="192.168.1.10" value={form.host} onChange={(e) => set({ host: e.target.value })} />
          </label>
          <label className="port">{t("Port")}
            <input required type="number" min={1} max={65535} value={form.port} onChange={(e) => set({ port: Number(e.target.value) })} />
          </label>
        </div>
        <div className="row">
          <label className="grow">{t("Username")}
            <input required spellCheck={false} placeholder="ubuntu" value={form.user} onChange={(e) => set({ user: e.target.value })} />
          </label>
          <label className="grow">{t("Display name")}
            <input placeholder={form.host || t("Optional")} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
        </div>

        <fieldset className="segments">
          <legend>{t("Sign-in method")}</legend>
          {([["password", t("Password")], ["key", t("Key file")], ["agent", t("SSH agent")]] as const).map(([id, text]) => (
            <label key={id}><input type="radio" name="auth" checked={form.auth === id} onChange={() => chooseAuth(id)} /><span>{text}</span></label>
          ))}
        </fieldset>

        {form.auth === "password" && (
          <label>{t("Password")}
            <input ref={secretInput} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <small>{t("Not saved. You are asked each time you connect.")}</small>
          </label>
        )}
        {form.auth === "key" && (
          <>
            <label>{t("Private key")}
              <span className="with-btn">
                <input required spellCheck={false} value={form.keyPath} onChange={(e) => set({ keyPath: e.target.value })} />
                <button type="button" className="btn" onClick={async () => {
                  const f = await open({ title: t("Choose the private key") });
                  if (f) set({ keyPath: f });
                }}><FolderKey size={16} /> {t("Choose")}</button>
              </span>
            </label>
            <label>{t("Key passphrase")}
              <input ref={secretInput} type="password" placeholder={t("Leave empty if there is none")} value={secret} onChange={(e) => setSecret(e.target.value)} />
            </label>
          </>
        )}
        {form.auth === "agent" && (
          <p className="muted"><KeyRound size={15} /> {t("The keys in the Windows SSH agent will be tried.")}</p>
        )}

        <fieldset className="swatches">
          <legend>{t("Desktop color")}</legend>
          {/* Özel renk Görünüm penceresinde seçilir; burada yalnızca durur ki sunucuya dokununca kaybolmasın. */}
          {[...COLORS, ...(form.color.startsWith("#") ? [{ id: form.color, name: t("Custom color"), hex: hexOf(form.color) }] : [])].map((c) => (
            <label key={c.id} title={c.name}>
              <input type="radio" name="color" aria-label={c.name} checked={form.color === c.id} onChange={() => set({ color: c.id })} />
              <span style={{ background: c.hex }} />
            </label>
          ))}
        </fieldset>

        {error && <Problem error={error} host={form.host} port={form.port} busy={busy} onAccept={(f) => void connect(f)} />}

        <footer>
          {!form.id && (
            <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> {t("Add server to the list")}</label>
          )}
          <button className="btn primary" disabled={busy}>{busy ? t("Connecting…") : t("Connect")}</button>
        </footer>
      </form>
    </main>
  );
}

function Problem(p: { error: AppError; host: string; port: number; busy: boolean; onAccept(fingerprint: string): void }) {
  const { error } = p;
  if (error.kind === "unknownHost")
    return (
      <div className="note" role="alert">
        <ShieldAlert size={18} />
        <div>
          <b>{t("This is your first connection to this server")}</b>
          <p>{t("Continue if the fingerprint matches the server's. You are not asked again.")}</p>
          <code className="selectable">{error.fingerprint}</code>
          <button type="button" className="btn" disabled={p.busy} onClick={() => p.onAccept(error.fingerprint)}>{t("Accept the fingerprint and connect")}</button>
        </div>
      </div>
    );
  if (error.kind === "hostKeyChanged")
    return (
      <div className="note danger" role="alert">
        <TriangleAlert size={18} />
        <div>
          <b>{t("The server's identity changed, so TerDesk did not connect")}</b>
          <p>{t("This is expected if the server was reinstalled. If not, someone may be intercepting the connection. If you made the change, delete the old record with this command and try again:")}</p>
          <code className="selectable">ssh-keygen -R {q(p.port === 22 ? p.host : `[${p.host}]:${p.port}`)}</code>
          <p>{t("Received fingerprint:")} <code className="selectable">{error.fingerprint}</code></p>
        </div>
      </div>
    );
  return (
    <div className="note danger" role="alert"><TriangleAlert size={18} /><div>{explain(error)}</div></div>
  );
}
