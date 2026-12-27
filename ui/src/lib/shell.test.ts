import { describe, expect, it } from "vitest";
import * as sh from "./shell";

const S = `echo ${sh.SECTION}`;
const count = (command: string) => command.split(S).length;
const has = (command: string, ...parts: string[]) => parts.map((p) => command.indexOf(p));

describe("aynı anda çalışan bölümler", () => {
  it("bölüm sayısı değişmez: çözücüler bölümleri sırasıyla tanır", () => {
    expect(count(sh.updates())).toBe(9);
    expect(count(sh.routing())).toBe(12);
    expect(count(sh.containers())).toBe(2);
    expect(count(sh.services())).toBe(2);
  });

  it("kurulum sürüyor mu diye bakan satır, kendi apt denemelerimiz bittikten sonra çalışır", () => {
    const [list, plan, orphans, busy] = has(sh.updates(), "apt list", "--with-new-pkgs", "autoremove", "pgrep");
    expect(Math.max(list!, plan!, orphans!)).toBeLessThan(busy!);
    // Boru hattının dışında: önceki bölümün `cat`i bitmeden sıra gelmez.
    expect(sh.updates().slice(0, busy).lastIndexOf("cat; }")).toBeGreaterThan(Math.max(list!, plan!, orphans!));
  });
});

describe("docker", () => {
  it("kapsayıcı listesi Docker'a dosya boyutlarını saydırmaz", () => {
    expect(sh.containers()).toContain("docker ps -a --size=false ");
  });
  it("Swarm yöneticisi olmayan sunucuda düğüm ve servis sorulmaz", () => {
    const [gate, nodes, services] = has(sh.routing(), '[ "${w#* }" = true ] &&', "docker node ls", "docker service ls");
    expect(gate).toBeGreaterThan(0);
    expect(nodes).toBeGreaterThan(gate!);
    expect(services).toBeGreaterThan(gate!);
  });
});
