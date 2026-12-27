import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal as XTerm } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import { useDesk, useWin, useWinActive, type AppProps } from "../desk";
import { api, explain } from "../ipc";
import { prefs, usePrefs } from "../prefs";
import { cleanTitle } from "../lib/code";
import { t } from "../i18n";

export default function Terminal({ command, typed, title, session, onExit }: AppProps["terminal"]) {
  const desk = useDesk();
  const win = useWin();
  const front = useWinActive();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fitting = useRef<FitAddon | null>(null);
  const { terminalText } = usePrefs();
  const [run, setRun] = useState(0);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const visit = (url: string) => void api.openSite(url).catch((e) => desk.toast(explain(e), "error"));
    const x = new XTerm({
      // Görünen yazısı adresinden farklı olabilen bağlantılar: farklıysa önce gideceği yer gösterilir.
      linkHandler: { activate: (_, url, { start, end }) => start.y === end.y && x.buffer.active.getLine(start.y - 1)?.translateToString(true, start.x - 1, end.x) === url ? visit(url) : void desk.confirm({ title: t("Open this address in your browser?"), body: url, action: t("Open") }).then((ok) => ok && visit(url)) },
      fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: prefs().terminalText, lineHeight: 1.15, cursorBlink: true, scrollback: 5000,
      theme: {
        background: "#101a19", foreground: "#dfe8e5", cursor: "#f0b23c", cursorAccent: "#101a19", selectionBackground: "#3c5a56",
        black: "#26302e", red: "#ef8a75", green: "#8cc795", yellow: "#f0b23c", blue: "#86aee8", magenta: "#cf9bc6", cyan: "#7cc4c9", white: "#dfe8e5",
        brightBlack: "#7d8c88", brightRed: "#ffab98", brightGreen: "#aee0b5", brightYellow: "#ffd071", brightBlue: "#aac8f5", brightMagenta: "#e5bade", brightCyan: "#a3dde1", brightWhite: "#ffffff",
      },
    });
    const fit = new FitAddon();
    x.loadAddon(fit);
    x.loadAddon(new WebLinksAddon((_, url) => visit(url)));
    x.open(host.current!);
    fit.fit();
    term.current = x;
    fitting.current = fit;
    let pty: number | null = null;
    let gone = false;
    let over = false;

    // Seçim varken Ctrl+C kopyalar, yoksa sunucuya kesme gönderir. Ctrl+V tarayıcının yapıştırmasına bırakılır.
    x.attachCustomKeyEventHandler((e) => {
      // Terminal, Shift+Enter ile Enter'ı ayıramaz; Claude Code alt satıra geçmeyi Ctrl+J ile de anlar.
      if (session && e.key === "Enter" && e.shiftKey) {
        if (e.type === "keydown" && pty !== null && !over) void api.ptyWrite(pty, "\n");
        e.preventDefault();
        return false;
      }
      if (e.type !== "keydown" || !e.ctrlKey || e.altKey) return true;
      if (e.code === "KeyC" && (e.shiftKey || x.hasSelection())) {
        void navigator.clipboard.writeText(x.getSelection());
        x.clearSelection();
        e.preventDefault();
        return false;
      }
      return e.code !== "KeyV";
    });

    const finish = (code: number | null) => {
      if (gone) return;
      over = true;
      const text = session ? t("Left the session. If it was not finished, it goes on running on the server.") : code === null ? t("Connection closed.") : command ? (code === 0 ? t("Done.") : t("The command ended with code {0}.", code)) : t("Session closed.");
      x.write(`\r\n\x1b[90m${text}\x1b[0m\r\n`);
      x.options.cursorBlink = false;
      win.setGuard(null);
      setEnded(true);
      onExit?.(code);
    };
    // İşlenen çıktı toplu bildirilir; bildirilmeyen birikince sunucudan okuma durur ve Ctrl+C gecikmez.
    let seen = 0;
    const ack = () => {
      if (pty === null || over || seen < 64 * 1024) return;
      void api.ptyAck(pty, seen);
      seen = 0;
    };
    let first = true;
    api
      .ptyOpen(desk.id, x.cols, x.rows, (run > 0 && session?.again) || (command ?? null), {
        data: (d) => {
          x.write(d, () => {
            seen += d.length;
            ack();
          });
          if (first && typed && pty !== null) type(pty);
          first = false;
        },
        exit: finish,
      })
      .then(
        (id) => {
          if (gone) return void api.ptyClose(id);
          pty = id;
          ack();
          if (!first && typed) type(id);
          if (command && !session)
            win.setGuard(() => desk.confirm({ title: t("The command is still running"), body: t("Closing the window interrupts the command."), command, action: t("Close anyway"), danger: true }));
        },
        (e) => {
          x.write(`\x1b[91m${explain(e)}\x1b[0m\r\n`);
          over = true;
          setEnded(true);
        },
      );
    let wrote = false;
    const type = (id: number) => {
      if (wrote) return;
      wrote = true;
      // Satır sonu içeren metin yazılırken kendiliğinden çalışırdı; o yüzden yazılmaz.
      if (/[\x00-\x1f\x7f]/.test(typed!)) desk.toast(t("This command has several lines, so it was not typed into the terminal. You can copy and paste it."), "error");
      else void api.ptyWrite(id, typed!);
    };

    x.onData((d) => pty !== null && !over && void api.ptyWrite(pty, d));
    x.onResize(({ cols, rows }) => pty !== null && !over && void api.ptyResize(pty, cols, rows));
    x.onTitleChange((now) => {
      if (session) win.setTitle([title, cleanTitle(now, desk.info.hostname)].filter(Boolean).join(": "));
      else if (!command && now) win.setTitle(now);
    });
    // tmux fareyi kendi kullanır; onunla seçilen yazı panoya buradan geçer. Okuma isteği ("?") yanıtsız kalır.
    if (session) x.parser.registerOscHandler(52, (data) => {
      const text = data.slice(data.indexOf(";") + 1);
      if (text && text !== "?") {
        try {
          void navigator.clipboard.writeText(new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)))).catch(() => {});
        } catch { /* Bozuk veri: pano değişmez. */ }
      }
      return true;
    });
    const o = new ResizeObserver(() => (host.current?.offsetWidth ?? 0) > 0 && fit.fit());
    o.observe(host.current!);
    return () => {
      gone = true;
      o.disconnect();
      if (pty !== null && !over) void api.ptyClose(pty);
      x.dispose();
    };
    // Yalnızca "Yeni oturum" ile yeniden kurulur.
  }, [run]);

  // Yazı boyu değişince satır ve sütun sayısı da değişir.
  useEffect(() => {
    if (!term.current || term.current.options.fontSize === terminalText) return;
    term.current.options.fontSize = terminalText;
    if (host.current?.offsetWidth) fitting.current?.fit();
  }, [terminalText]);

  useEffect(() => {
    if (front) term.current?.focus();
  }, [front, run]);

  return (
    <div className="terminal">
      <div ref={host} className="xterm-host" />
      {ended && (!command || session) && <button className="btn primary" onClick={() => { setEnded(false); setRun(run + 1); }}>{session ? t("Connect again") : t("Start new session")}</button>}
    </div>
  );
}
