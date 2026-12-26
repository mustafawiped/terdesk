import {
  Activity, ArrowUpCircle, Boxes, Container, FileText, Folder, Image, ListTree, Rocket, ScrollText, SquareTerminal, type LucideIcon,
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
import { Projects } from "./projects/Projects";
import { Services } from "./Services";
import { Updates } from "./Updates";
import { t } from "../i18n";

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
  /** Açık pencere öne gelirken yeni bilgileri de alır. */
  retarget?: boolean;
  /** Görev çubuğunda durur. */
  pinned?: boolean;
  /** Sunucuda bu komut yoksa uygulama gösterilmez. */
  needs?: string;
}

const none = () => ({}) as never;

export const APPS: { [A in AppId]: AppDef<A> } = {
  files: { name: t("Files"), icon: Folder, size: [880, 560], view: Files, title: () => t("Files"), pinned: true },
  terminal: { name: t("Terminal"), icon: SquareTerminal, size: [820, 500], view: Terminal, title: (p) => p.title ?? t("Terminal"), pinned: true },
  monitor: { name: t("System"), icon: Activity, size: [900, 620], view: Monitor, title: () => t("System"), only: () => "", pinned: true },
  services: { name: t("Services"), icon: ListTree, size: [960, 600], view: Services, title: () => t("Services"), only: () => "", pinned: true, needs: "systemctl" },
  updates: { name: t("Updates"), icon: ArrowUpCircle, size: [820, 620], view: Updates, title: () => t("Updates"), only: () => "", pinned: true, needs: "apt-get" },
  packages: { name: t("Packages"), icon: Boxes, size: [860, 580], view: Packages, title: () => t("Packages"), only: () => "", pinned: true, needs: "apt-get" },
  docker: { name: "Docker", icon: Container, size: [1020, 620], view: Docker, title: () => "Docker", only: () => "", pinned: true, needs: "docker" },
  projects: { name: t("Projects"), icon: Rocket, size: [1040, 680], view: Projects, title: () => t("Projects"), only: () => "", retarget: true, pinned: true, needs: "systemctl" },
  log: { name: t("Command log"), icon: ScrollText, size: [820, 520], view: Log, title: () => t("Command log"), only: () => "", pinned: true },
  editor: { name: t("Editor"), icon: FileText, size: [860, 600], view: Editor, title: (p) => basename(p.path), only: (p) => p.path },
  image: { name: t("Image"), icon: Image, size: [760, 560], view: ImageView, title: (p) => basename(p.path), only: (p) => p.path },
};

export const EMPTY_PROPS: { [A in AppId]: () => AppProps[A] } = {
  files: () => ({}), terminal: () => ({}), monitor: () => null, services: () => null, updates: () => null, packages: () => null,
  docker: () => null, projects: () => ({}), log: () => null, editor: none, image: none,
};

export const pinnedApps = (info: ServerInfo) =>
  (Object.keys(APPS) as AppId[]).filter((id) => APPS[id].pinned && (!APPS[id].needs || info.tools.has(APPS[id].needs!)));
