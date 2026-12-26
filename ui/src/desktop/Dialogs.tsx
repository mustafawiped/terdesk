import { ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AskOptions, ConfirmOptions } from "../desk";
import { explain } from "../ipc";
import { t } from "../i18n";

export type DialogRequest = { id: string } & (
  | { kind: "confirm"; o: ConfirmOptions; done(ok: boolean): void }
  | { kind: "ask"; o: AskOptions; done(value: string | null): void }
  | { kind: "sudo"; user: string; submit(password: string): Promise<void>; done(ok: boolean): void }
);

export function Dialogs({ requests }: { requests: DialogRequest[] }) {
  const r = requests[0];
  if (!r) return null;
  if (r.kind === "confirm") return <Confirm key={r.id} {...r} />;
  if (r.kind === "ask") return <Ask key={r.id} {...r} />;
  return <Sudo key={r.id} {...r} />;
}

function Box(p: { title: string; onCancel(): void; onSubmit(): void; children: ReactNode; actions: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current!.showModal(), []);
  return (
    <dialog ref={ref} aria-label={p.title} onCancel={(e) => { e.preventDefault(); p.onCancel(); }}>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); p.onSubmit(); }}>
        <h2>{p.title}</h2>
        {p.children}
        <footer>
          <button type="button" className="btn" onClick={p.onCancel}>{t("Cancel")}</button>
          {p.actions}
        </footer>
      </form>
    </dialog>
  );
}

function Confirm({ o, done }: Extract<DialogRequest, { kind: "confirm" }>) {
  const [typed, setTyped] = useState("");
  const locked = o.typed !== undefined && typed !== o.typed;
  // Yazılacak ad kalın görünsün diye cümle ondan bölünür.
  const [before, after] = t("Type {0} to confirm", "\0").split("\0");
  return (
    <Box
      title={o.title} onCancel={() => done(false)} onSubmit={() => !locked && done(true)}
      actions={<button className={`btn ${o.danger ? "danger" : "primary"}`} disabled={locked} autoFocus={!o.danger}>{o.action}</button>}
    >
      {o.body && <p>{o.body}</p>}
      {o.command && <pre className="command selectable"><b>{o.sudo ? "#" : "$"}</b> {o.sudo && "sudo "}{o.command}</pre>}
      {o.typed !== undefined && (
        <label>{before}<b>{o.typed}</b>{after}
          <input autoFocus spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
      )}
    </Box>
  );
}

function Ask({ o, done }: Extract<DialogRequest, { kind: "ask" }>) {
  const [value, setValue] = useState(o.value ?? "");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Uzantı değil, dosyanın adı seçili gelsin.
    const dot = (o.value ?? "").lastIndexOf(".");
    input.current!.focus();
    input.current!.setSelectionRange(0, dot > 0 ? dot : (o.value ?? "").length);
  }, [o.value]);
  const submit = () => {
    const problem = o.validate?.(value) ?? null;
    if (problem) setError(problem);
    else done(value);
  };
  return (
    <Box title={o.title} onCancel={() => done(null)} onSubmit={submit} actions={<button className="btn primary">{o.action}</button>}>
      <label>{o.label}
        <input ref={input} spellCheck={false} value={value} onChange={(e) => { setValue(e.target.value); setError(null); }} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
    </Box>
  );
}

function Sudo({ user, submit, done }: Extract<DialogRequest, { kind: "sudo" }>) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await submit(password);
      done(true);
    } catch (e) {
      setError(explain(e));
      setBusy(false);
      input.current!.select();
    }
  };
  return (
    <Box
      title={t("Administrator rights needed")} onCancel={() => done(false)} onSubmit={() => void go()}
      actions={<button className="btn primary" disabled={busy}><ShieldCheck size={16} /> {busy ? t("Checking…") : t("Allow")}</button>}
    >
      <label>{t("sudo password for {0}", user)}
        <input ref={input} autoFocus type="password" value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} />
      </label>
      {error ? <p className="error" role="alert">{error}</p> : <p className="muted">{t("Kept in memory until you disconnect, never written to disk.")}</p>}
    </Box>
  );
}
