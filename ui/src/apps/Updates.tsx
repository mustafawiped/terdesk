import { ArrowUpCircle, Power, RefreshCw, ShieldCheck, TriangleAlert, Wrench } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { must, useBusy, useDesk, useLive, useWin } from "../desk";
import { explain, isCancelled } from "../ipc";
import { byName, duration } from "../lib/format";
import { parseRelease, parseUpdates } from "../lib/parse";
import * as sh from "../lib/shell";

export function Updates() {
  const desk = useDesk();
  const win = useWin();
  const { online, updates: info } = useLive();
  const root = desk.info.root;
  const [problem, setProblem] = useState("");
  const [release, setRelease] = useState<{ version: string | null } | "looking" | null>(null);
  const [busy, during] = useBusy();

  const load = useCallback(async () => {
    try {
      const next = parseUpdates(must(await win.run(sh.updates(), { timeout: 120 })).stdout);
      desk.setUpdates(next);
      setProblem("");
      return next;
    } catch (e) {
      setProblem(explain(e));
      return null;
    }
  }, [win, desk]);
  useEffect(() => {
    if (online) void load();
  }, [load, online]);

  if (problem) return <div className="empty"><p>{problem}</p><button className="btn" onClick={() => void load()}>Yeniden dene</button></div>;
  if (!info) return <p className="empty">Güncellemeler okunuyor…</p>;

  // Kurulum soruları (onay, ayar dosyası seçimi) kullanıcıya sorulmalı: bu yüzden gerçek terminalde çalışır.
  const inTerminal = (command: string, title: string) => desk.open("terminal", { command, title, onExit: () => void load() });
  const ready = info.list.filter((u) => u.ready);
  const security = ready.filter((u) => u.security);
  const rows = [...info.list].sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.security) - Number(a.security) || byName(a.name, b.name));
  const blocked = info.interrupted || info.broken;
  const only = (list: typeof ready, title: string) => {
    const names = [...new Set(list.map((u) => u.name))].filter(sh.isPackage);
    if (names.length) inTerminal(sh.aptUpgradeOnly(root, names), title);
  };

  const restart = async () => {
    const ok = await desk.confirm({
      title: `${desk.info.hostname} yeniden başlatılsın mı?`,
      body: "Üzerindeki bütün servisler bir süre kapanır ve bağlantın kopar. Açılınca buradan yeniden bağlanabilirsin.",
      command: sh.reboot(), sudo: true, action: "Yeniden başlat", danger: true,
    });
    if (!ok) return;
    try {
      const r = await win.run(sh.reboot(), { sudo: true, timeout: 30 });
      if (r.code) return desk.toast(explain({ kind: "other", message: r.stderr }), "error");
    } catch (e) {
      if (isCancelled(e)) return;
      // Sunucu yanıt veremeden kapandıysa istek yerine ulaşmıştır.
      if ((e as { kind?: string }).kind !== "disconnected") return desk.toast(explain(e), "error");
    }
    desk.toast("Sunucu yeniden başlıyor. Bir iki dakika sonra yeniden bağlan.");
  };

  const setAuto = (on: boolean) =>
    during(async () => {
      const command = sh.autoUpdates(on);
      const ok = await desk.confirm({
        title: on ? "Güvenlik güncellemeleri kendiliğinden kurulsun mu?" : "Otomatik güncelleme kapatılsın mı?",
        body: on ? "Ubuntu her gün denetler ve güvenlik güncellemelerini sana sormadan kurar. Sunucuyu kendiliğinden yeniden başlatmaz."
          : "Güvenlik açıkları, sen güncelleyene kadar açık kalır.",
        command, sudo: true, action: on ? "Aç" : "Kapat", danger: !on,
      });
      if (!ok) return;
      try {
        must(await win.run(command, { sudo: true }));
        const next = await load();
        if (next && (next.auto === "on") !== on) desk.toast("Ayar yazıldı ama /etc/apt/apt.conf.d içindeki başka bir dosya onu eziyor.", "error");
        else desk.toast(on ? "Otomatik güncelleme açık" : "Otomatik güncelleme kapalı");
      } catch (e) {
        if (!isCancelled(e)) desk.toast(explain(e), "error");
      }
    });

  const look = async () => {
    setRelease("looking");
    try {
      // Yeni sürüm yoksa komut 1 ile biter; bu bir hata değil.
      setRelease({ version: parseRelease((await win.run(sh.releaseCheck(), { timeout: 90 })).stdout) });
    } catch (e) {
      setRelease(null);
      desk.toast(explain(e), "error");
    }
  };
  const upgradeRelease = async (version: string) => {
    const command = sh.releaseUpgrade(root);
    const ok = await desk.confirm({
      title: `Ubuntu ${version} sürümüne geçilsin mi?`,
      body: "Bütün sistem yenilenir ve geri dönüşü yoktur. Önce sunucunun yedeğini ya da anlık görüntüsünü al. İşlem bir saati bulabilir, sonunda sunucu yeniden başlar.",
      command, action: "Yükseltmeyi başlat", danger: true, typed: desk.info.hostname,
    });
    if (ok) inTerminal(command, `Ubuntu ${version} sürümüne geçiliyor`);
  };

  return (
    <div className="updates">
      <header>
        <div>
          <h3>{ready.length ? `${ready.length} güncelleme hazır` : info.list.length ? "Şimdi kurulacak güncelleme yok" : "Bilinen güncelleme yok"}</h3>
          <p className="muted">
            {info.busy && "Sunucuda şu an başka bir kurulum sürüyor. "}
            {security.length > 0 && (security.length === ready.length ? "Hepsi güvenlik güncellemesi. " : `${security.length} tanesi güvenlik güncellemesi. `)}
            {info.age === null ? "Liste hiç yenilenmemiş." : `Liste ${info.age < 60 ? "az" : duration(info.age)} önce yenilendi.`}
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => inTerminal(sh.aptUpdate(root), "Güncellemeler denetleniyor")}><RefreshCw size={15} /> Denetle</button>
          {security.length > 0 && security.length < ready.length && (
            <button className="btn" disabled={blocked} onClick={() => only(security, "Güvenlik güncellemeleri kuruluyor")}><ShieldCheck size={15} /> Yalnız güvenlik</button>
          )}
          {ready.length > 0 && <button className="btn primary" disabled={blocked} onClick={() => inTerminal(sh.aptUpgrade(root), "Sistem güncelleniyor")}><ArrowUpCircle size={15} /> Tümünü güncelle</button>}
        </div>
      </header>

      {info.interrupted ? (
        <Banner icon={Wrench} text="Yarıda kalmış bir kurulum var. Tamamlanmadan yeni paket kurulamaz.">
          <button className="btn primary" onClick={() => inTerminal(sh.dpkgFinish(root), "Yarım kurulum tamamlanıyor")}>Tamamla</button>
        </Banner>
      ) : info.broken && (
        <Banner icon={Wrench} text="Paketlerin bağımlılıkları bozuk. Düzelmeden güncelleme yapılamaz.">
          <button className="btn primary" onClick={() => inTerminal(sh.aptFix(root), "Bağımlılıklar düzeltiliyor")}>Düzelt</button>
        </Banner>
      )}
      {info.reboot && (
        <Banner icon={TriangleAlert} text={`Kurulan güncellemelerin etkin olması için sunucu yeniden başlamalı${info.rebootFor.length ? ` (${info.rebootFor.slice(0, 3).join(", ")}${info.rebootFor.length > 3 ? " ve diğerleri" : ""})` : ""}.`}>
          <button className="btn primary" onClick={() => void restart()}>Yeniden başlat</button>
        </Banner>
      )}

      <div className="rows">
        {info.list.length === 0 && <p className="empty">{info.age !== null && info.age < 86400 ? "Her şey güncel." : "Liste eskimiş olabilir. Emin olmak için Denetle'ye bas."}</p>}
        {rows.map((u) => (
          <div key={`${u.name}:${u.arch}`} className="item">
            <span><b>{u.name}{u.security && <em className="mark">güvenlik</em>}</b><small>{u.from} yerine {u.version}</small></span>
            {u.ready ? <button className="btn" disabled={blocked} onClick={() => only([u], `${u.name} güncelleniyor`)}>Güncelle</button>
              : <small title="Ubuntu bazı güncellemeleri sunuculara sırayla dağıtır; sırası gelince burada kurulabilir olur. Sabitlenmiş paketler de böyle görünür.">Sırası gelmedi</small>}
          </div>
        ))}
        {info.added.length > 0 && <p className="muted note">Bunlarla birlikte yeni kurulacak: {info.added.join(", ")}</p>}
      </div>

      <footer>
        <div>
          <span><b>Otomatik güvenlik güncellemesi</b><small>{info.auto === "missing" ? "Bunun için unattended-upgrades paketi gerekiyor" : info.auto === "on" ? "Ubuntu bunları her gün kendisi kuruyor" : "Kapalı"}</small></span>
          {info.auto === "missing" ? <button className="btn" onClick={() => inTerminal(sh.aptInstall(root, "unattended-upgrades"), "unattended-upgrades kuruluyor")}>Kur</button>
            : <button className="btn" disabled={busy} onClick={() => void setAuto(info.auto === "off")}>{info.auto === "on" ? "Kapat" : "Aç"}</button>}
        </div>
        {info.orphans.length > 0 && (
          <div>
            <span><b>Artık gerekmeyen {info.orphans.length} paket</b><small>{info.orphans.join(", ")}</small></span>
            <button className="btn" onClick={() => inTerminal(sh.aptAutoremove(root), "Gereksiz paketler kaldırılıyor")}>Kaldır</button>
          </div>
        )}
        {info.canReleaseUpgrade && (
          <div>
            <span><b>{desk.info.os}</b><small>{release === null ? "Daha yeni bir Ubuntu sürümü var mı?" : release === "looking" ? "Bakılıyor…" : release.version ? `Ubuntu ${release.version} çıkmış` : "Geçilebilecek yeni bir sürüm yok"}</small></span>
            {release !== null && release !== "looking" && release.version
              ? <button className="btn" disabled={blocked} onClick={() => void upgradeRelease((release as { version: string }).version)}>Yükselt</button>
              : <button className="btn" disabled={release === "looking"} onClick={() => void look()}>Denetle</button>}
          </div>
        )}
        {!info.reboot && (
          <div>
            <span><b>Sunucuyu yeniden başlat</b><small>Şu an gerekli değil</small></span>
            <button className="btn" onClick={() => void restart()}><Power size={15} /> Yeniden başlat</button>
          </div>
        )}
      </footer>
    </div>
  );
}

function Banner({ icon: Icon, text, children }: { icon: typeof Wrench; text: string; children: ReactNode }) {
  return <div className="banner" role="status"><Icon size={18} /><span>{text}</span>{children}</div>;
}
