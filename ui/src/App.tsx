import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Connect } from "./Connect";
import { hexOf } from "./colors";
import { Desktop } from "./desktop/Desktop";
import { api, onSessionClosed, type Profile } from "./ipc";
import type { ServerInfo } from "./lib/parse";
import { assistantForget } from "./apps/assistant/engine";
import { logForget } from "./log";

export interface SessionState {
  id: number;
  profile: Profile;
  /** Kayıttaki renkle başlar, Görünüm penceresinden değişir. */
  color: string;
  info: ServerInfo;
  online: boolean;
}

export function App() {
  const [sessions, setSessions] = useState<SessionState[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [draft, setDraft] = useState({ name: "", color: "petrol" });

  const setOnline = useCallback(
    (id: number, online: boolean) => setSessions((all) => all.map((s) => (s.id === id ? { ...s, online } : s))),
    [],
  );
  // Bağlantı, oturum listeye girmeden (ya da yeniden bağlanma sürerken) kopabilir; o haber kaybolmasın.
  const closed = useRef(new Set<number>());
  const lost = useCallback((id: number) => {
    closed.current.add(id);
    setOnline(id, false);
  }, [setOnline]);
  useEffect(() => {
    const off = onSessionClosed(lost);
    return () => void off.then((f) => f());
  }, [lost]);
  const reconnect = useCallback(async (id: number) => {
    closed.current.delete(id);
    await api.reconnect(id);
    setOnline(id, !closed.current.has(id));
  }, [setOnline]);

  const leave = useCallback((id: number) => {
    void api.disconnect(id);
    logForget(id);
    assistantForget(id);
    setSessions((all) => {
      const rest = all.filter((s) => s.id !== id);
      setCurrent((c) => (c === id ? (rest.at(-1)?.id ?? null) : c));
      return rest;
    });
  }, []);

  const recolor = useCallback(
    (profile: string, color: string) => setSessions((all) => all.map((s) => (s.profile.id === profile ? { ...s, color } : s))),
    [],
  );

  const shown = sessions.find((s) => s.id === current);
  const name = (shown ? shown.info.hostname : draft.name) || "terdesk";
  const color = hexOf(shown ? shown.color : draft.color);

  // Kökte durmalı: menüler ve soru pencereleri de bu renkten türeyen değerleri kullanıyor.
  useLayoutEffect(() => document.documentElement.style.setProperty("--wall", color), [color]);
  useEffect(() => {
    document.title = shown ? `${shown.info.hostname} - TerDesk` : "TerDesk";
  }, [shown]);

  return (
    <div className="room">
      {/* Bağlanana kadar ham terminal yazısı, bağlanınca masaüstü yazısı: aynı harfler biçim değiştirir. */}
      <div className={`wall-name ${shown ? "is-desk" : ""}`} style={{ fontSize: `min(21vw, ${Math.round(150 / name.length)}vw)` }} aria-hidden="true">
        {name}
      </div>
      {sessions.map((s) => (
        <Desktop
          key={s.id}
          session={s}
          visible={s.id === current}
          sessions={sessions}
          onSwitch={setCurrent}
          onAdd={() => setCurrent(null)}
          onLeave={leave}
          onReconnect={reconnect}
          onLost={lost}
          onColor={recolor}
        />
      ))}
      {current === null && (
        <Connect
          onDraft={setDraft}
          onBack={sessions.length ? () => setCurrent(sessions.at(-1)!.id) : undefined}
          onConnected={(s) => {
            setSessions((all) => [...all, { ...s, online: !closed.current.has(s.id) }]);
            setCurrent(s.id);
          }}
        />
      )}
    </div>
  );
}
