import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { fromBackend, t } from "./i18n";
import type { Folder } from "./lib/project";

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

export type AiKind = "anthropic" | "openai" | "ollama";
export interface AiConnected {
  url: string;
  models: string[];
  /** Saklandıysa güvenlik yongasıyla mı; saklanmadıysa null. */
  onChip: boolean | null;
  notSaved: string | null;
}

export function asAppError(e: unknown): AppError {
  if (typeof e === "object" && e !== null && "kind" in e) return e as AppError;
  return { kind: "other", message: e instanceof Error ? e.message : String(e) };
}

/** Sunucudan gelen hatanın anlaşılır karşılığı; tanınmayan metin olduğu gibi kalır. */
export function friendly(stderr: string): string {
  const text = stderr.trim();
  const known: [RegExp, string][] = [
    [/port is already allocated|address already in use/i, t("This port is already in use on the server.")],
    [/container name .* is already in use/i, t("A container with this name already exists.")],
    [/permission denied|operation not permitted|access denied|authentication is required/i, t("You do not have permission to do this.")],
    [/no space left on device/i, t("The server's disk is full.")],
    [/read-only file system/i, t("This disk is read-only.")],
    [/no such file or directory/i, t("The file or folder is no longer there.")],
    [/file exists|cannot overwrite existing/i, t("A file with this name already exists.")],
    [/not a directory/i, t("This is not a folder.")],
    [/into itself|subdirectory of itself/i, t("A folder cannot be put inside itself.")],
    [/directory not empty/i, t("The folder is not empty.")],
  ];
  const hit = known.find(([re]) => re.test(text));
  return hit ? hit[1] : fromBackend(text);
}

export const isDenied = (stderr: string) => /permission denied|operation not permitted|access denied/i.test(stderr);

export function explain(e: unknown): string {
  const err = asAppError(e);
  switch (err.kind) {
    case "disconnected":
      return t("The connection to the server was lost.");
    case "timeout":
      return t("The server did not answer in time.");
    case "sudoRequired":
      return t("This needs administrator rights.");
    case "sudoWrong":
      return t("Wrong password, or this user cannot use sudo.");
    case "cancelled":
      return t("Canceled.");
    case "passphraseNeeded":
      return t("This key is protected. Type its passphrase.");
    case "unknownHost":
      return t("This server's identity is not accepted yet.");
    case "hostKeyChanged":
      return t("The server's identity changed.");
    case "network":
      return t("Could not reach the server: {0}", fromBackend(err.message));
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
  scanFolder: (path: string) => invoke<Folder>("scan_folder", { path }),
  /** Klasörün içindeki dosyaların ilk 64 KB'ı. */
  readFolderTexts: (path: string, files: string[]) => invoke<Record<string, string>>("read_folder_texts", { path, files }),
  uploadFolder: (session: number, id: string, localPath: string, files: string[], command: string) =>
    invoke<void>("upload_folder", { session, id, localPath, files, command, sudo: false }),
  canReach: (host: string, port: number) => invoke<boolean>("can_reach", { host, port }),
  openSite: (url: string) => invoke<void>("open_site", { url }),
  /** Anahtar bundan sonra yalnızca Rust tarafında durur; `remember` ise şifrelenip diske de yazılır. */
  aiConnect: (id: string, kind: AiKind, url: string, key: string, remember: boolean) => invoke<AiConnected>("ai_connect", { id, kind, url, key, remember }),
  aiSaved: (id: string) => invoke<boolean>("ai_saved", { id }),
  aiRestore: (id: string) => invoke<AiConnected>("ai_restore", { id }),
  aiDeleteKey: (id: string) => invoke<void>("ai_delete_key", { id }),
  aiAsk: (model: string, system: string, prompt: string) => invoke<string>("ai_ask", { model, system, prompt }),
  /** Claude ile araçlı konuşma: Messages API gövdesi gider, yanıtın kendisi gelir. */
  aiChat: (body: string) => invoke<string>("ai_chat", { body }),
  aiCancel: () => invoke<void>("ai_cancel"),
  aiForget: () => invoke<void>("ai_forget"),
};

export const onSessionClosed = (f: (session: number) => void) =>
  listen<number>("session-closed", (e) => f(e.payload));
export const onTransferProgress = (f: (id: string, done: number) => void) =>
  listen<{ id: string; done: number }>("transfer-progress", (e) => f(e.payload.id, e.payload.done));
export type DropEvent = { paths?: string[]; position?: { x: number; y: number } };
export const onFileDrag = (kind: "over" | "leave" | "drop", f: (e: DropEvent) => void) =>
  listen<DropEvent>(`tauri://drag-${kind}`, (e) => f(e.payload ?? {}));
