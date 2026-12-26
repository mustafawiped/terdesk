import { FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { must, useDesk, useWin } from "../../desk";
import { byName } from "../../lib/format";
import { parseImages, parseNetworks, parseUsage, parseVolumes, parseVolumeSizes, type Container } from "../../lib/parse";
import * as sh from "../../lib/shell";
import { useDocker, useListing } from "./shared";

const usedBy = (all: Container[]) => (all.length ? `Kullanan: ${all.map((c) => c.name).join(", ")}` : "Kullanılmıyor");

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
  if (!data) return <p className="empty">Birimler okunuyor…</p>;
  if (data.length === 0) return <p className="empty">Bu sunucuda Docker birimi yok.</p>;
  return (
    <div className="rows">
      {[...data].sort((a, b) => byName(a.name, b.name)).map((v) => {
        const users = d.containers.filter((c) => c.volumes.includes(v.name));
        return (
          <div key={v.name} className="item">
            <span><b>{v.name}</b><small>{usedBy(users)}</small></span>
            <small>{sizes.get(v.name) ?? ""}</small>
            <button className="icon-btn" title="Dosyalarını yönetici olarak aç" aria-label={`${v.name} biriminin dosyalarını aç`} onClick={() => desk.open("files", { path: v.path, sudo: true })}><FolderOpen size={16} /></button>
            <button className="icon-btn" disabled={d.busy || users.length > 0} title={users.length ? "Önce kullanan kapsayıcıları sil" : "Birimi sil"} aria-label={`${v.name} birimini sil`}
              onClick={() => void d.act(sh.volumeRemove(v.name), `${v.name} silindi`, {
                title: `${v.name} silinsin mi?`, body: "Birimin içindeki bütün veri kalıcı olarak silinir. Geri alınamaz.", action: "Kalıcı olarak sil", danger: true, typed: v.name,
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
  if (!data) return <p className="empty">Ağlar okunuyor…</p>;
  return (
    <div className="rows">
      {[...data].sort((a, b) => Number(BUILT_IN.has(a.name)) - Number(BUILT_IN.has(b.name)) || byName(a.name, b.name)).map((n) => {
        const users = d.containers.filter((c) => c.networks.includes(n.name));
        const fixed = BUILT_IN.has(n.name);
        return (
          <div key={n.id} className="item">
            <span><b>{n.name}</b><small>{fixed && !users.length ? "Docker'ın kendi ağı" : usedBy(users)}</small></span>
            <small>{n.driver}</small>
            {!fixed && (
              <button className="icon-btn" disabled={d.busy || users.length > 0} title={users.length ? "Önce kullanan kapsayıcıları sil" : "Ağı sil"} aria-label={`${n.name} ağını sil`}
                onClick={() => void d.act(sh.networkRemove(n.name), `${n.name} silindi`, { title: `${n.name} ağı silinsin mi?`, action: "Sil", danger: true })}><Trash2 size={15} /></button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const some = (names: string[]) => (names.length > 12 ? `${names.slice(0, 12).join(", ")} ve ${names.length - 12} tane daha` : names.join(", "));

export function Cleanup() {
  const d = useDocker();
  const usage = useListing(sh.dockerUsage(), parseUsage);
  const images = useListing(sh.images(), parseImages);
  if (usage.problem || images.problem) return <p className="empty">{usage.problem || images.problem}</p>;
  if (!usage.data || !images.data) return <p className="empty">Kapladığı yer hesaplanıyor…</p>;

  const row = (type: string) => usage.data!.find((u) => u.type === type);
  const stopped = d.containers.filter((c) => c.state === "exited" || c.state === "created" || c.state === "dead");
  const inUse = new Set(d.containers.map((c) => c.imageId));
  const unused = images.data.filter((i) => !inUse.has(i.id));
  const nameless = unused.filter((i) => !i.ref);
  const run = (what: sh.Prune, title: string, body: string) => void d.act(sh.prune(what), "Temizlendi", { title, body, action: "Kalıcı olarak sil", danger: true });

  return (
    <div className="rows cleanup">
      <Row name="İmajlar" u={row("Images")} note={unused.length ? `${unused.length} imajı hiçbir kapsayıcı kullanmıyor` : "Hepsi kullanılıyor"}>
        {nameless.length > 0 && <button className="btn" disabled={d.busy} onClick={() => run("dangling", "Adsız imajlar silinsin mi?", `${nameless.length} adsız imaj silinir. Bunlar yeni sürüm indirince ya da derleyince geride kalan eski sürümlerdir.`)}>Adsızları sil</button>}
        <button className="btn" disabled={d.busy || unused.length === 0} onClick={() => run("images", "Kullanılmayan imajlar silinsin mi?", `Silinecekler: ${some(unused.map((i) => i.ref || "adsız imaj"))}. Burada derlenmiş olanları yeniden derlemen gerekir.`)}>Kullanılmayanları sil</button>
      </Row>
      <Row name="Kapsayıcılar" u={row("Containers")} note={stopped.length ? `${stopped.length} tanesi kapalı` : "Kapalı kapsayıcı yok"}>
        <button className="btn" disabled={d.busy || stopped.length === 0} onClick={() => run("containers", "Kapalı kapsayıcılar silinsin mi?", `Silinecekler: ${some(stopped.map((c) => c.name))}. Birimlere yazılmamış verileri de gider, geri alınamaz.`)}>Kapalıları sil</button>
      </Row>
      <Row name="Derleme önbelleği" u={row("Build Cache")} note="Silinirse sonraki derleme daha uzun sürer">
        <button className="btn" disabled={d.busy || !row("Build Cache")?.count} onClick={() => run("cache", "Derleme önbelleği silinsin mi?", "Kullanılmayan derleme katmanları silinir. İmajlara ve kapsayıcılara dokunulmaz.")}>Önbelleği sil</button>
      </Row>
      <Row name="Birimler" u={row("Local Volumes")} note="Kalıcı veri içerdiği için topluca silinmez">
        <button className="btn" onClick={() => d.go("volumes")}>Birimlere git</button>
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
