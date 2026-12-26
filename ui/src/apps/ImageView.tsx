import { useEffect, useState } from "react";
import { must, useWin, type AppProps } from "../desk";
import { explain } from "../ipc";
import { EXIT, readImage } from "../lib/shell";

const TYPES: Record<string, string> = { jpg: "jpeg", ico: "x-icon" };

export function ImageView({ path, sudo }: AppProps["image"]) {
  const win = useWin();
  const [src, setSrc] = useState("");
  const [note, setNote] = useState("Resim getiriliyor…");
  useEffect(() => {
    win.run(readImage(path), { sudo, timeout: 120 }).then(
      (r) => {
        if (r.code === EXIT.tooBig) return setNote("Bu resim 10 MB'tan büyük. Görmek için indir.");
        const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
        setSrc(`data:image/${TYPES[ext] ?? ext};base64,${must(r).stdout}`);
      },
    ).catch((e) => setNote(explain(e)));
  }, [win, path, sudo]);
  return src ? <img className="image-view" src={src} alt={path} onError={() => { setSrc(""); setNote("Bu dosya resim olarak açılamadı."); }} /> : <p className="empty">{note}</p>;
}
