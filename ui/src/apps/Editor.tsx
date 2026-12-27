import { basicSetup } from "codemirror";
import { indentWithTab } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import { EditorState, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { Save, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { must, useBusy, useDesk, useWin, type AppProps } from "../desk";
import { explain, isCancelled, isDenied } from "../ipc";
import { basename, EXIT, readFile, saveFile } from "../lib/shell";
import { Loading } from "../ui";
import { t } from "../i18n";

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.tagName], color: "var(--syn-key)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "var(--syn-str)" },
  { tag: [tags.number, tags.bool, tags.atom, tags.null], color: "var(--syn-num)" },
  { tag: tags.comment, color: "var(--muted)" },
  { tag: [tags.propertyName, tags.attributeName, tags.definition(tags.variableName), tags.standard(tags.variableName), tags.heading], color: "var(--syn-name)" },
  { tag: tags.invalid, color: "var(--danger)" },
]);

type Loader = () => Promise<StreamParser<unknown>>;
const as = (p: unknown) => p as StreamParser<unknown>;
const shell: Loader = async () => as((await import("@codemirror/legacy-modes/mode/shell")).shell);
const ini: Loader = async () => as((await import("@codemirror/legacy-modes/mode/properties")).properties);
const js: Loader = async () => as((await import("@codemirror/legacy-modes/mode/javascript")).javascript);
const ts: Loader = async () => as((await import("@codemirror/legacy-modes/mode/javascript")).typescript);
const xml: Loader = async () => as((await import("@codemirror/legacy-modes/mode/xml")).html);
const LANGS: [RegExp, Loader][] = [
  [/nginx|sites-(available|enabled)/, async () => as((await import("@codemirror/legacy-modes/mode/nginx")).nginx)],
  [/(^|\/)Dockerfile|\.dockerfile$/i, async () => as((await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile)],
  [/\.(sh|bash|zsh)$|(^|\/)\.(bashrc|profile|bash_\w+|zshrc)$/, shell],
  [/\.(ya?ml)$/, async () => as((await import("@codemirror/legacy-modes/mode/yaml")).yaml)],
  [/\.toml$/, async () => as((await import("@codemirror/legacy-modes/mode/toml")).toml)],
  [/\.json$/, async () => as((await import("@codemirror/legacy-modes/mode/javascript")).json)],
  [/\.[cm]?jsx?$/, js],
  [/\.tsx?$/, ts],
  [/\.py$/, async () => as((await import("@codemirror/legacy-modes/mode/python")).python)],
  [/\.go$/, async () => as((await import("@codemirror/legacy-modes/mode/go")).go)],
  [/\.rs$/, async () => as((await import("@codemirror/legacy-modes/mode/rust")).rust)],
  [/\.css$/, async () => as((await import("@codemirror/legacy-modes/mode/css")).css)],
  [/\.(html?|xml|svg)$/, xml],
  [/\.sql$/, async () => as((await import("@codemirror/legacy-modes/mode/sql")).pgSQL)],
  [/\.(service|timer|socket|mount|target|conf|ini|cfg|cnf|env|properties|desktop)$|(^|\/)\.env/, ini],
];

export default function Editor({ path, sudo }: AppProps["editor"]) {
  const desk = useDesk();
  const win = useWin();
  const [admin, setAdmin] = useState(sudo === true);
  const [state, setState] = useState<"loading" | "ready" | { problem: string; denied?: boolean }>("loading");
  const [writable, setWritable] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [busy, during] = useBusy();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saved = useRef<Text | null>(null);
  const mtime = useRef("");
  const eol = useRef("\n");
  const save = useRef<() => Promise<boolean>>(async () => false);

  const load = useCallback(async (asAdmin: boolean) => {
    setState("loading");
    try {
      const r = await win.run(readFile(path), { sudo: asAdmin });
      if (r.code === EXIT.tooBig) return setState({ problem: t("This file is over 2 MB, so the editor does not open it. You can download it or read it with less in the terminal.") });
      if (r.code === EXIT.notFile) return setState({ problem: t("This is not a regular file, so it cannot be edited.") });
      if (r.code !== 0) return setState({ problem: explain({ kind: "other", message: r.stderr }), denied: isDenied(r.stderr) });
      const [time, canWrite] = r.stdout.split("\n", 2) as [string, string];
      const text = r.stdout.slice(time.length + canWrite.length + 2);
      if (r.lossy || text.includes("\0"))
        return setState({ problem: t("This file is not UTF-8 text. The editor does not open it, to avoid damaging it.") });
      mtime.current = time;
      setWritable(canWrite === "1");
      // Satır sonları olduğu gibi korunur: tamamı CRLF ise CRLF yazılır, karışıksa \r karakterine dokunulmaz.
      const crlf = text.includes("\r") && !/(^|[^\r])\n|\r(?!\n)/.test(text);
      eol.current = crlf ? "\r\n" : "\n";
      const parser = LANGS.find(([re]) => re.test(path))?.[1] ?? (text.startsWith("#!") ? shell : null);
      const lang = parser ? [StreamLanguage.define(await parser())] : [];
      view.current?.destroy();
      const v = new EditorView({
        parent: host.current!,
        state: EditorState.create({
          doc: crlf ? text.split("\r\n").join("\n") : text,
          extensions: [
            EditorState.lineSeparator.of("\n"),
            basicSetup, syntaxHighlighting(colors), lang, EditorView.lineWrapping,
            keymap.of([indentWithTab, { key: "Mod-s", run: () => (void save.current(), true) }]),
            EditorView.updateListener.of((u) => u.docChanged && setDirty(!u.state.doc.eq(saved.current!))),
          ],
        }),
      });
      saved.current = v.state.doc;
      view.current = v;
      setDirty(false);
      setState("ready");
      v.focus();
    } catch (e) {
      setState({ problem: explain(e), denied: isCancelled(e) });
      if (isCancelled(e)) setAdmin(false);
    }
  }, [win, path]);

  useEffect(() => {
    void load(sudo === true);
    return () => view.current?.destroy();
  }, [load, sudo]);

  save.current = async () => {
    const v = view.current;
    if (!v || busy) return false;
    const doc = v.state.doc;
    const text = doc.sliceString(0, doc.length, eol.current);
    const size = new TextEncoder().encode(text).length;
    return during(async () => {
      try {
        let asAdmin = admin;
        let expected: string | null = mtime.current;
        for (;;) {
          const r = await win.run(saveFile(path, size, expected), { sudo: asAdmin, stdin: text, timeout: 120 });
          if (r.code === EXIT.changed) {
            const ok = await desk.confirm({
              title: t("The file changed on the server"),
              body: t("Someone else or a program changed this file while you were editing. If you overwrite it, their change is lost."),
              action: t("Overwrite"), danger: true,
            });
            if (!ok) return false;
            expected = null;
            continue;
          }
          if (r.code === EXIT.short) throw new Error(t("The file did not reach the server in full, so the old version was kept. Try again."));
          if (r.code !== 0 && isDenied(r.stderr) && !asAdmin) {
            const ok = await desk.confirm({
              title: t("You do not have permission for {0}", basename(path)), body: t("Only an administrator can change this file."), action: t("Save as administrator"),
            });
            if (!ok) return false;
            asAdmin = true;
            continue;
          }
          must(r);
          mtime.current = r.stdout.trimEnd();
          break;
        }
        if (asAdmin !== admin) setAdmin(asAdmin);
        saved.current = doc;
        setWritable(true);
        setDirty(!view.current!.state.doc.eq(doc));
        desk.toast(t("{0} saved", basename(path)));
        return true;
      } catch (e) {
        if (!isCancelled(e)) desk.toast(t("Could not save: {0}", explain(e)), "error");
        return false;
      }
    });
  };

  useEffect(() => win.setAdmin(admin), [win, admin]);
  useEffect(() => {
    win.setTitle(`${dirty ? "● " : ""}${basename(path)}`);
    win.setGuard(
      dirty
        ? () => desk.confirm({ title: t("{0} is not saved", basename(path)), body: t("If you close it, your latest changes are lost."), action: t("Close without saving"), danger: true })
        : null,
    );
  }, [win, desk, dirty, path]);

  return (
    <div className="editor">
      <div className="toolbar">
        <span className="path selectable">{path}</span>
        {state === "ready" && !writable && !admin && <span className="muted">{t("Read-only: saving asks for administrator rights")}</span>}
        <button className="btn primary" disabled={!dirty || busy} onClick={() => void save.current()}><Save size={15} /> {busy ? t("Saving…") : t("Save")}</button>
      </div>
      {typeof state === "object" && (
        <div className="empty">
          <p>{state.problem}</p>
          {state.denied && <button className="btn" onClick={() => { setAdmin(true); void load(true); }}><ShieldCheck size={16} /> {t("Open as administrator")}</button>}
        </div>
      )}
      {state === "loading" && <Loading text={t("Reading file…")} />}
      <div ref={host} className="cm-host" hidden={state !== "ready"} />
    </div>
  );
}
