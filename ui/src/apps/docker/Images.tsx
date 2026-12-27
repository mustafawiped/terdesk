import { Download, Play, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { must, useDesk, useWin } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { byName, matches, when } from "../../lib/format";
import { parseImageConfig, parseImages, type Container, type DockerImage, type ImageConfig } from "../../lib/parse";
import * as sh from "../../lib/shell";
import { dot, useDocker, useListing } from "./shared";
import { Loading } from "../../ui";
import { t } from "../../i18n";

export function Images() {
  const desk = useDesk();
  const d = useDocker();
  const { data, problem } = useListing(sh.images(), parseImages);
  const [filter, setFilter] = useState("");
  const [wanted, setWanted] = useState("");

  const users = useMemo(() => {
    const m = new Map<string, Container[]>();
    for (const c of d.containers) m.set(c.imageId, [...(m.get(c.imageId) ?? []), c]);
    return m;
  }, [d.containers]);
  const running = (i: DockerImage) => users.get(i.id)?.some((c) => c.state === "running") ?? false;
  const rank = (i: DockerImage) => (running(i) ? 0 : users.has(i.id) ? 1 : 2);
  const shown = (data ?? [])
    .filter((i) => !filter || matches(i.ref || i.id, filter))
    .sort((a, b) => rank(a) - rank(b) || Number(!a.ref) - Number(!b.ref) || byName(a.ref, b.ref));
  const current = data?.find((i) => `${i.id} ${i.ref}` === d.picked) ?? data?.find((i) => i.id === d.picked);

  const pull = (ref: string) => d.terminal(sh.imagePull(ref, d.admin && !desk.info.root), t("Downloading {0}", ref));
  const fetchNew = (e: FormEvent) => {
    e.preventDefault();
    const ref = wanted.trim();
    if (!ref) return;
    if (!sh.isImage(ref)) return desk.toast(t("This is not a valid image name. Example: nginx:latest"), "error");
    setWanted("");
    pull(ref);
  };
  const label = (i: DockerImage) => {
    const all = users.get(i.id) ?? [];
    const up = all.filter((c) => c.state === "running");
    return up.length ? t("Running: {0}", up.map((c) => c.name).join(", ")) : all.length ? t("In a stopped container") : t("Not in use");
  };

  if (problem) return <p className="empty">{problem}</p>;
  if (!data) return <Loading text={t("Reading images…")} />;
  return (
    <div className="split">
      <div className="split-list">
        <form className="toolbar" onSubmit={fetchNew}>
          <input className="search" placeholder={t("e.g. nginx:latest")} aria-label={t("Image to download")} spellCheck={false} value={wanted} onChange={(e) => setWanted(e.target.value)} />
          <button className="btn"><Download size={15} /> {t("Download")}</button>
        </form>
        {data.length > 7 && (
          <div className="toolbar">
            <input className="search" type="search" placeholder={t("Search images")} aria-label={t("Search images")} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        )}
        <div className="rows">
          {shown.length === 0 && <p className="empty">{data.length ? t("No matching images.") : t("This server has no images. Type a name to download one.")}</p>}
          {shown.map((i) => (
            <button key={i.id + i.ref} className={`item ${i === current ? "on" : ""}`} onClick={() => d.go("images", `${i.id} ${i.ref}`)}>
              <i className={`state ${running(i) ? "active" : "inactive"}`} />
              <span><b>{i.ref || t("Untagged image")}</b><small>{label(i)}</small></span>
              <small>{i.size}</small>
            </button>
          ))}
        </div>
      </div>
      {current ? <Detail key={current.id + current.ref} image={current} users={users.get(current.id) ?? []} onPull={() => pull(current.ref)} />
        : <p className="empty split-detail">{t("Select an image to see its details, start it or update it.")}</p>}
    </div>
  );
}

function Detail({ image, users, onPull }: { image: DockerImage; users: Container[]; onPull(): void }) {
  const win = useWin();
  const d = useDocker();
  const [config, setConfig] = useState<ImageConfig | null>(null);
  const [form, setForm] = useState(false);
  useEffect(() => {
    let gone = false;
    win.run(sh.imageConfig(image.id), { sudo: d.admin }).then((r) => !gone && r.code === 0 && setConfig(parseImageConfig(r.stdout)), () => {});
    return () => void (gone = true);
  }, [win, image.id, d.admin]);

  const remove = () =>
    void d.act(sh.imageRemove(image.ref || image.id), t("{0} deleted", image.ref || t("Untagged image")), {
      title: t("Delete {0}?", image.ref || t("Untagged image")),
      body: t("The image is removed from this server. If it came from a registry you can download it again; if it was built here you have to build it again."),
      action: t("Delete"), danger: true,
    });

  return (
    <div className="split-detail scrolls">
      <header>
        <h3>{image.ref || t("Untagged image")}</h3>
        <p className="tags">
          <span>{image.size}</span>
          {image.created > 0 && <span>{t("Built {0}", when(image.created))}</span>}
          <span className="path selectable">{image.id.replace("sha256:", "").slice(0, 12)}</span>
        </p>
        <div className="actions">
          <button className="btn primary" aria-expanded={form} onClick={() => setForm(!form)}><Play size={15} /> {t("Start a container")}</button>
          {image.ref && <button className="btn" onClick={onPull}><RefreshCw size={15} /> {t("Download new version")}</button>}
          <button className="btn" disabled={d.busy || users.length > 0} title={users.length ? t("Delete the containers that use this image first") : undefined} onClick={remove}><Trash2 size={15} /> {t("Delete")}</button>
        </div>
      </header>
      {form && <RunForm image={image} config={config} />}
      <section className="facts-list">
        <h4>{t("Containers using it")}</h4>
        {users.length === 0 ? <p className="muted">{t("No container uses this image.")}</p> : (
          <>
            {users.map((c) => (
              <button key={c.id} className="item" onClick={() => d.go("containers", c.id)}>
                <i className={`state ${dot(c.state)}`} /><span><b>{c.name}</b><small>{c.status}</small></span>
              </button>
            ))}
            <p className="muted">{t("After you download a new version, these keep running the old image. To switch, delete the container and start it again.")}</p>
          </>
        )}
        {config && (config.command || config.ports.length > 0 || config.volumes.length > 0) && (
          <dl>
            {config.command && <><dt>{t("Command")}</dt><dd className="path selectable">{config.command}</dd></>}
            {config.ports.length > 0 && <><dt>{t("Listens on")}</dt><dd>{config.ports.join(", ")}</dd></>}
            {config.volumes.length > 0 && <><dt>{t("Data folder")}</dt><dd className="path selectable">{config.volumes.join(", ")}</dd></>}
          </dl>
        )}
      </section>
    </div>
  );
}

const PORT = /^(?:(?:\d{1,3}\.){3}\d{1,3}:)?\d{1,5}:\d{1,5}(?:\/(?:tcp|udp))?$/;
const split = (s: string, by: RegExp) => s.split(by).map((x) => x.trim()).filter(Boolean);

function RunForm({ image, config }: { image: DockerImage; config: ImageConfig | null }) {
  const desk = useDesk();
  const win = useWin();
  const d = useDocker();
  const [name, setName] = useState("");
  const [ports, setPorts] = useState("");
  const [env, setEnv] = useState("");
  const [mounts, setMounts] = useState("");
  const [restart, setRestart] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const spec: sh.RunSpec = {
    image: image.ref || image.id, name: name.trim(), restart,
    ports: split(ports, /[\s,]+/), env: split(env, /\n/), mounts: split(mounts, /\n/),
  };
  const command = sh.containerRun(spec);

  const start = async (e: FormEvent) => {
    e.preventDefault();
    const badPort = spec.ports.find((p) => !PORT.test(p));
    const badEnv = spec.env.find((v) => !/^[A-Za-z_][^=\s]*=/.test(v));
    const badMount = spec.mounts.find((m) => !/^[^:]+:\/[^:]*(?::ro|:rw)?$/.test(m));
    if (spec.name && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(spec.name)) return setError(t("The name must start with a letter or digit, have at least two characters, and use only English letters, digits, dots, dashes and underscores."));
    if (badPort) return setError(t("\"{0}\" is not a valid port. Example: 8080:80", badPort));
    if (badEnv) return setError(t("\"{0}\" is not a valid variable. Example: TZ=Europe/Istanbul", badEnv));
    if (badMount) return setError(t("\"{0}\" is not a valid volume. Example: data:/data", badMount));
    setError("");
    setBusy(true);
    try {
      const id = must(await win.run(command, { sudo: d.admin, timeout: 300 })).stdout.trim().split("\n").at(-1)!;
      desk.toast(t("Container started"));
      await d.refresh();
      d.go("containers", id);
    } catch (err) {
      if (!isCancelled(err)) setError(t("{0} If the container was created but could not start, it is in the Containers tab as \"Created\".", explain(err)));
      setBusy(false);
      void d.refresh();
    }
  };

  return (
    <form className="run-form" onSubmit={start} onChange={() => setError("")}>
      <div className="row">
        <label className="grow">{t("Name")}<input autoFocus spellCheck={false} placeholder={t("Empty: Docker picks one")} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="grow">{t("Ports")}<input spellCheck={false} placeholder="8080:80" value={ports} onChange={(e) => setPorts(e.target.value)} /></label>
      </div>
      <small>
        {config?.ports.length ? `${t("The image listens on {0}.", config.ports.join(", "))} ` : ""}{t("Docker opens a published port to the outside even if ufw blocks it. To allow only the server itself, write 127.0.0.1:8080:80.")}
      </small>
      <div className="row">
        <label className="grow">{t("Environment variables")}<textarea rows={2} spellCheck={false} placeholder={t("One per line\nTZ=Europe/Istanbul")} value={env} onChange={(e) => setEnv(e.target.value)} /></label>
        <label className="grow">{t("Volumes")}<textarea rows={2} spellCheck={false} placeholder={t("One per line\ndata:/data")} value={mounts} onChange={(e) => setMounts(e.target.value)} /></label>
      </div>
      <label className="check"><input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} /> {t("Start automatically when the server boots")}</label>
      <pre className="command selectable"><b>{d.admin ? "#" : "$"}</b> {d.admin && "sudo "}{command}</pre>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="btn primary" disabled={busy}>{busy ? t("Starting…") : t("Start")}</button></div>
    </form>
  );
}
