import { ArrowLeft, FolderOpen, Rocket } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useBusy, useDesk, useWin } from "../../desk";
import { api, explain, isCancelled } from "../../ipc";
import { bytes } from "../../lib/format";
import { askHowToRun, parseAdvice, parseEnv, type Advice, type Secret } from "../../lib/ai";
import {
  detect, freePort, freeSlug, manual, parseToolbox, pickNode, problem, steps, tellingFiles,
  type Folder, type Found, type Project, type Recipe, type Texts, type Tools,
} from "../../lib/project";
import * as sh from "../../lib/shell";
import { Loading } from "../../ui";
import { plural, t } from "../../i18n";
import { AiAsk } from "./AiHelp";
import { AdviceNote, RecipeForm, Steps, tidy } from "./Form";

export interface Launch {
  project: Project;
  folder: Folder;
  tools: Tools;
  /** Kullanıcının yazdığı .env içeriği. */
  env: string | null;
  steps: ReturnType<typeof steps>;
}

interface Seen {
  folder: Folder;
  texts: Texts;
  secrets: Secret[];
  tools: Tools;
  found: Found;
}

const some = (list: string[]) => (list.length > 6 ? t("{0} and {1} more", list.slice(0, 6).join(", "), list.length - 6) : list.join(", "));

/** Bırakılan klasörü tanır, nasıl çalışacağını gösterir ve onay alır. Onaya kadar sunucuya hiçbir şey gitmez. */
export function NewProject({ path, parent, onLaunch, onClose }: { path: string; parent: string; onLaunch(l: Launch): Promise<void>; onClose(): void }) {
  const desk = useDesk();
  const win = useWin();
  const [seen, setSeen] = useState<Seen | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [dir, setDir] = useState("");
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [env, setEnv] = useState<string | null>(null);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [ready, setReady] = useState<Launch | null>(null);
  const [busy, during] = useBusy();

  useEffect(() => {
    let gone = false;
    (async () => {
      const [folder, box] = await Promise.all([api.scanFolder(path), win.run(sh.toolbox(desk.info.home))]);
      if (folder.files.length === 0) throw new Error(t("This folder has no files to send."));
      const texts = await api.readFolderTexts(path, tellingFiles(folder));
      // Parola dosyaları yalnızca değerlerini gidecek metinden silmek için okunur; `texts` içine girmez.
      const env = folder.files.filter((f) => f.secret && /env/i.test(f.path)).map((f) => f.path);
      const secrets = Object.values(await api.readFolderTexts(path, env)).flatMap(parseEnv);
      if (gone) return;
      const tools = parseToolbox(box.stdout);
      const found = detect(folder, texts);
      const free = freeSlug(folder.name, tools.names);
      const first = found.recipes[0] ?? null;
      setSeen({ folder, texts, secrets, tools, found });
      setName(free);
      setDir(sh.join(parent, folder.name));
      setRecipe(first && { ...first, port: first.port && freePort(first.port, tools.busy) });
      setEnv(found.env ? found.env.keys.map((k) => `${k}=\n`).join("") : null);
    })().catch((e) => !gone && setError(explain(e)));
    return () => void (gone = true);
  }, [path, parent, win, desk]);

  const prompt = useMemo(() => seen && askHowToRun(seen.folder, seen.texts, seen.secrets, seen.tools, desk.info.os), [seen, desk]);

  if (error) return <div className="empty"><p>{error}</p><button className="btn" onClick={onClose}>{t("Back to projects")}</button></div>;
  if (!seen || !prompt) return <Loading text={t("Looking at the folder…")} />;
  const { folder, tools, found } = seen;

  const choose = (r: Recipe) => setRecipe({ ...r, port: r.port && freePort(r.port, tools.busy) });
  const total = folder.files.reduce((n, f) => n + f.size, 0);
  const secret = folder.files.filter((f) => f.secret).map((f) => f.path);

  const review = () => {
    setError("");
    const r = tidy(recipe!);
    const project: Project = { ...r, name, dir: dir.replace(/\/+$/, ""), nodeDir: pickNode(r, tools, desk.info.home).dir, sudo: r.kind !== "service" && tools.docker !== "ready" && !desk.info.root };
    const wrong = problem(project) ?? (tools.names.has(name) ? t("There is already a project named {0}.", name) : null);
    if (wrong) return desk.toast(wrong, "error");
    const written = env !== null && parseEnv(env).some((e) => e.value !== "") ? env : null;
    const hasEnv = written !== null || folder.files.some((f) => f.path === (r.cwd ? `${r.cwd}/.env` : ".env"));
    setReady({ project, folder, tools, env: written, steps: steps(project, { ...desk.info, tools, env: hasEnv }) });
  };
  const sendOnly = () =>
    during(async () => {
      try {
        const to = dir.replace(/\/+$/, "");
        const wrong = problem({ ...manual(), start: "-", name: "x", dir: to, nodeDir: null, sudo: false });
        if (wrong) return desk.toast(wrong, "error");
        if (!(await desk.uploadFolder(folder.name, folder.path, folder.files, sh.receiveFolder(to)))) return;
        desk.toast(t("{0} uploaded", folder.name));
        desk.touch();
        desk.open("files", { path: to });
        onClose();
      } catch (e) {
        if (!isCancelled(e)) desk.toast(explain(e), "error");
      }
    });

  if (ready) {
    return (
      <div className="wizard">
        <div className="wizard-body">
          <h3>{t("Approve what will run on {0}", desk.info.hostname)}</h3>
          <p>{t("{0} ({1}) go to {2}, then these run in order. Nothing else runs.", plural(folder.files.length, "{0} file", "{0} files"), bytes(total), ready.project.dir)}</p>
          {ready.env !== null && <p>{t("The .env values you typed are written to the server's .env file, readable only by {0}.", desk.info.user)}</p>}
          <Steps steps={ready.steps} />
          {ready.project.port !== null && <p className="muted">{t("Anyone who can reach port {0} of the server will be able to open the project.", ready.project.port)}</p>}
        </div>
        <footer>
          <button className="btn quiet" disabled={busy} onClick={() => setReady(null)}><ArrowLeft size={15} /> {t("Back")}</button>
          <button className="btn primary" disabled={busy} onClick={() => void during(() => onLaunch(ready))}><Rocket size={15} /> {busy ? t("Sending…") : t("Approve and run")}</button>
        </footer>
      </div>
    );
  }

  return (
    <div className="wizard">
      <div className="wizard-body">
        <h3>{recipe && recipe.label ? t("{0}: {1} project", folder.name, recipe.label) : t("{0}: not recognised", folder.name)}</h3>
        <p className="muted">
          {plural(folder.files.length, "{0} file", "{0} files")}, {bytes(total)}. {folder.skipped.length > 0 && t("Not sent, because the server rebuilds or does not need them: {0}.", some(folder.skipped))}{" "}
          {folder.left.length > 0 && t("Could not be included (links or unusual names): {0}.", some(folder.left))}
        </p>
        {secret.length > 0 && <p>{t("These hold passwords or keys: {0}. They go to your server, readable only by {1}, and never to the AI.", some(secret), desk.info.user)}</p>}
        {found.notes.map((n) => <p key={n} className="risk">{n}</p>)}

        {found.recipes.length > 1 && (
          <fieldset className="segments">
            <legend>{t("How to run it")}</legend>
            {found.recipes.map((r) => (
              <label key={r.label}><input type="radio" name="recipe" checked={recipe?.label === r.label} onChange={() => choose(r)} /><span>{r.label}</span></label>
            ))}
          </fieldset>
        )}
        {!recipe && <p>{t("TerDesk's own rules know Node.js, Docker and plain HTML projects. An AI can read this project and suggest the commands, or you can write them yourself.")}</p>}

        <details className="ai" open={!recipe || advice !== null}>
          <summary>{t("Ask an AI how to run it")}</summary>
          <AiAsk
            action={t("Suggest the commands")} files={prompt.files} make={() => prompt}
            onAnswer={(text) => {
              const a = parseAdvice(text, null);
              setAdvice(a);
              if (a.canRun) choose(a.recipe);
              if (a.env.length && secret.length === 0) {
                const now = parseEnv(env ?? "");
                setEnv((env ?? "") + a.env.filter((e) => !now.some((x) => x.name === e.name)).map((e) => `${e.name}=\n`).join(""));
              }
            }}
          />
          {advice && <AdviceNote advice={advice} />}
        </details>
        {!recipe && <p><button className="btn" onClick={() => setRecipe(manual())}>{t("Write the commands myself")}</button></p>}

        {recipe && (
          <>
            <RecipeForm value={recipe} onChange={setRecipe} />
            {env !== null && (
              <label>{t("Values for .env, one per line")}
                <textarea className="mono" rows={Math.min(env.split("\n").length + 1, 8)} spellCheck={false} value={env} onChange={(e) => setEnv(e.target.value)} />
                <small>{t("The project expects these and the folder has no .env. Leave everything empty to write no file. They go only to your server.")}</small>
              </label>
            )}
          </>
        )}
        <div className="row">
          <label className="grow">{t("Folder on the server")}<input className="mono" spellCheck={false} value={dir} onChange={(e) => setDir(e.target.value)} /></label>
          {recipe && <label className="grow">{t("Project name")}<input className="mono" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} /></label>}
        </div>
      </div>
      <footer>
        <button className="btn quiet" disabled={busy} onClick={onClose}>{t("Cancel")}</button>
        <button className="btn" disabled={busy} onClick={() => void sendOnly()}><FolderOpen size={15} /> {t("Only upload the folder")}</button>
        <button className="btn primary" disabled={busy || !recipe} onClick={review}>{t("Continue")}</button>
      </footer>
    </div>
  );
}
