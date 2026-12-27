import { describe, expect, it } from "vitest";
import { along } from "./motion";

describe("rayda yürüyen nokta", () => {
  it("köşeleri sırayla geçer, dönüşü keser atmaz", () => {
    const path = along("M0 0L90 0Q100 0 100 10L100 200");
    expect(path.size).toBeGreaterThan(90 + 190 + 14.1);
    expect(path.size).toBeLessThan(90 + 190 + 16.3);
    expect(path[0]).toEqual({ x: 0, y: 0, offset: 0 });
    expect(path.at(-1)).toEqual({ x: 100, y: 200, offset: 1 });
    expect(path.every((p, i) => !i || p.offset >= path[i - 1]!.offset)).toBe(true);
    expect(along("M5 5L5 5").map((p) => p.offset)).toEqual([0, 0]);
  });
});
