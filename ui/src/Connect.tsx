import { open } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, FolderKey, KeyRound, Server, ShieldAlert, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SessionState } from "./App";
import { COLORS, hexOf } from "./colors";
import { api, asAppError, explain, type AppError, type AuthKind, type ConfigHost, type Profile } from "./ipc";
import { parseProbe } from "./lib/parse";
import { probe, q } from "./lib/shell";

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
      props.onConnected({ id, info, profile, online: true });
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
      <section className="connect-list" aria-label="Sunucular">
        {props.onBack && (
          <button className="btn quiet" onClick={props.onBack}><ArrowLeft size={16} /> Masaüstüne dön</button>
        )}
        <h1>Sunucular</h1>
        {saved.length === 0 && fresh.length === 0 && (
          <p className="muted">Henüz kayıtlı sunucu yok. Bilgileri yanda doldurup bağlan, sonraki sefer burada görünür.</p>
        )}
        <ul>
          {saved.map((p) => (
            <li key={p.id}>
              <button className={`server ${form.id === p.id ? "on" : ""}`} onClick={() => pick(p)}>
                <i style={{ background: hexOf(p.color) }} />
                <span><b>{p.name || p.host}</b><small>{p.user}@{p.host}{p.port !== 22 && `:${p.port}`}</small></span>
              </button>
              <button className="icon-btn" title="Listeden kaldır" aria-label={`${p.name || p.host} sunucusunu listeden kaldır`} onClick={() => void forget(p)}>
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
        {fresh.length > 0 && (
          <>
            <h2>SSH ayarlarında bulunanlar</h2>
            <ul>
              {fresh.map((h) => (
                <li key={h.alias}>
                  <button className="server" disabled={h.proxied} onClick={() => pickFound(h)}>
                    <Server size={16} />
                    <span>
                      <b>{h.alias}</b>
                      <small>{h.proxied ? "Ara sunucu istiyor, henüz desteklenmiyor" : `${h.user ? `${h.user}@` : ""}${h.host}`}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <form className="connect-form" onSubmit={submit}>
        <h2>{form.id ? form.name || form.host : "Yeni bağlantı"}</h2>
        <div className="row">
          <label className="grow">Sunucu adresi
            <input ref={hostInput} required autoFocus spellCheck={false} placeholder="192.168.1.10" value={form.host} onChange={(e) => set({ host: e.target.value })} />
          </label>
          <label className="port">Port
            <input required type="number" min={1} max={65535} value={form.port} onChange={(e) => set({ port: Number(e.target.value) })} />
          </label>
        </div>
        <div className="row">
          <label className="grow">Kullanıcı
            <input required spellCheck={false} placeholder="ubuntu" value={form.user} onChange={(e) => set({ user: e.target.value })} />
          </label>
          <label className="grow">Görünen ad
            <input placeholder={form.host || "İsteğe bağlı"} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
        </div>

        <fieldset className="segments">
          <legend>Giriş yöntemi</legend>
          {([["password", "Parola"], ["key", "Anahtar dosyası"], ["agent", "SSH agent"]] as const).map(([id, text]) => (
            <label key={id}><input type="radio" name="auth" checked={form.auth === id} onChange={() => chooseAuth(id)} /><span>{text}</span></label>
          ))}
        </fieldset>

        {form.auth === "password" && (
          <label>Parola
            <input ref={secretInput} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <small>Kaydedilmez, her bağlantıda sorulur.</small>
          </label>
        )}
        {form.auth === "key" && (
          <>
            <label>Özel anahtar
              <span className="with-btn">
                <input required spellCheck={false} value={form.keyPath} onChange={(e) => set({ keyPath: e.target.value })} />
                <button type="button" className="btn" onClick={async () => {
                  const f = await open({ title: "Özel anahtarı seç" });
                  if (f) set({ keyPath: f });
                }}><FolderKey size={16} /> Seç</button>
              </span>
            </label>
            <label>Anahtar parolası
              <input ref={secretInput} type="password" placeholder="Yoksa boş bırak" value={secret} onChange={(e) => setSecret(e.target.value)} />
            </label>
          </>
        )}
        {form.auth === "agent" && (
          <p className="muted"><KeyRound size={15} /> Windows SSH agent içindeki anahtarlar denenecek.</p>
        )}

        <fieldset className="swatches">
          <legend>Masaüstü rengi</legend>
          {COLORS.map((c) => (
            <label key={c.id} title={c.name}>
              <input type="radio" name="color" aria-label={c.name} checked={form.color === c.id} onChange={() => set({ color: c.id })} />
              <span style={{ background: c.hex }} />
            </label>
          ))}
        </fieldset>

        {error && <Problem error={error} host={form.host} port={form.port} busy={busy} onAccept={(f) => void connect(f)} />}

        <footer>
          {!form.id && (
            <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Sunucuyu listeye ekle</label>
          )}
          <button className="btn primary" disabled={busy}>{busy ? "Bağlanıyor…" : "Bağlan"}</button>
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
          <b>Bu sunucuya ilk kez bağlanıyorsun</b>
          <p>Parmak izi sunucununkiyle aynıysa devam et. Bir daha sorulmaz.</p>
          <code className="selectable">{error.fingerprint}</code>
          <button type="button" className="btn" disabled={p.busy} onClick={() => p.onAccept(error.fingerprint)}>Parmak izini onayla ve bağlan</button>
        </div>
      </div>
    );
  if (error.kind === "hostKeyChanged")
    return (
      <div className="note danger" role="alert">
        <TriangleAlert size={18} />
        <div>
          <b>Sunucunun kimliği değişmiş, bağlanılmadı</b>
          <p>Sunucu yeniden kurulduysa bu beklenen bir şey. Kurulmadıysa araya biri girmiş olabilir. Değişikliği sen yaptıysan eski kaydı şu komutla sil, sonra yeniden dene:</p>
          <code className="selectable">ssh-keygen -R {q(p.port === 22 ? p.host : `[${p.host}]:${p.port}`)}</code>
          <p>Gelen parmak izi: <code className="selectable">{error.fingerprint}</code></p>
        </div>
      </div>
    );
  return (
    <div className="note danger" role="alert"><TriangleAlert size={18} /><div>{explain(error)}</div></div>
  );
}
