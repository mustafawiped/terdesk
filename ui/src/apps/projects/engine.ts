// Onaylanan adımları yürütür. Burada komut kurulmaz: yalnızca onay ekranında gösterilen adımlar çalışır.
import { must, type Desk, type WinApi } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { inTheWay, manifest, nextManifest, record, type Changes, type Folder, type Project, type Stamp, type Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { t } from "../../i18n";

export interface Run {
  steps: Step[];
  /** Yürüyen ya da takılan adım. */
  at: number;
  /** null: sürüyor. "" : bitti. */
  error: string | null;
}

const size = (text: string) => new TextEncoder().encode(text).length;
type Env = { desk: Desk; win: WinApi };

const write = async ({ win }: Env, path: string, text: string) => must(await win.run(sh.writeRecord(path, size(text)), { stdin: text }));
const stateDir = (e: Env, p: Project) => sh.projectHome(e.desk.info.home, p.name);

export const saveProject = (e: Env, p: Project) => write(e, `${stateDir(e, p)}/project.json`, record(p));

/** Klasörü ilk kez gönderir ve kaydını açar. */
export async function sendProject(e: Env, p: Project, folder: Folder, env: string | null): Promise<boolean> {
  if (!(await e.desk.uploadFolder(folder.name, folder.path, folder.files, sh.receiveFolder(p.dir)))) return false;
  await write(e, `${stateDir(e, p)}/files`, manifest(folder.files.map((f) => [f.path, f])));
  if (env !== null) await write(e, `${p.dir}/${p.cwd ? `${p.cwd}/` : ""}.env`, env.endsWith("\n") ? env : `${env}\n`);
  await saveProject(e, p);
  return true;
}

/** Yalnızca değişenleri gönderir. `held`: sunucuda da değiştiği için dokunulmayacak dosyalar. */
export async function sendChanges(e: Env, p: Project, folder: Folder, old: Map<string, Stamp>, c: Changes, held: Set<string>): Promise<boolean> {
  const state = stateDir(e, p);
  const send = c.send.filter((f) => !held.has(f.path));
  const remove = c.remove.filter((f) => !held.has(f));
  const first = inTheWay(send.map((f) => f.path), remove);
  if (first.length) must(await e.win.run(sh.clearListed(p.dir), { stdin: first.map((f) => `${f}\0`).join("") }));
  if (send.length && !(await e.desk.uploadFolder(p.name, folder.path, send, sh.receiveChanges(p.dir, state)))) return false;
  // Yolu açılanların yerinde artık yeni dosyalar var; ikinci kez silinmez.
  const rest = remove.filter((f) => !first.includes(f));
  if (rest.length) must(await e.win.run(sh.removeListed(p.dir), { stdin: rest.map((f) => `${f}\0`).join("") }));
  await write(e, `${state}/files`, manifest(nextManifest(folder, old, held)));
  return true;
}

export async function runSteps(e: Env, steps: Step[], report: (r: Run) => void): Promise<boolean> {
  for (const [at, s] of steps.entries()) {
    report({ steps, at, error: null });
    try {
      const r = await e.win.run(s.command, { sudo: s.sudo, timeout: s.timeout, stdin: s.stdin });
      if (r.code === 143) throw { kind: "cancelled" };
      if (r.code !== 0) {
        // Kurulum adımlarının çıktısı dosyada; penceredeki kayıt onu zaten gösteriyor.
        const told = explain({ kind: "other", message: r.stderr });
        report({ steps, at, error: told || t("\"{0}\" ended with code {1}. The setup log below says why.", s.title, r.code) });
        return false;
      }
    } catch (x) {
      report({ steps, at, error: isCancelled(x) ? t("Stopped at \"{0}\".", s.title) : explain(x) });
      return false;
    }
  }
  report({ steps, at: steps.length, error: "" });
  return true;
}
