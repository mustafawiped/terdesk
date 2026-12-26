import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import { useDesk, useWin, useWinActive, type AppProps } from "../desk";
import { api, explain } from "../ipc";
import { t } from "../i18n";

export default function Terminal({ command, typed, onExit }: AppProps["terminal"]) {
  const desk = useDesk();
  const win = useWin();
  const front = useWinActive();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const [run, setRun] = useState(0);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const x = new XTerm({
      fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 14, lineHeight: 1.15, cursorBlink: true, scrollback: 5000,
      theme: {
        background: "#101a19", foreground: "#dfe8e5", cursor: "#f0b23c", cursorAccent: "#101a19", selectionBackground: "#3c5a56",
        black: "#26302e", red: "#ef8a75", green: "#8cc795", yellow: "#f0b23c", blue: "#86aee8", magenta: "#cf9bc6", cyan: "#7cc4c9", white: "#dfe8e5",
        brightBlack: "#7d8c88", brightRed: "#ffab98", brightGreen: "#aee0b5", brightYellow: "#ffd071", brightBlue: "#aac8f5", brightMagenta: "#e5bade", brightCyan: "#a3dde1", brightWhite: "#ffffff",
      },
    });
    const fit = new FitAddon();
    x.loadAddon(fit);
    x.open(host.current!);
    fit.fit();
    term.current = x;
    let pty: number | null = null;
    let gone = false;
    let over = false;

    // Seçim varken Ctrl+C kopyalar, yoksa sunucuya kesme gönderir. Ctrl+V tarayıcının yapıştırmasına bırakılır.
    x.attachCustomKeyEventHandler((e) => {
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
      const text = code === null ? t("Connection closed.") : command ? (code === 0 ? t("Done.") : t("The command ended with code {0}.", code)) : t("Session closed.");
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
      .ptyOpen(desk.id, x.cols, x.rows, command ?? null, {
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
          if (command)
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
    x.onTitleChange((title) => !command && title && win.setTitle(title));
    const o = new ResizeObserver(() => host.current!.offsetWidth > 0 && fit.fit());
    o.observe(host.current!);
    return () => {
      gone = true;
      o.disconnect();
      if (pty !== null && !over) void api.ptyClose(pty);
      x.dispose();
    };
    // Yalnızca "Yeni oturum" ile yeniden kurulur.
  }, [run]);

  useEffect(() => {
    if (front) term.current?.focus();
  }, [front, run]);

  return (
    <div className="terminal">
      <div ref={host} className="xterm-host" />
      {ended && !command && <button className="btn primary" onClick={() => { setEnded(false); setRun(run + 1); }}>{t("Start new session")}</button>}
    </div>
  );
}
