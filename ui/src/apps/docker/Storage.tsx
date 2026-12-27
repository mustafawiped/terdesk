import { FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { must, useDesk, useWin } from "../../desk";
import { byName } from "../../lib/format";
import { parseImages, parseNetworks, parseUsage, parseVolumes, parseVolumeSizes, type Container } from "../../lib/parse";
import * as sh from "../../lib/shell";
import { useDocker, useListing } from "./shared";
import { Loading } from "../../ui";
import { t } from "../../i18n";

const usedBy = (all: Container[]) => (all.length ? t("Used by: {0}", all.map((c) => c.name).join(", ")) : t("Not in use"));

export function Volumes() {
  const desk = useDesk();
  const win = useWin();
  const d = useDocker();
  const { data, problem } = useListing(sh.volumes(), parseVolumes);
  const [sizes, setSizes] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let gone = false;
    win.run(sh.volumeSizes(), { sudo: d.admin, background: true, timeout: 300 }).then((r) => !gone && setSizes(parseVolumeSizes(must(r).stdout))).catch(() => {});
    return () => void (gone = true);
  }, [win, d.admin, d.version]);

  if (problem) return <p className="empty">{problem}</p>;
  if (!data) return <Loading text={t("Reading volumes…")} />;
  if (data.length === 0) return <p className="empty">{t("This server has no Docker volumes.")}</p>;
  return (
    <div className="rows">
      {[...data].sort((a, b) => byName(a.name, b.name)).map((v) => {
        const users = d.containers.filter((c) => c.volumes.includes(v.name));
        return (
          <div key={v.name} className="item">
            <span><b>{v.name}</b><small>{usedBy(users)}</small></span>
            <small>{sizes.get(v.name) ?? ""}</small>
            <button className="icon-btn" title={t("Open its files as administrator")} aria-label={t("Open the files of volume {0}", v.name)} onClick={() => desk.open("files", { path: v.path, sudo: true })}><FolderOpen size={16} /></button>
            <button className="icon-btn" disabled={d.busy || users.length > 0} title={users.length ? t("Delete the containers using it first") : t("Delete volume")} aria-label={t("Delete volume {0}", v.name)}
              onClick={() => void d.act(sh.volumeRemove(v.name), t("{0} deleted", v.name), {
                title: t("Delete {0}?", v.name), body: t("All data in the volume is deleted permanently. This cannot be undone."), action: t("Delete permanently"), danger: true, typed: v.name,
              })}><Trash2 size={15} /></button>
          </div>
        );
      })}
    </div>
  );
}

const BUILT_IN = new Set(["bridge", "host", "none"]);

export function Networks() {
  const d = useDocker();
  const { data, problem } = useListing(sh.networks(), parseNetworks);
  if (problem) return <p className="empty">{problem}</p>;
  if (!data) return <Loading text={t("Reading networks…")} />;
  return (
    <div className="rows">
      {[...data].sort((a, b) => Number(BUILT_IN.has(a.name)) - Number(BUILT_IN.has(b.name)) || byName(a.name, b.name)).map((n) => {
        const users = d.containers.filter((c) => c.networks.includes(n.name));
        const fixed = BUILT_IN.has(n.name);
        return (
          <div key={n.id} className="item">
            <span><b>{n.name}</b><small>{fixed && !users.length ? t("Docker's own network") : usedBy(users)}</small></span>
            <small>{n.driver}</small>
            {!fixed && (
              <button className="icon-btn" disabled={d.busy || users.length > 0} title={users.length ? t("Delete the containers using it first") : t("Delete network")} aria-label={t("Delete network {0}", n.name)}
                onClick={() => void d.act(sh.networkRemove(n.name), t("{0} deleted", n.name), { title: t("Delete network {0}?", n.name), action: t("Delete"), danger: true })}><Trash2 size={15} /></button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const some = (names: string[]) => (names.length > 12 ? t("{0} and {1} more", names.slice(0, 12).join(", "), names.length - 12) : names.join(", "));

export function Cleanup() {
  const d = useDocker();
  const usage = useListing(sh.dockerUsage(), parseUsage);
  const images = useListing(sh.images(), parseImages);
  if (usage.problem || images.problem) return <p className="empty">{usage.problem || images.problem}</p>;
  if (!usage.data || !images.data) return <Loading text={t("Calculating disk use…")} />;

  const row = (type: string) => usage.data!.find((u) => u.type === type);
  const stopped = d.containers.filter((c) => c.state === "exited" || c.state === "created" || c.state === "dead");
  const inUse = new Set(d.containers.map((c) => c.imageId));
  const unused = images.data.filter((i) => !inUse.has(i.id));
  const nameless = unused.filter((i) => !i.ref);
  const run = (what: sh.Prune, title: string, body: string) => void d.act(sh.prune(what), t("Cleaned up"), { title, body, action: t("Delete permanently"), danger: true });

  return (
    <div className="rows cleanup">
      <Row name={t("Images")} u={row("Images")} note={unused.length ? t("{0} not used by any container", unused.length) : t("All in use")}>
        {nameless.length > 0 && <button className="btn" disabled={d.busy} onClick={() => run("dangling", t("Delete untagged images?"), t("Untagged images to delete: {0}. They are old versions left behind after downloading or building a new one.", nameless.length))}>{t("Delete untagged")}</button>}
        <button className="btn" disabled={d.busy || unused.length === 0} onClick={() => run("images", t("Delete unused images?"), t("To be deleted: {0}. You have to rebuild the ones that were built here.", some(unused.map((i) => i.ref || t("untagged image")))))}>{t("Delete unused")}</button>
      </Row>
      <Row name={t("Containers")} u={row("Containers")} note={stopped.length ? t("{0} stopped", stopped.length) : t("No stopped containers")}>
        <button className="btn" disabled={d.busy || stopped.length === 0} onClick={() => run("containers", t("Delete stopped containers?"), t("To be deleted: {0}. Data not stored in volumes goes too, and this cannot be undone.", some(stopped.map((c) => c.name))))}>{t("Delete stopped")}</button>
      </Row>
      <Row name={t("Build cache")} u={row("Build Cache")} note={t("If deleted, the next build takes longer")}>
        <button className="btn" disabled={d.busy || !row("Build Cache")?.count} onClick={() => run("cache", t("Delete the build cache?"), t("Unused build layers are deleted. Images and containers are not touched."))}>{t("Delete cache")}</button>
      </Row>
      <Row name={t("Volumes")} u={row("Local Volumes")} note={t("They hold permanent data, so they are not deleted in bulk")}>
        <button className="btn" onClick={() => d.go("volumes")}>{t("Go to volumes")}</button>
      </Row>
    </div>
  );
}

function Row({ name, u, note, children }: { name: string; u: ReturnType<typeof parseUsage>[number] | undefined; note: string; children: ReactNode }) {
  return (
    <div className="item">
      <span><b>{name}</b><small>{note}</small></span>
      <small>{u?.size || "0 B"}</small>
      {children}
    </div>
  );
}
