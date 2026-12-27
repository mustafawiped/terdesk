import {
  Activity, ArrowUpCircle, Boxes, CodeXml, Container, FileText, Folder, Image, ListTree, Palette, Rocket, ScrollText, ShieldCheck, Sparkles, SquareTerminal, Waypoints, type LucideIcon,
} from "lucide-react";
import { lazy, type ComponentType } from "react";
import type { AppId, AppProps } from "../desk";
import type { ServerInfo } from "../lib/parse";
import { basename } from "../lib/shell";
import { AssistantWindow } from "./assistant/Assistant";
import { Docker } from "./docker/Docker";
import { Files } from "./Files";
import { ImageView } from "./ImageView";
import { Log } from "./Log";
import { Monitor } from "./Monitor";
import { Packages } from "./Packages";
import { Projects } from "./projects/Projects";
import { Routes } from "./routes/Routes";
import { Services } from "./Services";
import { Settings } from "./settings/Settings";
import { Updates } from "./Updates";
import { t } from "../i18n";

const Terminal = lazy(() => import("./Terminal"));
const Editor = lazy(() => import("./Editor"));
const Guard = lazy(() => import("./guard/Guard"));
const Code = lazy(() => import("./code/Code"));

export interface AppDef<A extends AppId> {
  name: string;
  icon: LucideIcon;
  /** Simge karosunun rengi ve üstündeki çizginin rengi. */
  tint: [string, string];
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
  files: { name: t("Files"), icon: Folder, tint: ["#f0b23c", "#3b2600"], size: [880, 560], view: Files, title: () => t("Files"), pinned: true },
  terminal: { name: t("Terminal"), icon: SquareTerminal, tint: ["#111b1a", "#8fe0a8"], size: [820, 500], view: Terminal, title: (p) => p.title ?? t("Terminal"), pinned: true },
  monitor: { name: t("System"), icon: Activity, tint: ["#1f8a70", "#fff"], size: [900, 620], view: Monitor, title: () => t("System"), only: () => "", pinned: true },
  services: { name: t("Services"), icon: ListTree, tint: ["#4a6076", "#fff"], size: [960, 600], view: Services, title: () => t("Services"), only: () => "", pinned: true, needs: "systemctl" },
  updates: { name: t("Updates"), icon: ArrowUpCircle, tint: ["#2f7d3f", "#fff"], size: [820, 620], view: Updates, title: () => t("Updates"), only: () => "", pinned: true, needs: "apt-get" },
  packages: { name: t("Packages"), icon: Boxes, tint: ["#a5642a", "#fff"], size: [860, 580], view: Packages, title: () => t("Packages"), only: () => "", pinned: true, needs: "apt-get" },
  docker: { name: "Docker", icon: Container, tint: ["#1c74bd", "#fff"], size: [1020, 620], view: Docker, title: () => "Docker", only: () => "", retarget: true, pinned: true, needs: "docker" },
  projects: { name: t("Projects"), icon: Rocket, tint: ["#c4482f", "#fff"], size: [1040, 680], view: Projects, title: () => t("Projects"), only: () => "", retarget: true, pinned: true, needs: "systemctl" },
  routes: { name: t("Routing"), icon: Waypoints, tint: ["#0c7c8c", "#fff"], size: [1240, 760], view: Routes, title: () => t("Routing"), only: () => "", retarget: true, pinned: true, needs: "systemctl" },
  guard: { name: t("Security"), icon: ShieldCheck, tint: ["#5b4bb0", "#fff"], size: [980, 720], view: Guard, title: () => t("Security"), only: () => "", pinned: true, needs: "systemctl" },
  code: { name: t("Code sessions"), icon: CodeXml, tint: ["#26435f", "#ffd38a"], size: [980, 720], view: Code, title: () => t("Code sessions"), only: () => "", retarget: true, pinned: true },
  assistant: { name: t("Assistant"), icon: Sparkles, tint: ["#23312f", "#f0b23c"], size: [520, 700], view: AssistantWindow, title: () => t("Assistant"), only: () => "", pinned: true },
  log: { name: t("Command log"), icon: ScrollText, tint: ["#66756f", "#fff"], size: [820, 520], view: Log, title: () => t("Command log"), only: () => "", pinned: true },
  settings: { name: t("Appearance"), icon: Palette, tint: ["#b0436a", "#fff"], size: [780, 700], view: Settings, title: () => t("Appearance"), only: () => "", pinned: true },
  editor: { name: t("Editor"), icon: FileText, tint: ["#3f5fa0", "#fff"], size: [860, 600], view: Editor, title: (p) => basename(p.path), only: (p) => p.path },
  image: { name: t("Image"), icon: Image, tint: ["#8a7a2a", "#fff"], size: [760, 560], view: ImageView, title: (p) => basename(p.path), only: (p) => p.path },
};

export const EMPTY_PROPS: { [A in AppId]: () => AppProps[A] } = {
  files: () => ({}), terminal: () => ({}), monitor: () => null, services: () => null, updates: () => null, packages: () => null,
  docker: () => ({}), projects: () => ({}), routes: () => ({}), guard: () => null, code: () => ({}), assistant: () => null, log: () => null, settings: () => null, editor: none, image: none,
};

/** Görev çubuğunda durabilenlerin hepsi, bu sunucuda komutu olmayanlar da içinde. */
export const PINNABLE = (Object.keys(APPS) as AppId[]).filter((id) => APPS[id].pinned);
export const pinnedApps = (info: ServerInfo) =>
  (Object.keys(APPS) as AppId[]).filter((id) => APPS[id].pinned && (!APPS[id].needs || info.tools.has(APPS[id].needs!)));
