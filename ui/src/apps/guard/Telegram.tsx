import { Check, ExternalLink, Send } from "lucide-react";
import { useState } from "react";
import { must, useBusy, useDesk, useWin } from "../../desk";
import { api, explain, isCancelled } from "../../ipc";
import { isBotKey, type Guard } from "../../lib/guard";
import * as sh from "../../lib/shell";
import { t } from "../../i18n";

const newCode = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Bot anahtarı yalnızca sunucuda, root'un okuyabildiği dosyada durur; bu bilgisayara yazılmaz. */
export function Telegram({ now, onChange }: { now: Guard["telegram"]; onChange(): Promise<void> }) {
  const desk = useDesk();
  const win = useWin();
  const [key, setKey] = useState("");
  const [bot, setBot] = useState(now && !now.ok ? now.bot : "");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, during] = useBusy();

  const attempt = (work: () => Promise<void>) =>
    during(async () => {
      setError("");
      try {
        await work();
      } catch (e) {
        if (!isCancelled(e)) setError(explain(e));
      }
      await onChange();
    });
  const connect = () =>
    attempt(async () => {
      const r = must(await win.run(sh.telegramName(), { sudo: true, stdin: `${key.trim()}\n`, timeout: 90 }));
      setKey("");
      setBot((JSON.parse(r.stdout) as { bot: string }).bot);
    });
  const openBot = (name: string) =>
    attempt(async () => {
      const mine = newCode();
      setCode(mine);
      try {
        await api.openSite(`https://t.me/${name}?start=${mine}`);
        must(await win.run(sh.telegramWait(mine), { sudo: true, timeout: 220 }));
        setBot("");
        desk.toast(t("Telegram is connected"));
      } finally {
        setCode("");
      }
    });
  const forget = async () => {
    const ok = await desk.confirm({ title: t("Stop Telegram messages?"), body: t("The bot's key is deleted from the server. The bot stops answering you too. The security check keeps running and its results stay in this window."), command: sh.telegramForget(), sudo: true, action: t("Disconnect"), danger: true });
    if (ok) await attempt(async () => void must(await win.run(sh.telegramForget(), { sudo: true })));
  };

  if (now?.ok) {
    return (
      <div className="tg">
        <p><Check size={16} className="ok" /> {t("Messages come from @{0}.", now.bot)}</p>
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => void attempt(async () => { must(await win.run(sh.telegramTest(), { sudo: true, timeout: 90 })); desk.toast(t("A test message was sent")); })}><Send size={15} /> {t("Send a test message")}</button>
          <button className="btn" disabled={busy} onClick={() => void forget()}>{t("Disconnect")}</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    );
  }
  return (
    <div className="tg">
      {bot ? (
        <>
          <p>{t("The bot @{0} is ready. Open it in Telegram and press Start; this window notices it by itself.", bot)}</p>
          <div className="actions">
            <button className="btn primary" disabled={busy} onClick={() => void openBot(bot)}><ExternalLink size={15} /> {t("Open in Telegram")}</button>
            <button className="btn" disabled={busy} onClick={() => setBot("")}>{t("Use another bot")}</button>
          </div>
          {code && <p className="muted" role="status">{t("Waiting for Start… If Telegram is on your phone only, search for @{0} there and send this:", bot)} <code className="selectable">/start {code}</code></p>}
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (isBotKey(key)) void connect(); }}>
          <ol>
            <li>{t("Open @BotFather in Telegram and send it /newbot.")}</li>
            <li>{t("Give the bot any name. BotFather answers with a long key.")}</li>
            <li>{t("Paste that key here.")}</li>
          </ol>
          <div className="row">
            <input type="password" autoComplete="off" spellCheck={false} aria-label={t("Bot key")} placeholder="123456789:AA…" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="btn primary" disabled={busy || !isBotKey(key)}>{t("Connect")}</button>
            <button type="button" className="btn" onClick={() => void api.openSite("https://t.me/BotFather").catch((e) => setError(explain(e)))}><ExternalLink size={15} /> BotFather</button>
          </div>
          <small>{t("The key goes to your server and only its administrator can read it. It is not stored on this computer and the assistant never sees it.")}</small>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
