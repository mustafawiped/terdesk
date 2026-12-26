import { RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLive, usePoll, useWin } from "../desk";
import { explain, isCancelled } from "../ipc";

/** Bir komutun çıktısını kayıt olarak gösterir; istenirse kendini yeniler. `version` değişince yeniden okur. */
export function LogView({ command, sudo = false, version = 0 }: { command: string; sudo?: boolean; version?: number }) {
  const win = useWin();
  const { online } = useLive();
  const [text, setText] = useState<string | null>(null);
  const [admin, setAdmin] = useState(sudo);
  const [limited, setLimited] = useState(false);
  // Her sudo komutu sunucunun güvenlik kaydına yazılır; canlı izleme orayı doldurmasın diye yöneticiyken kapalı başlar.
  const [follow, setFollow] = useState(!sudo);
  const box = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  const seen = useRef(version);

  const load = useCallback(async (background = false) => {
    try {
      const r = await win.run(command, { sudo: admin, background });
      setLimited(/not seeing messages from other users|no journal files were opened due to insufficient permissions/i.test(r.stderr));
      setText(r.code !== 0 && !r.stdout ? explain({ kind: "other", message: r.stderr }) : r.stdout);
    } catch (e) {
      if (isCancelled(e)) setAdmin(false);
      else setText(explain(e));
    }
  }, [win, command, admin]);
  useEffect(() => {
    // Kullanıcının açtığı kayıt şeritte görünür, işlem sonrası tazeleme görünmez.
    const again = seen.current !== version;
    seen.current = version;
    if (online) void load(again);
  }, [load, online, version]);
  usePoll(() => load(true), 4000, follow);

  // En alttaysa yeni satırlarla birlikte kayar, yukarı bakılıyorsa yerinde durur.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [text]);

  return (
    <div className="log-view">
      <div className="toolbar">
        <h4>Kayıtlar</h4>
        {limited && !admin && <button className="btn" onClick={() => { setAdmin(true); setFollow(false); }}><ShieldCheck size={15} /> Tüm kayıtları yönetici olarak göster</button>}
        <label className="check"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Canlı izle</label>
        <button className="icon-btn" title="Yenile" aria-label="Kayıtları yenile" onClick={() => void load()}><RefreshCw size={15} /></button>
      </div>
      <pre ref={box} className="selectable" tabIndex={0} onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}>{text === null ? "Kayıtlar okunuyor…" : text.trim() || "Kayıt yok."}</pre>
    </div>
  );
}
