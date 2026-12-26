import { Download, Play, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { must, useDesk, useWin } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { byName, matches, when } from "../../lib/format";
import { parseImageConfig, parseImages, type Container, type DockerImage, type ImageConfig } from "../../lib/parse";
import * as sh from "../../lib/shell";
import { dot, useDocker, useListing } from "./shared";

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

  const pull = (ref: string) => d.terminal(sh.imagePull(ref, d.admin && !desk.info.root), `${ref} indiriliyor`);
  const fetchNew = (e: FormEvent) => {
    e.preventDefault();
    const ref = wanted.trim();
    if (!ref) return;
    if (!sh.isImage(ref)) return desk.toast("Bu geçerli bir imaj adı değil. Örnek: nginx:latest", "error");
    setWanted("");
    pull(ref);
  };
  const label = (i: DockerImage) => {
    const all = users.get(i.id) ?? [];
    const up = all.filter((c) => c.state === "running");
    return up.length ? `Çalışıyor: ${up.map((c) => c.name).join(", ")}` : all.length ? "Kapalı kapsayıcıda" : "Kullanılmıyor";
  };

  if (problem) return <p className="empty">{problem}</p>;
  if (!data) return <p className="empty">İmajlar okunuyor…</p>;
  return (
    <div className="split">
      <div className="split-list">
        <form className="toolbar" onSubmit={fetchNew}>
          <input className="search" placeholder="İndirilecek imaj, örneğin nginx:latest" aria-label="İndirilecek imaj" spellCheck={false} value={wanted} onChange={(e) => setWanted(e.target.value)} />
          <button className="btn"><Download size={15} /> İndir</button>
        </form>
        {data.length > 7 && (
          <div className="toolbar">
            <input className="search" type="search" placeholder="İmajlarda ara" aria-label="İmajlarda ara" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        )}
        <div className="rows">
          {shown.length === 0 && <p className="empty">{data.length ? "Eşleşen imaj yok." : "Bu sunucuda hiç imaj yok. Adını yazıp indirebilirsin."}</p>}
          {shown.map((i) => (
            <button key={i.id + i.ref} className={`item ${i === current ? "on" : ""}`} onClick={() => d.go("images", `${i.id} ${i.ref}`)}>
              <i className={`state ${running(i) ? "active" : "inactive"}`} />
              <span><b>{i.ref || "Adsız imaj"}</b><small>{label(i)}</small></span>
              <small>{i.size}</small>
            </button>
          ))}
        </div>
      </div>
      {current ? <Detail key={current.id + current.ref} image={current} users={users.get(current.id) ?? []} onPull={() => pull(current.ref)} />
        : <p className="empty split-detail">Ayrıntısını görmek, başlatmak ya da güncellemek için bir imaj seç.</p>}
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
    void d.act(sh.imageRemove(image.ref || image.id), `${image.ref || "Adsız imaj"} silindi`, {
      title: `${image.ref || "Adsız imaj"} silinsin mi?`,
      body: "İmaj bu sunucudan kaldırılır. Bir kayıt deposundan geldiyse yeniden indirebilirsin, burada derlendiyse yeniden derlemen gerekir.",
      action: "Sil", danger: true,
    });

  return (
    <div className="split-detail scrolls">
      <header>
        <h3>{image.ref || "Adsız imaj"}</h3>
        <p className="tags">
          <span>{image.size}</span>
          {image.created > 0 && <span>{when(image.created)} tarihinde derlendi</span>}
          <span className="path selectable">{image.id.replace("sha256:", "").slice(0, 12)}</span>
        </p>
        <div className="actions">
          <button className="btn primary" aria-expanded={form} onClick={() => setForm(!form)}><Play size={15} /> Kapsayıcı başlat</button>
          {image.ref && <button className="btn" onClick={onPull}><RefreshCw size={15} /> Yeni sürümünü indir</button>}
          <button className="btn" disabled={d.busy || users.length > 0} title={users.length ? "Önce bu imajı kullanan kapsayıcıları sil" : undefined} onClick={remove}><Trash2 size={15} /> Sil</button>
        </div>
      </header>
      {form && <RunForm image={image} config={config} />}
      <section className="facts-list">
        <h4>Kullanan kapsayıcılar</h4>
        {users.length === 0 ? <p className="muted">Bu imajı kullanan kapsayıcı yok.</p> : (
          <>
            {users.map((c) => (
              <button key={c.id} className="item" onClick={() => d.go("containers", c.id)}>
                <i className={`state ${dot(c.state)}`} /><span><b>{c.name}</b><small>{c.status}</small></span>
              </button>
            ))}
            <p className="muted">Yeni sürüm indirince bunlar eski imajla çalışmaya devam eder. Geçmek için kapsayıcıyı silip yeniden başlat.</p>
          </>
        )}
        {config && (config.command || config.ports.length > 0 || config.volumes.length > 0) && (
          <dl>
            {config.command && <><dt>Komut</dt><dd className="path selectable">{config.command}</dd></>}
            {config.ports.length > 0 && <><dt>Dinlediği kapı</dt><dd>{config.ports.join(", ")}</dd></>}
            {config.volumes.length > 0 && <><dt>Veri klasörü</dt><dd className="path selectable">{config.volumes.join(", ")}</dd></>}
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
    if (spec.name && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(spec.name)) return setError("Ad harf ya da rakamla başlamalı, en az iki karakter olmalı ve boşluk ya da Türkçe harf içermemeli.");
    if (badPort) return setError(`"${badPort}" kapı olarak okunamadı. Örnek: 8080:80`);
    if (badEnv) return setError(`"${badEnv}" ayar olarak okunamadı. Örnek: TZ=Europe/Istanbul`);
    if (badMount) return setError(`"${badMount}" birim olarak okunamadı. Örnek: veri:/data`);
    setError("");
    setBusy(true);
    try {
      const id = must(await win.run(command, { sudo: d.admin, timeout: 300 })).stdout.trim().split("\n").at(-1)!;
      desk.toast("Kapsayıcı başlatıldı");
      await d.refresh();
      d.go("containers", id);
    } catch (err) {
      if (!isCancelled(err)) setError(`${explain(err)} Kapsayıcı oluşup başlayamadıysa Kapsayıcılar sekmesinde "Oluşturuldu" diye durur.`);
      setBusy(false);
      void d.refresh();
    }
  };

  return (
    <form className="run-form" onSubmit={start} onChange={() => setError("")}>
      <div className="row">
        <label className="grow">Ad<input autoFocus spellCheck={false} placeholder="Boşsa Docker seçer" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="grow">Kapılar<input spellCheck={false} placeholder="8080:80" value={ports} onChange={(e) => setPorts(e.target.value)} /></label>
      </div>
      <small>
        {config?.ports.length ? `İmaj ${config.ports.join(", ")} dinliyor. ` : ""}Docker açtığın kapıyı ufw engellese bile dışarıya açar. Yalnızca sunucunun kendisi erişsin istersen 127.0.0.1:8080:80 yaz.
      </small>
      <div className="row">
        <label className="grow">Ortam değişkenleri<textarea rows={2} spellCheck={false} placeholder={"Her satıra bir tane\nTZ=Europe/Istanbul"} value={env} onChange={(e) => setEnv(e.target.value)} /></label>
        <label className="grow">Birimler<textarea rows={2} spellCheck={false} placeholder={"Her satıra bir tane\nveri:/data"} value={mounts} onChange={(e) => setMounts(e.target.value)} /></label>
      </div>
      <label className="check"><input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} /> Sunucu açılınca kendiliğinden başlasın</label>
      <pre className="command selectable"><b>{d.admin ? "#" : "$"}</b> {d.admin && "sudo "}{command}</pre>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button className="btn primary" disabled={busy}>{busy ? "Başlatılıyor…" : "Başlat"}</button></div>
    </form>
  );
}
