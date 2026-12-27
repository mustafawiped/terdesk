import { ArrowUp, Check, ChevronRight, MessageSquarePlus, RotateCw, Square, TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { destination, forgetAi, pickModel, useAi } from "../../ai";
import { useDesk, useWin, useWinActive } from "../../desk";
import { locale, t } from "../../i18n";
import { AiConnect } from "../projects/AiHelp";
import { Progress, Steps } from "../projects/Form";
import { assistantFor, type Item, type View } from "./engine";

export function AssistantWindow() {
  const desk = useDesk();
  const win = useWin();
  const active = useWinActive();
  const ai = useAi();
  const a = assistantFor(desk);
  const view = useSyncExternalStore(a.subscribe, a.snapshot);
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const atEnd = useRef(true);
  const ready = ai.connected && ai.provider === "claude";
  const busy = view.doing !== "";

  useEffect(() => {
    if (active && ready) input.current?.focus({ preventScroll: true });
  }, [active, ready]);
  useEffect(() => {
    win.setGuard(!busy ? null : async () => {
      const ok = await desk.confirm({ title: t("The assistant is still working"), body: t("If you close it, it stops after the step that is running now."), action: t("Close anyway"), danger: true });
      if (ok) a.stop();
      return ok;
    });
    return () => win.setGuard(null);
  }, [win, desk, a, busy]);
  // Yeni satırla birlikte kayar; kullanıcı yukarı bakıyorsa yerinde durur. Onay bekleyen plan her durumda görünür.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && (atEnd.current || view.doing === "waiting")) el.scrollTop = el.scrollHeight;
  }, [view]);

  if (!ready) {
    return (
      <div className="assistant">
        <div className="assistant-intro">
          <Core size={56} state="idle" />
          <h3>{t("Tell it what you want, it does it on the server")}</h3>
          <ul>
            <li>{t("It knows which windows are open and what you have selected.")}</li>
            <li>{t("It reads logs, files and settings on its own to find the answer.")}</li>
            <li>{t("Before it changes anything it shows every step and waits for your approval.")}</li>
          </ul>
          <p className="muted">{t("What it reads on the server is sent to Claude (Anthropic) with your key. Passwords and keys that TerDesk recognises are taken out first, but it cannot recognise every one.")}</p>
        </div>
        {ai.connected && <p className="risk">{t("The assistant works with Claude only. Connecting here replaces the provider you use now.")}</p>}
        <AiConnect only="claude" />
      </div>
    );
  }

  const send = (what: string) => {
    if (busy || !what.trim()) return;
    atEnd.current = true;
    setText("");
    void a.send(what, ai.model);
  };
  const ideas = [
    t("How is the server doing? Is there a problem?"), t("Explain what I see in the front window."), t("Look through the logs for errors and tell me what to do."),
    ...(desk.info.tools.has("systemctl") ? [t("Connect a domain to one of my projects.")] : []),
  ];
  return (
    <div className="assistant">
      <div className="toolbar">
        <Core size={30} state={view.doing || "idle"} />
        <select aria-label={t("Model")} value={ai.model} disabled={busy} onChange={(e) => pickModel(e.target.value)}>
          {ai.models.map((m) => <option key={m}>{m}</option>)}
        </select>
        {view.tokens > 0 && <small title={t("All tokens in this conversation, including the ones read again at a lower price")}>{t("{0} tokens", view.tokens.toLocaleString(locale))}</small>}
        <button className="link" disabled={busy} onClick={forgetAi}>{t("Disconnect AI")}</button>
        <button className="icon-btn" disabled={busy || view.items.length === 0} title={t("New conversation")} aria-label={t("New conversation")} onClick={() => a.reset()}><MessageSquarePlus size={16} /></button>
      </div>
      <div className="chat" ref={box} role="log" aria-label={t("Conversation")} tabIndex={0} onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}>
        {view.items.length === 0 && (
          <div className="ideas">
            <p>{t("What should I do on {0}?", desk.info.hostname)}</p>
            {ideas.map((i) => <button key={i} className="btn" onClick={() => send(i)}>{i}</button>)}
          </div>
        )}
        {view.items.map((i) => <Entry key={i.id} item={i} onAnswer={(ok) => a.answer(ok)} />)}
        {busy && view.doing !== "waiting" && <p className="doing" role="status"><i className="tracks" aria-hidden="true"><b /><b /></i> {DOING[view.doing as keyof typeof DOING]}</p>}
        {view.error && <p className="error" role="alert">{view.error}{view.canRetry && <button className="btn" onClick={() => void a.retry(ai.model)}><RotateCw size={14} /> {t("Try again")}</button>}</p>}
      </div>
      <form className="ask" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <textarea ref={input} rows={Math.min(Math.max(text.split("\n").length, 1), 6)} aria-label={t("Message")} placeholder={t("Write what you want…")} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
        {busy ? <button type="button" className="btn" title={t("Stop")} aria-label={t("Stop")} onClick={() => a.stop()}><Square size={15} /></button>
          : <button className="btn primary" title={t("Send")} aria-label={t("Send")} disabled={!text.trim()}><ArrowUp size={16} /></button>}
      </form>
      <small className="where">{t("Goes to {0}:", destination(ai.url) ?? "localhost")} {t("your message, the names of your open windows and what it reads.")}</small>
    </div>
  );
}

/** Asistanın yüzü: dururken durgun, düşünürken dalgalanır, sunucuyu okurken tarar, iş yaparken hızlanır. */
const Core = ({ size, state }: { size: number; state: string }) => <i className={`core ${state}`} style={{ width: size, height: size, borderRadius: size * .27 }} aria-hidden="true"><b /><b /><b /><b /><b /></i>;

const DOING: Record<Exclude<View["doing"], "" | "waiting">, string> = { thinking: t("Thinking…"), reading: t("Looking at the server…"), running: t("Working on the server…") };

function Entry({ item: i, onAnswer }: { item: Item; onAnswer(ok: boolean): void }) {
  if (i.kind === "user") return <p className="said selectable">{i.text}</p>;
  if (i.kind === "text") return <div className="reply selectable"><Rich text={i.text} /></div>;
  if (i.kind === "tool") {
    return (
      <details className={`looked ${i.failed ? "failed" : ""}`}>
        <summary>{i.failed ? <TriangleAlert size={14} /> : <ChevronRight size={14} />} {i.title}{i.sent === null ? "…" : i.failed && `: ${t("did not work")}`}</summary>
        {i.sent !== null && <><small>{t("Exactly this was sent:")}</small><pre className="command selectable">{i.sent}</pre></>}
      </details>
    );
  }
  return (
    <section className={`plan ${i.status}`} aria-label={t("Plan")}>
      <p><b>{i.summary || t("The assistant wants to do this:")}</b></p>
      {i.status === "waiting" ? (
        <>
          <Steps steps={i.steps} />
          <div className="actions">
            <button className="btn primary" onClick={() => onAnswer(true)}><Check size={15} /> {t("Approve and do it")}</button>
            <button className="btn" onClick={() => onAnswer(false)}>{t("Do not do it")}</button>
          </div>
          <small>{t("What the steps print is sent to Claude so it can check the result.")}</small>
        </>
      ) : (
        <>
          {i.status === "declined" ? <p className="muted">{t("You declined. Nothing was changed.")}</p> : <Progress steps={i.steps} at={i.at} failed={i.status === "failed"} />}
          {i.error && <pre className="command selectable">{i.error}</pre>}
          <details><summary>{t("Show the commands")}</summary><Steps steps={i.steps} /></details>
        </>
      )}
    </section>
  );
}

/** Kalın, `kod`, "- " listesi ve ``` bloğu. HTML üretilmez: yanıttaki hiçbir şey sayfaya kod olarak giremez. */
function Rich({ text }: { text: string }) {
  return text.split(/^```.*\n([\s\S]*?)(?:^```\s*$|(?![\s\S]))/m).map((part, n) => {
    if (n % 2) return <pre key={n} className="command">{part.replace(/\n$/, "")}</pre>;
    return part.split(/\n{2,}/).filter((p) => p.trim()).map((p, k) => {
      const out: ReactNode[] = [];
      let list: string[] = [];
      const flush = () => { if (list.length) out.push(<ul key={`l${out.length}`}>{list.map((l, x) => <li key={x}>{inline(l)}</li>)}</ul>); list = []; };
      for (const line of p.split("\n")) {
        const m = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
        if (m) list.push(m[1]!);
        else { flush(); if (line.trim()) out.push(<p key={`p${out.length}`}>{inline(line.replace(/^#+\s+/, ""))}</p>); }
      }
      flush();
      return <Fragment key={`${n}-${k}`}>{out}</Fragment>;
    });
  });
}
const inline = (line: string) => line.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((s, n) => (n % 2 ? (s.startsWith("`") ? <code key={n}>{s.slice(1, -1)}</code> : <b key={n}>{s.slice(2, -2)}</b>) : s));
