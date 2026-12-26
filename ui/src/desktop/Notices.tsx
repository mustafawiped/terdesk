import { Download, Upload, X } from "lucide-react";
import { api } from "../ipc";
import { bytes } from "../lib/format";
import { t } from "../i18n";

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
      {p.transfers.map((item) => (
        <div key={item.id} className="notice transfer">
          {item.up ? <Upload size={16} /> : <Download size={16} />}
          <div>
            <span className="name">{item.name}</span>
            <progress value={item.total ? item.done : undefined} max={item.total || undefined} />
            <small>{bytes(item.done)}{item.total > 0 && ` / ${bytes(item.total)}`}</small>
          </div>
          <button className="icon-btn" aria-label={t("Cancel transfer of {0}", item.name)} title={t("Cancel transfer")} onClick={() => void api.cancelTransfer(item.id)}><X size={15} /></button>
        </div>
      ))}
      {p.notices.map((n) => (
        <div key={n.id} className={`notice ${n.kind}`} role={n.kind === "error" ? "alert" : undefined}>
          <span>{n.text}</span>
          <button className="icon-btn" aria-label={t("Dismiss notification")} onClick={() => p.onDismiss(n.id)}><X size={15} /></button>
        </div>
      ))}
    </div>
  );
}
