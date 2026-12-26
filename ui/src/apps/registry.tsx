import {
  Activity, ArrowUpCircle, Boxes, Container, FileText, Folder, Image, ListTree, ScrollText, SquareTerminal, type LucideIcon,
} from "lucide-react";
import { lazy, type ComponentType } from "react";
import type { AppId, AppProps } from "../desk";
import type { ServerInfo } from "../lib/parse";
import { basename } from "../lib/shell";
import { Docker } from "./docker/Docker";
import { Files } from "./Files";
import { ImageView } from "./ImageView";
import { Log } from "./Log";
import { Monitor } from "./Monitor";
import { Packages } from "./Packages";
import { Services } from "./Services";
import { Updates } from "./Updates";

const Terminal = lazy(() => import("./Terminal"));
const Editor = lazy(() => import("./Editor"));

export interface AppDef<A extends AppId> {
  name: string;
  icon: LucideIcon;
  size: [number, number];
  view: ComponentType<AppProps[A]>;
  title(props: AppProps[A]): string;
  /** Aynı anahtarlı pencere açıksa yenisi açılmaz, o öne gelir. */
  only?(props: AppProps[A]): string;
  /** Görev çubuğunda durur. */
  pinned?: boolean;
  /** Sunucuda bu komut yoksa uygulama gösterilmez. */
  needs?: string;
}

const none = () => ({}) as never;

export const APPS: { [A in AppId]: AppDef<A> } = {
  files: { name: "Dosyalar", icon: Folder, size: [880, 560], view: Files, title: () => "Dosyalar", pinned: true },
  terminal: { name: "Terminal", icon: SquareTerminal, size: [820, 500], view: Terminal, title: (p) => p.title ?? "Terminal", pinned: true },
  monitor: { name: "Sistem", icon: Activity, size: [900, 620], view: Monitor, title: () => "Sistem", only: () => "", pinned: true },
  services: { name: "Servisler", icon: ListTree, size: [960, 600], view: Services, title: () => "Servisler", only: () => "", pinned: true, needs: "systemctl" },
  updates: { name: "Güncellemeler", icon: ArrowUpCircle, size: [820, 620], view: Updates, title: () => "Güncellemeler", only: () => "", pinned: true, needs: "apt-get" },
  packages: { name: "Paketler", icon: Boxes, size: [860, 580], view: Packages, title: () => "Paketler", only: () => "", pinned: true, needs: "apt-get" },
  docker: { name: "Docker", icon: Container, size: [1020, 620], view: Docker, title: () => "Docker", only: () => "", pinned: true, needs: "docker" },
  log: { name: "Komut günlüğü", icon: ScrollText, size: [820, 520], view: Log, title: () => "Komut günlüğü", only: () => "", pinned: true },
  editor: { name: "Düzenleyici", icon: FileText, size: [860, 600], view: Editor, title: (p) => basename(p.path), only: (p) => p.path },
  image: { name: "Resim", icon: Image, size: [760, 560], view: ImageView, title: (p) => basename(p.path), only: (p) => p.path },
};

export const EMPTY_PROPS: { [A in AppId]: () => AppProps[A] } = {
  files: () => ({}), terminal: () => ({}), monitor: () => null, services: () => null, updates: () => null, packages: () => null,
  docker: () => null, log: () => null, editor: none, image: none,
};

export const pinnedApps = (info: ServerInfo) =>
  (Object.keys(APPS) as AppId[]).filter((id) => APPS[id].pinned && (!APPS[id].needs || info.tools.has(APPS[id].needs!)));
