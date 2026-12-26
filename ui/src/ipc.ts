import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type AuthKind = "password" | "key" | "agent";

export interface Profile {
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  auth: AuthKind;
  keyPath: string;
  color: string;
}

export interface ConfigHost {
  alias: string;
  host: string;
  port: number;
  user: string;
  keyPath: string;
  proxied: boolean;
}

export type Auth =
  | { type: "password"; password: string }
  | { type: "key"; path: string; passphrase: string | null }
  | { type: "agent" };

export interface ConnectParams {
  host: string;
  port: number;
  user: string;
  auth: Auth;
  acceptFingerprint: string | null;
}

export type AppError =
  | { kind: "unknownHost"; fingerprint: string; algorithm: string }
  | { kind: "hostKeyChanged"; fingerprint: string; line: number; file: string }
  | { kind: "auth" | "network" | "other"; message: string }
  | { kind: "passphraseNeeded" | "disconnected" | "sudoRequired" | "sudoWrong" | "timeout" | "cancelled" };

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  lossy: boolean;
}

export interface LocalFile {
  path: string;
  name: string;
  size: number;
  isDir: boolean;
}

export function asAppError(e: unknown): AppError {
  if (typeof e === "object" && e !== null && "kind" in e) return e as AppError;
  return { kind: "other", message: e instanceof Error ? e.message : String(e) };
}

/** Sunucudan gelen İngilizce hatanın anlaşılır karşılığı; tanınmayan metin olduğu gibi kalır. */
export function friendly(stderr: string): string {
  const text = stderr.trim();
  const known: [RegExp, string][] = [
    [/port is already allocated|address already in use/i, "Bu kapı sunucuda zaten kullanılıyor."],
    [/container name .* is already in use/i, "Bu adda bir kapsayıcı zaten var."],
    [/permission denied|operation not permitted|access denied|authentication is required/i, "Bu işlem için yetkin yok."],
    [/no space left on device/i, "Sunucunun diskinde yer kalmadı."],
    [/read-only file system/i, "Bu disk salt okunur."],
    [/no such file or directory/i, "Dosya ya da klasör artık orada değil."],
    [/file exists|cannot overwrite existing/i, "Bu adda bir dosya zaten var."],
    [/not a directory/i, "Bu bir klasör değil."],
    [/into itself|subdirectory of itself/i, "Bir klasör kendi içine konamaz."],
    [/directory not empty/i, "Klasör boş değil."],
  ];
  const hit = known.find(([re]) => re.test(text));
  return hit ? hit[1] : text;
}

export const isDenied = (stderr: string) => /permission denied|operation not permitted|access denied/i.test(stderr);

export function explain(e: unknown): string {
  const err = asAppError(e);
  switch (err.kind) {
    case "disconnected":
      return "Sunucuyla bağlantı koptu.";
    case "timeout":
      return "Sunucu zamanında yanıt vermedi.";
    case "sudoRequired":
      return "Bu işlem yönetici yetkisi istiyor.";
    case "sudoWrong":
      return "Parola yanlış ya da bu kullanıcının sudo yetkisi yok.";
    case "cancelled":
      return "İptal edildi.";
    case "passphraseNeeded":
      return "Bu anahtar parolayla korunuyor. Anahtar parolasını yaz.";
    case "unknownHost":
      return "Bu sunucunun kimliği henüz onaylanmadı.";
    case "hostKeyChanged":
      return "Sunucunun kimliği değişmiş.";
    case "network":
      return `Sunucuya ulaşılamadı: ${err.message}`;
    default:
      return friendly(err.message);
  }
}

export const isCancelled = (e: unknown) => asAppError(e).kind === "cancelled";

export const api = {
  loadProfiles: () => invoke<Profile[]>("load_profiles"),
  saveProfiles: (profiles: Profile[]) => invoke<void>("save_profiles", { profiles }),
  sshDefaults: () => invoke<{ hosts: ConfigHost[]; defaultKey: string }>("ssh_defaults"),
  connect: (params: ConnectParams) => invoke<number>("connect", { params }),
  reconnect: (session: number) => invoke<void>("reconnect", { session }),
  disconnect: (session: number) => invoke<void>("disconnect", { session }),
  exec: (session: number, command: string, sudo: boolean, stdin?: string, timeoutSecs?: number) =>
    invoke<ExecResult>("exec", { session, command, sudo, stdin: stdin ?? null, timeoutSecs: timeoutSecs ?? null }),
  sudoStatus: (session: number) => invoke<boolean>("sudo_status", { session }),
  sudoUnlock: (session: number, password: string) => invoke<void>("sudo_unlock", { session, password }),
  sudoLock: (session: number) => invoke<void>("sudo_lock", { session }),
  upload: (session: number, id: string, localPath: string, command: string, sudo: boolean) =>
    invoke<void>("upload", { session, id, localPath, command, sudo }),
  download: (session: number, id: string, localPath: string, command: string, sudo: boolean) =>
    invoke<void>("download", { session, id, localPath, command, sudo }),
  cancelTransfer: (id: string) => invoke<void>("cancel_transfer", { id }),
  localFileInfo: (paths: string[]) => invoke<LocalFile[]>("local_file_info", { paths }),
  ptyOpen: (
    session: number,
    cols: number,
    rows: number,
    command: string | null,
    on: { data(bytes: Uint8Array): void; exit(code: number | null): void },
  ) => {
    const output = new Channel<ArrayBuffer | { exit: number | null }>();
    output.onmessage = (m) => (m instanceof ArrayBuffer ? on.data(new Uint8Array(m)) : on.exit(m.exit));
    return invoke<number>("pty_open", { session, cols, rows, command, output });
  },
  ptyWrite: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  /** Bu kadar baytın ekrana işlendiğini bildirir; sunucudan okuma buna göre hızlanır ya da bekler. */
  ptyAck: (id: number, bytes: number) => invoke<void>("pty_ack", { id, bytes }),
  ptyClose: (id: number) => invoke<void>("pty_close", { id }),
};

export const onSessionClosed = (f: (session: number) => void) =>
  listen<number>("session-closed", (e) => f(e.payload));
export const onTransferProgress = (f: (id: string, done: number) => void) =>
  listen<{ id: string; done: number }>("transfer-progress", (e) => f(e.payload.id, e.payload.done));
export type DropEvent = { paths?: string[]; position?: { x: number; y: number } };
export const onFileDrag = (kind: "over" | "leave" | "drop", f: (e: DropEvent) => void) =>
  listen<DropEvent>(`tauri://drag-${kind}`, (e) => f(e.payload ?? {}));
