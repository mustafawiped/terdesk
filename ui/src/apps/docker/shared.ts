import { createContext, useContext, useEffect, useState } from "react";
import { must, useWin, type ConfirmOptions } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import type { Container } from "../../lib/parse";
import { t } from "../../i18n";

export type DockerTab = "containers" | "images" | "volumes" | "networks" | "cleanup";

export interface DockerApi {
  admin: boolean;
  busy: boolean;
  /** Her işlemden sonra artar; sekmeler listelerini buna bakarak yeniler. */
  version: number;
  /** Düzenli yenileme aralığı (ms). */
  pace: number;
  containers: Container[];
  picked: string | null;
  go(tab: DockerTab, pick?: string | null): void;
  refresh(): Promise<void>;
  /** Uzun süren ve ilerleme gösteren komutlar gerçek terminalde çalışır. */
  terminal(command: string, title: string): void;
  /** Komutu gerekirse onay alarak çalıştırır; başarılıysa true. */
  act(command: string, done: string, ask?: Omit<ConfirmOptions, "command" | "sudo">): Promise<boolean>;
}
export const DockerContext = createContext<DockerApi>(null!);
export const useDocker = () => useContext(DockerContext);

export const STATE: Record<string, string> = {
  running: t("Running"), exited: t("Stopped"), created: t("Created"), paused: t("Paused"), restarting: t("Restarting"), dead: t("Failed"),
};
export const dot = (s: string) => (s === "running" ? "active" : s === "dead" || s === "restarting" ? "failed" : "inactive");

/** Bir sekmenin listesi: açılınca ve her işlemden sonra okunur. */
export function useListing<T>(command: string, parse: (out: string) => T): { data: T | null; problem: string } {
  const win = useWin();
  const { admin, version } = useDocker();
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let gone = false;
    win.run(command, { sudo: admin, timeout: 60, background: version > 0 && data !== null }).then(
      (r) => {
        if (gone) return;
        setData(parse(must(r).stdout));
        setProblem("");
      },
    ).catch((e) => !gone && !isCancelled(e) && setProblem(explain(e)));
    return () => void (gone = true);
    // parse modül düzeyinde sabit, data yalnızca ilk okumayı ayırt etmek için.
  }, [win, command, admin, version]);
  return { data, problem };
}
