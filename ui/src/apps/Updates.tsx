import { ArrowUpCircle, Power, RefreshCw, ShieldCheck, TriangleAlert, Wrench } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { must, useBusy, useDesk, useLive, useWin } from "../desk";
import { explain, isCancelled } from "../ipc";
import { byName, duration } from "../lib/format";
import { parseRelease, parseUpdates } from "../lib/parse";
import * as sh from "../lib/shell";
import { Loading } from "../ui";
import { plural, t } from "../i18n";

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

  if (problem) return <div className="empty"><p>{problem}</p><button className="btn" onClick={() => void load()}>{t("Try again")}</button></div>;
  if (!info) return <Loading text={t("Reading updates…")} />;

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
      title: t("Restart {0}?", desk.info.hostname),
      body: t("All services on it stop for a while and your connection drops. You can reconnect here once it is up."),
      command: sh.reboot(), sudo: true, action: t("Restart"), danger: true,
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
    desk.toast(t("The server is restarting. Reconnect in a minute or two."));
  };

  const setAuto = (on: boolean) =>
    during(async () => {
      const command = sh.autoUpdates(on);
      const ok = await desk.confirm({
        title: on ? t("Install security updates automatically?") : t("Turn off automatic updates?"),
        body: on ? t("Ubuntu checks every day and installs security updates without asking. It does not restart the server on its own.")
          : t("Security holes stay open until you update."),
        command, sudo: true, action: on ? t("Turn on") : t("Turn off"), danger: !on,
      });
      if (!ok) return;
      try {
        must(await win.run(command, { sudo: true }));
        const next = await load();
        if (next && (next.auto === "on") !== on) desk.toast(t("The setting was saved, but another file in /etc/apt/apt.conf.d overrides it."), "error");
        else desk.toast(on ? t("Automatic updates are on") : t("Automatic updates are off"));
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
      title: t("Upgrade to Ubuntu {0}?", version),
      body: t("The whole system is replaced and there is no way back. Take a backup or snapshot of the server first. It can take an hour, and the server restarts at the end."),
      command, action: t("Start upgrade"), danger: true, typed: desk.info.hostname,
    });
    if (ok) inTerminal(command, t("Upgrading to Ubuntu {0}", version));
  };

  return (
    <div className="updates">
      <header>
        <div>
          <h3>{ready.length ? plural(ready.length, "{0} update ready", "{0} updates ready") : info.list.length ? t("No updates to install now") : t("No known updates")}</h3>
          <p className="muted">
            {info.busy && `${t("Another installation is running on the server.")} `}
            {security.length > 0 && `${security.length === ready.length ? t("All are security updates.") : plural(security.length, "{0} is a security update.", "{0} are security updates.")} `}
            {info.age === null ? t("The list was never refreshed.") : info.age < 60 ? t("The list was refreshed just now.") : t("The list was refreshed {0} ago.", duration(info.age))}
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => inTerminal(sh.aptUpdate(root), t("Checking for updates"))}><RefreshCw size={15} /> {t("Check")}</button>
          {security.length > 0 && security.length < ready.length && (
            <button className="btn" disabled={blocked} onClick={() => only(security, t("Installing security updates"))}><ShieldCheck size={15} /> {t("Security only")}</button>
          )}
          {ready.length > 0 && <button className="btn primary" disabled={blocked} onClick={() => inTerminal(sh.aptUpgrade(root), t("Updating the system"))}><ArrowUpCircle size={15} /> {t("Update all")}</button>}
        </div>
      </header>

      {info.interrupted ? (
        <Banner icon={Wrench} text={t("An installation was left unfinished. No new packages can be installed until it is finished.")}>
          <button className="btn primary" onClick={() => inTerminal(sh.dpkgFinish(root), t("Finishing the installation"))}>{t("Finish")}</button>
        </Banner>
      ) : info.broken && (
        <Banner icon={Wrench} text={t("Package dependencies are broken. Updates are not possible until they are repaired.")}>
          <button className="btn primary" onClick={() => inTerminal(sh.aptFix(root), t("Repairing dependencies"))}>{t("Repair")}</button>
        </Banner>
      )}
      {info.reboot && (
        <Banner icon={TriangleAlert} text={t("The server must restart for installed updates to take effect{0}.", info.rebootFor.length ? ` (${info.rebootFor.slice(0, 3).join(", ")}${info.rebootFor.length > 3 ? t(" and others") : ""})` : "")}>
          <button className="btn primary" onClick={() => void restart()}>{t("Restart")}</button>
        </Banner>
      )}

      <div className="rows">
        {info.list.length === 0 && <p className="empty">{info.age !== null && info.age < 86400 ? t("Everything is up to date.") : t("The list may be out of date. Press Check to be sure.")}</p>}
        {rows.map((u) => (
          <div key={`${u.name}:${u.arch}`} className="item">
            <span><b>{u.name}{u.security && <em className="mark">{t("security")}</em>}</b><Versions from={u.from} to={u.version} /></span>
            {u.ready ? <button className="btn" disabled={blocked} onClick={() => only([u], t("Updating {0}", u.name))}>{t("Update")}</button>
              : <small title={t("Ubuntu rolls some updates out to servers in turns; this one can be installed here when its turn comes. Held packages also look like this.")}>{t("Not yet available")}</small>}
          </div>
        ))}
        {info.added.length > 0 && <p className="muted note">{t("Also to be installed: {0}", info.added.join(", "))}</p>}
      </div>

      <footer>
        <div>
          <span><b>{t("Automatic security updates")}</b><small>{info.auto === "missing" ? t("This needs the unattended-upgrades package") : info.auto === "on" ? t("Ubuntu installs them by itself every day") : t("Off")}</small></span>
          {info.auto === "missing" ? <button className="btn" onClick={() => inTerminal(sh.aptInstall(root, "unattended-upgrades"), t("Installing unattended-upgrades"))}>{t("Install")}</button>
            : <button className="btn" disabled={busy} onClick={() => void setAuto(info.auto === "off")}>{info.auto === "on" ? t("Turn off") : t("Turn on")}</button>}
        </div>
        {info.orphans.length > 0 && (
          <div>
            <span><b>{t("Packages no longer needed: {0}", info.orphans.length)}</b><small>{info.orphans.join(", ")}</small></span>
            <button className="btn" onClick={() => inTerminal(sh.aptAutoremove(root), t("Removing unneeded packages"))}>{t("Remove")}</button>
          </div>
        )}
        {info.canReleaseUpgrade && (
          <div>
            <span><b>{desk.info.os}</b><small>{release === null ? t("Is there a newer Ubuntu release?") : release === "looking" ? t("Looking…") : release.version ? t("Ubuntu {0} is available", release.version) : t("No newer release to upgrade to")}</small></span>
            {release !== null && release !== "looking" && release.version
              ? <button className="btn" disabled={blocked} onClick={() => void upgradeRelease((release as { version: string }).version)}>{t("Upgrade")}</button>
              : <button className="btn" disabled={release === "looking"} onClick={() => void look()}>{t("Check")}</button>}
          </div>
        )}
        {!info.reboot && (
          <div>
            <span><b>{t("Restart the server")}</b><small>{t("Not needed right now")}</small></span>
            <button className="btn" onClick={() => void restart()}><Power size={15} /> {t("Restart")}</button>
          </div>
        )}
      </footer>
    </div>
  );
}

/** Yeni sürümün yalnızca değişen kısmı öne çıkar. */
function Versions({ from, to }: { from: string; to: string }) {
  let i = 0;
  while (i < from.length && from[i] === to[i]) i++;
  while (i > 0 && /[0-9]/.test(to[i - 1]!)) i--;
  const [before, middle, after] = t("{0} → {1}", "\0", "\0").split("\0");
  return <small className="versions">{before}{from}{middle}{to.slice(0, i)}<b>{to.slice(i)}</b>{after}</small>;
}

function Banner({ icon: Icon, text, children }: { icon: typeof Wrench; text: string; children: ReactNode }) {
  return <div className="banner" role="status"><Icon size={18} /><span>{text}</span>{children}</div>;
}
