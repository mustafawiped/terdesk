// Güvenlik görevini kuran adımlar. Onay ekranı da çalıştıran da aynı listeyi kullanır.
import rawBot from "../../lib/bot.py?raw";
import raw from "../../lib/guard.py?raw";
import type { Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { t } from "../../i18n";

/** Git, Windows'ta satır sonlarını değiştirebilir; sunucuya hep aynı metin gider. */
export const SCRIPT = raw.replaceAll("\r\n", "\n");
const BOT_SCRIPT = rawBot.replaceAll("\r\n", "\n");
const digest = (text: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then((b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""));
let sums: Promise<[string, string]> | null = null;
/** Güvenlik görevinin ve Telegram görevlisinin özeti. */
export const scriptSums = () => (sums ??= Promise.all([digest(SCRIPT), digest(BOT_SCRIPT)]));

export const scriptStep = (): Step => ({
  id: "script", title: t("Put the security check on the server"), lines: [`cat > ${sh.GUARD.script}`], foreign: [], sudo: true, timeout: 60,
  command: sh.guardScript(new TextEncoder().encode(SCRIPT).length), stdin: SCRIPT,
});
export const botStep = (): Step => ({
  id: "bot", title: t("Put the Telegram listener on the server"), lines: [`cat > ${sh.BOT.script}`], foreign: [], sudo: true, timeout: 60,
  command: sh.botScript(new TextEncoder().encode(BOT_SCRIPT).length), stdin: BOT_SCRIPT,
});
export const configStep = (c: sh.GuardConfig, user: string): Step => ({
  id: "config", title: t("Write its settings"), lines: [`cat > ${sh.GUARD.config}`], foreign: [], sudo: true, timeout: 60, command: sh.guardConfig(c, user),
});
export const unitsStep = (hour: number): Step => ({
  id: "units", title: t("Start it by itself every night"), lines: [`systemctl enable --now ${sh.GUARD.unit}.timer`, `systemctl enable ${sh.GUARD.rescue}.service`], foreign: [], sudo: true, timeout: 60,
  command: sh.guardUnits(hour),
});
export const installSteps = (c: sh.GuardConfig, user: string): Step[] => [scriptStep(), configStep(c, user), unitsStep(c.hour)];
