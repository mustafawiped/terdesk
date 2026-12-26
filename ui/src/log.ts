// Sunucuda çalışan her komutun kaydı. Yalnızca bellekte durur; parolalar hiçbir zaman girmez,
// çünkü sudo parolası komut metninin parçası değildir.
import { useSyncExternalStore } from "react";
import type { LogItem } from "./desk";

const LIMIT = 500;
const logs = new Map<number, LogItem[]>();
const listeners = new Set<() => void>();
const none: LogItem[] = [];
let next = 1;

const publish = (session: number, items: LogItem[]) => {
  logs.set(session, items);
  listeners.forEach((f) => f());
};

export function logStart(session: number, item: Pick<LogItem, "command" | "sudo" | "background" | "source">): number {
  const id = next++;
  publish(session, [...(logs.get(session) ?? none), { ...item, id, at: Date.now(), code: null, ms: null, error: "" }].slice(-LIMIT));
  return id;
}

export function logEnd(session: number, id: number, code: number | null, error: string) {
  publish(
    session,
    (logs.get(session) ?? none).map((i) => (i.id === id ? { ...i, code, error: error.trim().slice(0, 500), ms: Date.now() - i.at } : i)),
  );
}

export const logClear = (session: number) => publish(session, []);
export const logForget = (session: number) => logs.delete(session);

export function useLog(session: number): LogItem[] {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => logs.get(session) ?? none,
  );
}
