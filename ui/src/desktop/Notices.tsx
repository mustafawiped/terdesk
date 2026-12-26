import { Download, Upload, X } from "lucide-react";
import { api } from "../ipc";
import { bytes } from "../lib/format";

export interface Notice {
  id: number;
  text: string;
  kind: "info" | "error";
}
export interface TransferItem {
  id: string;
  name: string;
  /** 0: boyutu önceden bilinmiyor. */
  total: number;
  done: number;
  up: boolean;
}

export function Notices(p: { notices: Notice[]; transfers: TransferItem[]; onDismiss(id: number): void }) {
  return (
    <div className="notices" aria-live="polite">
      {p.transfers.map((t) => (
        <div key={t.id} className="notice transfer">
          {t.up ? <Upload size={16} /> : <Download size={16} />}
          <div>
            <span className="name">{t.name}</span>
            <progress value={t.total ? t.done : undefined} max={t.total || undefined} />
            <small>{bytes(t.done)}{t.total > 0 && ` / ${bytes(t.total)}`}</small>
          </div>
          <button className="icon-btn" aria-label={`${t.name} aktarımını iptal et`} title="İptal et" onClick={() => void api.cancelTransfer(t.id)}><X size={15} /></button>
        </div>
      ))}
      {p.notices.map((n) => (
        <div key={n.id} className={`notice ${n.kind}`} role={n.kind === "error" ? "alert" : undefined}>
          <span>{n.text}</span>
          <button className="icon-btn" aria-label="Bildirimi kapat" onClick={() => p.onDismiss(n.id)}><X size={15} /></button>
        </div>
      ))}
    </div>
  );
}
