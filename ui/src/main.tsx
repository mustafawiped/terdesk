import { createRoot } from "react-dom/client";
import "@fontsource-variable/recursive/full.css";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { App } from "./App";
import { lang } from "./i18n";
import { prefs, zoom } from "./prefs";

document.documentElement.lang = lang;

// Tarayıcının kendi sağ tık menüsü masaüstü hissini bozar; yazı alanlarında kalsın.
addEventListener("contextmenu", (e) => {
  if (!(e.target as HTMLElement).closest("input, textarea, .cm-editor, .selectable")) e.preventDefault();
});
// Pencerenin dışına bırakılan dosya sayfayı değiştirmesin.
for (const type of ["dragover", "drop"]) addEventListener(type, (e) => e.preventDefault());

const start = () => createRoot(document.getElementById("root")!).render(<App />);
// Ölçek ilk çizimden önce yerleşir, yoksa ekran açılırken boyut değiştirirdi.
if (prefs().text === "normal") start();
else void Promise.resolve().then(() => zoom(prefs().text)).then(start, start);
