// Docker Swarm: hangi servis hangi kapıdan giriliyor, kaç kopyası nerede çalışıyor.

export interface Copy {
  name: string;
  node: string;
  state: "running" | "starting" | "failed";
  error: string;
}

export interface Service {
  name: string;
  image: string;
  /** Yığının adı (`docker stack deploy`). */
  stack: string | null;
  /** Kaç kopya istendiği; her makinede bir tane çalışansa null. */
  want: number | null;
  ports: { host: number; inner: number }[];
  ips: string[];
  labels: Record<string, string>;
  copies: Copy[];
}

export interface Swarm {
  /** "worker" makinede servislerin tamamı görülemez. */
  role: "none" | "worker" | "manager";
  nodes: { name: string; ready: boolean; manager: boolean }[];
  services: Service[];
}

const STATE = (text: string): Copy["state"] =>
  /^running/i.test(text) ? "running" : /^(?:new|allocated|pending|assigned|accepted|preparing|ready|starting)/i.test(text) ? "starting" : "failed";

export function parseSwarm(out: string): Swarm {
  const [head = "", ...lines] = out.split("\n");
  const [state, control] = head.trim().split(" ");
  const swarm: Swarm = { role: state !== "active" ? "none" : control === "true" ? "manager" : "worker", nodes: [], services: [] };
  for (const l of lines) {
    try {
      const v = JSON.parse(l.slice(2)) as never;
      if (l.startsWith("N ")) {
        const n = v as { Hostname: string; Status: string; ManagerStatus: string };
        swarm.nodes.push({ name: n.Hostname, ready: n.Status === "Ready", manager: !!n.ManagerStatus });
      } else if (l.startsWith("S ")) {
        const [name, labels, mode, ends, image] = v as [string, Record<string, string> | null, { Replicated?: { Replicas?: number } },
          { Ports?: { Protocol: string; TargetPort: number; PublishedPort?: number }[]; VirtualIPs?: { Addr?: string }[] } | null, string];
        swarm.services.push({
          name, image: image.replace(/@sha256:.*$/, ""), stack: labels?.["com.docker.stack.namespace"] ?? null, want: mode.Replicated ? (mode.Replicated.Replicas ?? 1) : null,
          ports: (ends?.Ports ?? []).flatMap((p) => (p.Protocol === "tcp" && p.PublishedPort ? [{ host: p.PublishedPort, inner: p.TargetPort }] : [])),
          ips: (ends?.VirtualIPs ?? []).flatMap((x) => x.Addr?.split("/")[0] || []), labels: labels ?? {}, copies: [],
        });
      } else if (l.startsWith("T ")) {
        const x = v as { Name: string; Node: string; DesiredState: string; CurrentState: string; Error: string };
        const at = x.Name.lastIndexOf(".");
        const s = swarm.services.find((y) => y.name === x.Name.slice(0, at));
        if (!s) continue;
        const slot = x.Name.slice(at + 1);
        const name = /^\d+$/.test(slot) ? slot : x.Node;
        const now = s.copies.find((c) => c.name === name);
        // Eski denemeler de listelenir: yalnızca nedeni alınır.
        if (/^(?:running|ready)$/i.test(x.DesiredState)) {
          if (now) Object.assign(now, { node: x.Node, state: STATE(x.CurrentState), error: x.Error || now.error });
          else s.copies.push({ name, node: x.Node, state: STATE(x.CurrentState), error: x.Error });
        } else if (now && !now.error) now.error = x.Error;
      }
    } catch {
      continue;
    }
  }
  for (const s of swarm.services) s.copies.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return swarm;
}

export const running = (s: Service) => s.copies.filter((c) => c.state === "running").length;
