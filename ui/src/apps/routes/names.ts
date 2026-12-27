import { Box, Boxes, CircleHelp, Container, CornerUpRight, Folder, Network, Rocket, Route, Server, Split, SquareTerminal, TriangleAlert, Waypoints, type LucideIcon } from "lucide-react";
import type { Engine, Lane, Stop, Way } from "../../lib/flow";
import type { Endpoint, Site } from "../../lib/nginx";
import { plural, t } from "../../i18n";

export const END_ICON: Record<Endpoint["kind"], LucideIcon> = {
  container: Box, service: Boxes, project: Rocket, program: SquareTerminal, remote: Server, nobody: TriangleAlert, files: Folder, redirect: CornerUpRight, reply: CircleHelp, other: CircleHelp,
};
export const ENGINE_ICON: Record<Engine, LucideIcon> = { nginx: Waypoints, haproxy: Split, traefik: Route, swarm: Network, docker: Container };

export const siteName = (s: Pick<Site, "names">) => s.names[0] ?? t("Other addresses");
export const wayName = (w: Way) => w.names[0] ?? (w.site || !w.label ? t("Other addresses") : w.label);
/** "/api", "tam /giris", düzenli ifade olduğu gibi. */
export const lanePath = (l: Lane) => (l.extra ? `${l.path} (${l.extra})` : l.path);
export const pace = (n: number) => plural(n, "{0} request/min", "{0} requests/min");

const kind = (e: Endpoint) => ({
  container: t("Container"), service: t("Swarm service"), project: t("Project"), program: t("Program"), remote: t("Another server"), files: t("Files on the server"),
  redirect: t("Redirect"), reply: t("Fixed answer"), other: t("Other"), nobody: "",
})[e.kind];
export function endText(e: Endpoint): string {
  if (e.kind === "nobody") return t("Port {0}", e.port ?? "");
  return e.up === false ? t("{0}, stopped", kind(e)) : e.port ? `${kind(e)}, :${e.port}` : kind(e);
}
export function stopText(s: Stop, down: boolean): string {
  if (s.swarm) {
    const up = s.copies.filter((c) => c.state === "running").length;
    return s.want === null ? plural(up, "{0} copy running", "{0} copies running") : up === s.want ? plural(up, "{0} copy running", "{0} copies running") : t("{0} of {1} copies running", up, s.want);
  }
  if (s.end.kind === "nobody") return t("Port {0}", s.ports.join(", "));
  if (s.end.up === false) return t("{0}, stopped", kind(s.end));
  if (down) return t("{0}, not answering", kind(s.end));
  return s.ports.length ? `${kind(s.end)}, ${s.ports.map((p) => `:${p}`).join(", ")}` : kind(s.end);
}
