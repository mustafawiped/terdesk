import { describe, expect, it } from "vitest";
import { answer, brokenStops, buildFlow, describeFlow, haPace, narrow, paces, trace, traefikRule, type Goal } from "./flow";
import { parseHaproxy, parseHaStats } from "./haproxy";
import { parseRouting, world } from "./nginx";
import { parseSwarm, running } from "./swarm";
import sample from "./routing.sample.txt?raw";

// Örnek, deneme sunucusunda sh.routing() çıktısıdır: HAProxy önde, Nginx arkasında, yanında Swarm ve düz Docker.
const routing = parseRouting(sample);
const flow = buildFlow(routing, world(routing, ""));
const to = (g: Goal) => (g.gate ? `kapı ${g.gate}` : g.stop) + (g.down ? " yanıtsız" : "");
const via = (text: string) => {
  const q = trace(flow, text)!;
  return [q.port, ...q.hops.map((h) => h.gate.id), ...q.ends.map(to)].join(" ");
};

describe("yol haritası", () => {
  it("karşılayanlar sırayla ve iç içe dizilir", () => {
    expect(flow.gates.map((g) => `${g.id} ${g.depth}: ${g.doors.map((d) => d.port).join()}`)).toEqual([
      "haproxy 0: 8443,8444,15432", "nginx 1: 80", "swarm 0: 8085", "docker 0: 3000,8090",
    ]);
  });

  it("HAProxy kuralları gerçek kapsayıcı ve servislere bağlanır", () => {
    const ways = flow.gates[0]!.ways.map((w) => [w.names[0] ?? w.label, ...w.lanes.map((l) => `${l.path} ${l.goals.map(to).join(" + ")}`)]);
    expect(ways).toEqual([
      ["magaza.test", "/api c:site + n:3999 yanıtsız", "/ s:magaza_web"],
      ["eski.test", "/ c:selam"],
      ["", "/ kapı nginx"],
      ["veritabani", "/ r:10.9.9.9:5432 yanıtsız"],
    ]);
  });

  it("Swarm servisi kopyalarıyla tek duraktır", () => {
    const s = flow.stops.find((x) => x.id === "s:magaza_web")!;
    expect([s.group, s.want, s.copies.length, s.copies.every((c) => c.node === "web-01")]).toEqual(["magaza", 3, 3, true]);
    expect(flow.unreached).toEqual(["magaza_api", "icerde"]);
  });

  it("yanıt vermeyen duraklar tek geçişte bulunur", () => {
    const goals = flow.gates.flatMap((g) => g.ways.flatMap((w) => w.lanes.flatMap((l) => l.goals)));
    const slow = flow.stops.flatMap((s) => { const all = goals.filter((o) => o.stop === s.id); return all.some((o) => o.down) ? [[s.id, { whole: all.every((o) => o.down) }]] : []; });
    expect([...brokenStops(flow)].sort()).toEqual(slow.sort());
    expect(brokenStops(flow).get("n:3999")).toEqual({ whole: true });
    expect(brokenStops(flow).has("c:selam")).toBe(false);
  });

  it("adres hangi yoldan geçiyorsa onu gösterir", () => {
    expect(via("https://magaza.test:8443/api/urunler?s=1")).toBe("8443 haproxy c:site n:3999 yanıtsız");
    expect(via("magaza.test:8443/sepet")).toBe("8443 haproxy s:magaza_web");
    expect(via("elle.test/api/1")).toBe("80 nginx l:5000");
    expect(via("elle.test/api")).toBe("80 nginx l:5000"); // Nginx bunu /api/ adresine yönlendirir.
    expect(via("elle.test/apiler")).toBe(via("elle.test/"));
    expect(via("baska.test:8443")).toBe("8443 haproxy nginx files:/var/www/html");
    expect(trace(flow, "baska.test:8443")!.unknown).toBe(true);
    expect(via(":8090")).toBe("8090 docker c:selam");
  });

  it("adres olmayan yazı arama sayılır", () => {
    expect(answer(flow, "magaza_web").kind).toBe("search");
    expect(answer(flow, "elle.test").kind).toBe("trace");
    expect(answer(flow, "zzz").kind).toBe("none");
    expect(narrow(flow, "selam")!.stops.map((s) => s.id)).toEqual(["c:selam"]);
  });

  it("asistana giden düz yazı aynı yolu anlatır", () => {
    const text = describeFlow(flow);
    expect(text).toContain("HAProxy, enters on port 8443, 8444, 15432:");
    expect(text).toContain("nobody");
    expect(text).toMatch(/magaza\.test, www\.magaza\.test \/ -> service magaza_web port 8085, 3 of 3 copies running/);
    expect(text).toMatch(/any other name \/ -> on to Nginx/);
  });

  it("iki okuma arasındaki HAProxy istekleri dakikaya çevrilir", () => {
    const h = routing.haproxy!;
    const later = { ...h, at: h.at + 30_000, stats: new Map([...h.stats].map(([k, v]) => [k, { ...v, total: v.total + (k.startsWith("web/") ? 5 : 0) }])) };
    const pace = haPace(h, later);
    expect(pace.get("web/BACKEND")).toBe(10);
    const p = paces(flow, null, pace);
    expect(Math.max(...[...p.ways.values()].map((x) => x.count))).toBe(10);
  });

  it("HAProxy ve Swarm yokken harita yine kurulur", () => {
    const r = parseRouting("");
    expect(buildFlow(r, world(r, "")).gates).toEqual([]);
  });
});

describe("HAProxy ayarı", () => {
  it("tırnak, açıklama, https yönlendirmesi ve yalnız yerel kapı", () => {
    const h = parseHaproxy(`frontend web
  bind :80
  bind :443 ssl crt /etc/a.pem # açıklama
  bind 127.0.0.1:9000
  redirect scheme https code 301 if !{ ssl_fc }
  acl blog hdr(host) -i "blog.ornek.com"
  use_backend b if blog
backend b
  server s1 10.0.0.5:3000 check
  server s2 10.0.0.6:3000 backup`);
    expect(h.fronts[0]).toMatchObject({ name: "web", tcp: false, forced: true, binds: [{ port: 80, tls: false, local: false }, { port: 443, tls: true, local: false }, { port: 9000, local: true }] });
    expect(h.fronts[0]!.rules[0]).toMatchObject({ hosts: ["blog.ornek.com"], backend: "b" });
    expect(h.backends.get("b")!.map((s) => [s.name, s.backup])).toEqual([["s1", false], ["s2", true]]);
  });
  it("durum çıktısında kapalı sunucu", () => {
    const text = sample.split("==terdesk==").find((s) => s.includes("web,BACKEND"))!;
    const s = parseHaStats(text);
    expect([s.get("api/a1")!.up, s.get("api/a2")!.up]).toEqual([true, false]);
  });
});

it("Swarm kapalıyken servis yoktur", () => {
  expect(parseSwarm("inactive false").services).toEqual([]);
  expect(running(routing.swarm.services.find((s) => s.name === "magaza_web")!)).toBe(3);
});

it("Traefik kuralı alan adı ve yola ayrılır", () => {
  expect(traefikRule("Host(`a.com`) && PathPrefix(`/api`)")).toEqual([{ hosts: ["a.com"], paths: ["/api"], extra: "" }]);
  expect(traefikRule("Host(`a.com`) || Host(`b.com`)").flatMap((r) => r.hosts).sort()).toEqual(["a.com", "b.com"]);
});
