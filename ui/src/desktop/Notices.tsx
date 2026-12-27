import { Download, Upload, X } from "lucide-react";
import { api } from "../ipc";
import { useExits } from "../hooks";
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
  const transfers = useExits(p.transfers, (x) => x.id);
  const notices = useExits(p.notices, (x) => x.id);
  return (
    <div className="notices" aria-live="polite">
      {transfers.map(({ item, leaving }) => (
        <div key={item.id} className={`notice transfer ${leaving ? "leaving" : ""}`} inert={leaving}>
          {item.up ? <Upload size={16} /> : <Download size={16} />}
          <div>
            <span className="name">{item.name}</span>
            <progress value={item.total ? item.done : undefined} max={item.total || undefined} />
            <small>{bytes(item.done)}{item.total > 0 && ` / ${bytes(item.total)}`}</small>
          </div>
          <button className="icon-btn" aria-label={t("Cancel transfer of {0}", item.name)} title={t("Cancel transfer")} onClick={() => void api.cancelTransfer(item.id)}><X size={15} /></button>
        </div>
      ))}
      {notices.map(({ item: n, leaving }) => (
        <div key={n.id} className={`notice ${n.kind} ${leaving ? "leaving" : ""}`} inert={leaving} role={n.kind === "error" && !leaving ? "alert" : undefined}>
          <span>{n.text}</span>
          <button className="icon-btn" aria-label={t("Dismiss notification")} onClick={() => p.onDismiss(n.id)}><X size={15} /></button>
        </div>
      ))}
    </div>
  );
}
