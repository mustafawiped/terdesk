import { TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { must, useBusy, useDesk, useWin } from "../../desk";
import { explain, isCancelled } from "../../ipc";
import { choices, domain, parseDns, planSite, publicAddress, takenBy, type Dns, type Plan, type Routing, type Site, type World } from "../../lib/nginx";
import * as sh from "../../lib/shell";
import { t } from "../../i18n";
import { Steps } from "../projects/Form";
import { siteName } from "./names";

const OTHER = "other";

export function TargetPicker({ world, port, onChange }: { world: World; port: string; onChange(port: string): void }) {
  const list = useMemo(() => choices(world), [world]);
  const known = list.some((c) => String(c.port) === port);
  const [other, setOther] = useState(!known && (port !== "" || list.length === 0));
  const group = (kind: "project" | "service" | "container" | "program", label: string) => {
    const own = list.filter((c) => c.kind === kind);
    return own.length > 0 && <optgroup label={label}>{own.map((c) => <option key={c.port} value={c.port}>{c.up ? `${c.name} (:${c.port})` : t("{0} (:{1}), stopped", c.name, c.port)}</option>)}</optgroup>;
  };
  const closed = world.boxes.filter((b) => b.running && b.ports.length === 0 && b.hidden.length > 0).map((b) => b.name);
  return (
    <>
      <div className="row">
        <label className="grow">{t("Where should its visitors go?")}
          <select value={other ? OTHER : port} onChange={(e) => { setOther(e.target.value === OTHER); onChange(e.target.value === OTHER ? "" : e.target.value); }}>
            {!other && !known && <option value="" disabled>{t("Choose")}</option>}
            {group("project", t("Projects"))}
            {group("service", t("Swarm services"))}
            {group("container", t("Containers"))}
            {group("program", t("Other programs"))}
            <option value={OTHER}>{t("Another port…")}</option>
          </select>
        </label>
        {other && <label className="port">{t("Port")}<input inputMode="numeric" value={port} onChange={(e) => onChange(e.target.value.trim())} /></label>}
      </div>
      {closed.length > 0 && <p className="muted">{t("Not in the list because they publish no port: {0}. Recreate them with a port, for example -p 8080:80.", closed.join(", "))}</p>}
    </>
  );
}
export const portOf = (text: string) => (/^\d+$/.test(text) && Number(text) > 0 && Number(text) < 65536 ? Number(text) : null);

/** Alan adı bağlama ya da TerDesk'in bağladığını değiştirme. */
export function Connect(p: { routing: Routing; world: World; now: Site | null; port: number | null; onRun(plan: Plan, name: string): void; onClose(): void }) {
  const desk = useDesk();
  const win = useWin();
  const old = p.now?.managed ?? null;
  const [name, setName] = useState(old?.names[0] ?? "");
  const [www, setWww] = useState(old ? old.names.length > 1 : false);
  const [port, setPort] = useState(String(old?.port ?? p.port ?? ""));
  const [https, setHttps] = useState(old ? old.https : true);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState<{ plan: Plan; dns: Dns[] } | null>(null);
  const [busy, during] = useBusy();
  const clean = domain(name);
  const canWww = clean !== null && !clean.startsWith("www.");
  const needsCertificate = https && !old?.https;

  const review = () =>
    during(async () => {
      setError("");
      const target = portOf(port);
      if (!clean) return setError(t("Write a domain name, for example example.com."));
      if (!target) return setError(t("Choose where its visitors should go."));
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError(t("This is not a valid email address."));
      const names = www && canWww ? [clean, `www.${clean}`] : [clean];
      const taken = takenBy(names, p.routing.sites, p.now);
      if (taken) return setError(t("Nginx already answers for {0} (in {1}). Select it on the map to change it.", taken.names.find((n) => names.includes(n))!, taken.file));
      try {
        const plan = planSite({ names, port: target, https, email }, p.routing, p.now);
        const dns = parseDns(must(await win.run(sh.lookup(names, desk.profile.host), { background: true, timeout: 40 })).stdout, p.routing.ips);
        setReady({ plan, dns });
      } catch (e) {
        if (!isCancelled(e)) setError(explain(e));
      }
    });

  if (ready) {
    const lost = ready.dns.filter((d) => !d.here);
    return (
      <div className="wizard">
        <div className="wizard-body">
          <h3>{t("Approve what will run on {0}", desk.info.hostname)}</h3>
          {lost.length > 0 && (
            <div className="note">
              <TriangleAlert size={18} />
              <div>
                {lost.map((d) => <p key={d.name}>{d.ips.length ? t("{0} points to another address: {1}.", d.name, d.ips.join(", ")) : t("{0} has no DNS record yet.", d.name)}</p>)}
                <p>{t("Visitors only reach this server after you add an A record for its address ({0}) at your domain provider. If you use Cloudflare's proxy, another address here is normal.", publicAddress(p.routing.ips, desk.profile.host))}</p>
                {needsCertificate && <p><b>{t("The certificate cannot be issued until then. The site itself still opens without HTTPS and you can turn HTTPS on later.")}</b></p>}
              </div>
            </div>
          )}
          <Steps steps={ready.plan.steps} />
          <details className="ai">
            <summary>{t("The settings file that will be written")}</summary>
            <p className="path">{ready.plan.file}</p>
            <pre className="command selectable">{ready.plan.text}</pre>
          </details>
        </div>
        <footer>
          <button className="btn quiet" onClick={() => setReady(null)}>{t("Back")}</button>
          <button className="btn primary" onClick={() => p.onRun(ready.plan, clean!)}>{t("Approve and apply")}</button>
        </footer>
      </div>
    );
  }
  return (
    <form className="wizard" onSubmit={(e) => { e.preventDefault(); void review(); }}>
      <div className="wizard-body">
        <h3>{p.now ? t("Change {0}", siteName(p.now)) : t("Connect a domain")}</h3>
        <label>{t("Domain name")}
          <input autoFocus spellCheck={false} autoComplete="off" value={name} placeholder="example.com" aria-invalid={!!error && !clean} onChange={(e) => { setName(e.target.value); setError(""); }} />
          {clean && clean !== name.trim().toLowerCase() && <small>{t("It is saved as {0}.", clean)}</small>}
        </label>
        {canWww && <label className="check"><input type="checkbox" checked={www} onChange={(e) => setWww(e.target.checked)} /> {t("Also answer for {0}", `www.${clean}`)}</label>}
        <TargetPicker world={p.world} port={port} onChange={(v) => { setPort(v); setError(""); }} />
        <label className="check"><input type="checkbox" checked={https} onChange={(e) => setHttps(e.target.checked)} /> {t("Use HTTPS (free certificate, renews itself)")}</label>
        {needsCertificate && (
          <>
            <label>{t("Email for certificate problems (optional)")}
              <input type="email" spellCheck={false} value={email} onChange={(e) => { setEmail(e.target.value); setError(""); }} />
            </label>
            <p className="muted">
              {t("The certificate comes from Let's Encrypt. By continuing you accept its terms of use:")} <span className="selectable">letsencrypt.org/repository</span>
            </p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <footer>
        <button type="button" className="btn quiet" onClick={p.onClose}>{t("Cancel")}</button>
        <button className="btn primary" disabled={busy}>{busy ? t("Checking the domain…") : t("Continue")}</button>
      </footer>
    </form>
  );
}
