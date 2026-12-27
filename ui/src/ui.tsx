import { Check, type LucideIcon } from "lucide-react";
import { Component, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Entry } from "./lib/parse";
import { t } from "./i18n";

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  dot?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  keys?: string;
  run(): void;
}
export interface MenuState {
  x: number;
  y: number;
  /** Yukarı doğru açılır; y alt kenardır. */
  up?: boolean;
  items: (MenuItem | null)[];
}

export function Menu({ x, y, up, items, onClose }: MenuState & { onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = ref.current!;
    setPos({
      left: Math.max(4, Math.min(x, innerWidth - w - 4)),
      top: Math.max(4, Math.min(up ? y - h : y, innerHeight - h - 4)),
    });
    ref.current!.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [x, y, up]);
  useEffect(() => {
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    addEventListener("pointerdown", away, true);
    addEventListener("blur", onClose);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("blur", onClose);
    };
  }, [onClose]);
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") return onClose();
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const i = all.indexOf(document.activeElement as HTMLElement);
    all.at((i + (e.key === "ArrowDown" ? 1 : -1)) % all.length)?.focus();
  };
  return createPortal(
    <div ref={ref} className={`menu ${up ? "up" : ""}`} role="menu" style={pos} onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}>
      {items.map((m, i) =>
        m === null ? <hr key={i} /> : (
          <button key={i} role="menuitem" disabled={m.disabled} className={m.danger ? "danger" : ""} onClick={() => { onClose(); m.run(); }}>
            {m.dot ? <i className="dot" style={{ background: m.dot }} /> : m.icon ? <m.icon size={16} /> : <i className="dot" />}
            <span>{m.label}</span>
            {m.checked && <Check size={15} />}
            {m.keys && <kbd>{m.keys}</kbd>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}

/** Okunurken: rayların üzerinde ilerleyen işaretler. */
export function Loading({ text }: { text: string }) {
  return <div className="empty"><i className="tracks" aria-hidden="true"><b /><b /><b /></i><p>{text}</p></div>;
}

export function EntryIcon({ entry, size = 20 }: { entry: Pick<Entry, "kind" | "link" | "mode" | "name">; size?: number }) {
  const script = entry.kind === "file" && /[1357]/.test(entry.mode.slice(-3));
  return (
    <svg className={`entry-icon ${entry.kind}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {entry.kind === "dir" ? (
        <>
          <path className="back" d="M2.5 6A1.8 1.8 0 0 1 4.3 4.2h4.6c.5 0 1 .2 1.3.6l1.2 1.4h8.3A1.8 1.8 0 0 1 21.500 8v3h-19z" />
          <path className="front" d="M2.500 9.300h19v8.700a1.800 1.800 0 0 1-1.800 1.800H4.300A1.800 1.800 0 0 1 2.500 18z" />
        </>
      ) : (
        <>
          <path className="page" d="M5 3.800A1.300 1.300 0 0 1 6.300 2.500h8L19 7.200v13a1.300 1.300 0 0 1-1.300 1.300H6.300A1.300 1.300 0 0 1 5 20.200z" />
          <path className="fold" d="M14.300 2.500 19 7.200h-3.700a1 1 0 0 1-1-1z" />
          {script ? <path className="ink" d="m8.300 11.500 2.500 2.300-2.500 2.300M12.300 16.700h3.200" /> : <path className="ink" d="M8.200 11.500h7.600M8.200 14.300h7.600M8.200 17.100h4.600" />}
        </>
      )}
      {entry.link !== null && <g className="link"><circle cx="6" cy="18.500" r="4.500" /><path d="M4.300 20.200 7.500 17M5 16.800h2.700v2.700" /></g>}
    </svg>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty" role="alert">
        <p>{t("Something went wrong in this window: {0}", this.state.error.message)}</p>
        <button className="btn" onClick={() => this.setState({ error: null })}>{t("Try again")}</button>
      </div>
    );
  }
}
