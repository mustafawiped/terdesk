// Bir sunucu masaüstünün pencerelere sunduğu ortak işlevler.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ExecResult, LocalFile, Profile } from "./ipc";
import { friendly } from "./ipc";
import { EXIT } from "./lib/shell";
import type { CpuTicks, Entry, ServerInfo, Stats, UpdateInfo } from "./lib/parse";
import type { ScreenWindow } from "./lib/assistant";
import type { FolderFile } from "./lib/project";
import { t } from "./i18n";

export interface RunOptions {
  sudo?: boolean;
  stdin?: string;
  timeout?: number;
  /** Düzenli yenileme: komut günlüğünde ayrı tutulur, pencerenin şeridini değiştirmez. */
  background?: boolean;
}

export interface LogItem {
  id: number;
  at: number;
  command: string;
  sudo: boolean;
  background: boolean;
  source: string;
  /** null: hâlâ çalışıyor ya da sonuç alınamadı. */
  code: number | null;
  ms: number | null;
  error: string;
}

export interface ConfirmOptions {
  title: string;
  body?: string;
  /** Onaylanırsa çalışacak komut, birebir. */
  command?: string;
  sudo?: boolean;
  action: string;
  danger?: boolean;
  /** Doluysa, kullanıcı bu metni yazmadan düğme açılmaz. */
  typed?: string;
}

export interface AskOptions {
  title: string;
  label: string;
  value?: string;
  action: string;
  validate?: (value: string) => string | null;
}

export interface Clipboard {
  entries: { path: string; name: string }[];
  mode: "copy" | "move";
  sudo: boolean;
}

export interface TerminalProps {
  /** Verilirse kabuk yerine bu komut çalışır. */
  command?: string;
  /** Kabuk açılınca satıra yazılır ama çalıştırılmaz. */
  typed?: string;
  title?: string;
  /** Oturum sunucuda yaşar: pencereyi kapatmak onu bitirmez. `again` süren oturuma yeniden bağlanır. */
  session?: { again: string };
  onExit?: (code: number | null) => void;
}

export interface AppProps {
  files: { path?: string; sudo?: boolean };
  editor: { path: string; sudo?: boolean };
  image: { path: string; sudo?: boolean };
  terminal: TerminalProps;
  monitor: null;
  services: null;
  updates: null;
  packages: null;
  /** `pick`: seçili gelecek kapsayıcının adı. */
  docker: { pick?: string };
  /** `drop`: masaüstüne bırakılan yerel klasör ve sunucuda bırakıldığı yer. */
  projects: { drop?: { path: string; dir: string } };
  /** `target`: bir alan adının bağlanacağı kapı; form onunla açılır. */
  routes: { target?: { port: number } };
  guard: null;
  /** `dir`: yeni oturum için öne çıkarılacak klasör. */
  code: { dir?: string };
  assistant: null;
  log: null;
  settings: null;
}
export type AppId = keyof AppProps;

export interface Desk {
  id: number;
  profile: Profile;
  info: ServerInfo;
  run(command: string, options?: RunOptions, source?: string): Promise<ExecResult>;
  open<A extends AppId>(app: A, props: AppProps[A]): void;
  confirm(o: ConfirmOptions): Promise<boolean>;
  ask(o: AskOptions): Promise<string | null>;
  toast(text: string, kind?: "info" | "error"): void;
  /** Açık pencereler, en öndeki başta; asistanın kendisi sayılmaz. */
  screen(): ScreenWindow[];
  /** Pencerede o an görünen yazı. Düzenleyici, resim ve küçültülmüş pencerede null. */
  look(window: number): string | null;
  /** Görev çubuğundaki güncelleme sayısını tazeler. */
  setUpdates(info: UpdateInfo): void;
  /** Dosyalar değişti: açık klasör pencereleri kendini yeniler. */
  touch(): void;
  clipboard: { get(): Clipboard | null; set(c: Clipboard | null): void };
  upload(files: LocalFile[], dir: string, sudo: boolean): Promise<void>;
  /** Yerel klasörden seçilen dosyaları tek arşiv olarak komuta gönderir; başarılıysa true. */
  uploadFolder(name: string, path: string, files: FolderFile[], command: string): Promise<boolean>;
  download(entry: Pick<Entry, "name" | "kind" | "size">, dir: string, sudo: boolean): Promise<void>;
}

export const DeskContext = createContext<Desk>(null!);
export const useDesk = () => useContext(DeskContext);

/** Masaüstünün rengi. `Desk` içinde olsaydı her renk denemesi açık pencerelerin hepsini yeniden yüklerdi. */
export interface Wall {
  color: string;
  setColor(color: string): void;
}
export const WallContext = createContext<Wall>(null!);

export interface Live {
  online: boolean;
  /** Masaüstü ekranda mı? Arkadaki sunucular boşuna yoklanmaz. */
  visible: boolean;
  touched: number;
  updates: UpdateInfo | null;
}
/** Üç saniyede bir değişir. `Live` içinde olsaydı her ölçüm bütün açık pencereleri yeniden çizdirirdi. */
export interface Meters {
  stats: Stats | null;
  history: Sample[];
}
export interface Sample {
  at: number;
  cpu: number;
  mem: number;
  rx: number;
  tx: number;
  cores: number[];
  ticks: CpuTicks;
}
export const LiveContext = createContext<Live>(null!);
export const useLive = () => useContext(LiveContext);
export const MetersContext = createContext<Meters>({ stats: null, history: [] });
export const useMeters = () => useContext(MetersContext);

export interface WinApi {
  id: number;
  /** Komutu çalıştırır ve pencerenin altındaki şeritte gösterir. */
  run(command: string, options?: RunOptions): Promise<ExecResult>;
  setTitle(title: string): void;
  setAdmin(on: boolean): void;
  /** false dönerse pencere kapanmaz. */
  setGuard(guard: (() => Promise<boolean>) | null): void;
  close(): void;
}
export const WinContext = createContext<WinApi>(null!);
export const useWin = () => useContext(WinContext);
export const WinActiveContext = createContext(false);
export const useWinActive = () => useContext(WinActiveContext);

/** Çıkış kodu sıfır değilse anlaşılır bir hata fırlatır. */
export function must(r: ExecResult): ExecResult {
  if (r.code === EXIT.exists) throw new Error(t("An item with this name already exists."));
  if (r.code !== 0) throw new Error(friendly(r.stderr) || t("The command ended with code {0}.", r.code));
  return r;
}

/** Pencere açıkken ve sunucu bağlıyken düzenli çalışır; biri bitmeden yenisi başlamaz. */
export function usePoll(work: () => Promise<void>, ms: number, enabled = true) {
  const { online, visible } = useLive();
  const latest = useRef(work);
  latest.current = work;
  const on = enabled && online && visible;
  useEffect(() => {
    if (!on) return;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      try {
        await latest.current();
      } catch {
        // Tek bir yoklamanın kaçması önemli değil; kopma ayrıca bildirilir.
      }
      if (!stopped) timer = window.setTimeout(tick, ms);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [on, ms]);
}

/** Bir işi yürütürken düğmeleri kapatmak için. */
export function useBusy(): [boolean, <T>(work: () => Promise<T>) => Promise<T>] {
  const [n, setN] = useState(0);
  return [
    n > 0,
    async (work) => {
      setN((v) => v + 1);
      try {
        return await work();
      } finally {
        setN((v) => v - 1);
      }
    },
  ];
}
