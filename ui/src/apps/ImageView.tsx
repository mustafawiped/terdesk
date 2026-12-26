import { useEffect, useState } from "react";
import { must, useWin, type AppProps } from "../desk";
import { explain } from "../ipc";
import { EXIT, readImage } from "../lib/shell";
import { t } from "../i18n";

const TYPES: Record<string, string> = { jpg: "jpeg", ico: "x-icon" };

export function ImageView({ path, sudo }: AppProps["image"]) {
  const win = useWin();
  const [src, setSrc] = useState("");
  const [note, setNote] = useState(t("Loading image…"));
  useEffect(() => {
    win.run(readImage(path), { sudo, timeout: 120 }).then(
      (r) => {
        if (r.code === EXIT.tooBig) return setNote(t("This image is over 10 MB. Download it to view it."));
        const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
        setSrc(`data:image/${TYPES[ext] ?? ext};base64,${must(r).stdout}`);
      },
    ).catch((e) => setNote(explain(e)));
  }, [win, path, sudo]);
  return src ? <img className="image-view" src={src} alt={path} onError={() => { setSrc(""); setNote(t("This file could not be opened as an image.")); }} /> : <p className="empty">{note}</p>;
}
