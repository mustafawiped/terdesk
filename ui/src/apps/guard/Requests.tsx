import { ScrollText } from "lucide-react";
import { useId } from "react";
import { must, useDesk, useWin } from "../../desk";
import type { Guard } from "../../lib/guard";
import * as sh from "../../lib/shell";
import { lang, t } from "../../i18n";
import { botStep } from "./steps";

type Level = sh.BotLevel | "off";

/** Telegram'dan istek alma izni. Ne açtığı burada bir kez söylenir; emirlerin kendisi Telegram'da tek tek onaylanır. */
export function Requests({ now, busy, attempt }: { now: Guard["bot"]; busy: boolean; attempt(work: () => Promise<unknown>): Promise<void> }) {
  const desk = useDesk();
  const win = useWin();
  const id = useId();
  const level: Level = now?.level ?? "off";
  const { root, user } = desk.info;

  const choose = async (next: Level) => {
    if (next === level) return;
    const step = botStep();
    const command = next === "off" ? sh.botOff() : sh.botOn(next, user, lang);
    const ok = await desk.confirm({
      ...(next === "off" ? { title: t("Stop listening to Telegram?"), body: t("The bot stops answering you. Security messages still arrive."), action: t("Stop listening") }
        : next === "reports" ? { title: t("Answer requests from Telegram?"), body: t("The bot answers only you. It can report on the server but cannot change anything."), action: t("Listen") }
        : { title: t("Take orders from Telegram?"), action: t("Allow orders"), danger: true, body: t("Commands you approve in Telegram run on this server as administrator. Whoever can open your Telegram can approve them too, so turn on two-step verification there. Starting, stopping and restarting something needs nothing else; for other orders Claude Code on this server reads the order and writes the plan, so it must be installed and signed in from Code sessions. Your order and what was found on the server pass through Telegram and Anthropic.") }),
      command: next === "off" ? command : `${step.lines[0]}\n${command}`, sudo: true,
    });
    if (!ok) return;
    await attempt(async () => {
      if (next !== "off") must(await win.run(step.command, { sudo: true, stdin: step.stdin, timeout: 60 }));
      must(await win.run(command, { sudo: true, timeout: 60 }));
    });
  };

  return (
    <div className="tg">
      <div className="segments" role="radiogroup" aria-label={t("Requests from Telegram")}>
        {([["off", t("Off")], ["reports", t("Reports only")], ["orders", t("Reports and orders")]] as const).map(([v, text]) => (
          <label key={v}><input type="radio" name={id} checked={level === v} disabled={busy} onChange={() => void choose(v)} /><span>{text}</span></label>
        ))}
      </div>
      {now && !now.active && (
        <p className="error" role="alert">
          {t("The listener on the server is not running.")}{" "}
          <button className="btn" onClick={() => desk.open("terminal", { command: root ? sh.botLog() : `sudo ${sh.botLog()}`, title: t("Telegram listener log") })}><ScrollText size={15} /> {t("Show its log")}</button>
        </p>
      )}
      {now?.active && <small>{t("Send it: report, security, help")}{level === "orders" && <>. {t("Write what you want in your own words. The commands are shown first and run only when you press Approve there.")}</>}</small>}
    </div>
  );
}
