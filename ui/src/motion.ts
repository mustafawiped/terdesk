// Ortak canlandırmalar. Hepsi Görünüm penceresindeki hareket ayarına uyar; Windows'ta hareket kapalıysa hep o kazanır.
import { prefs } from "./prefs";
export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const calm = () => still() || prefs().motion !== "full";

/** Rayın köşe noktaları ve oradaki yol payı. Raylar yalnızca M, L ve Q ile çizilir; her dönüş kısa doğrulara bölünür. */
export function along(d: string): { x: number; y: number; offset: number }[] & { size: number } {
  const points: { x: number; y: number; offset: number }[] = [];
  let size = 0;
  const to = (x: number, y: number) => {
    const last = points.at(-1);
    if (last) size += Math.hypot(x - last.x, y - last.y);
    points.push({ x, y, offset: size });
  };
  for (const m of d.matchAll(/([MLQ])([^MLQ]+)/g)) {
    const [a, b, c, e] = m[2]!.trim().split(/[\s,]+/).map(Number) as [number, number, number, number];
    if (m[1] !== "Q") { to(a, b); continue; }
    const from = points.at(-1)!;
    for (let k = 1; k <= 6; k++) { const u = k / 6, v = 1 - u; to(v * v * from.x + 2 * v * u * a + u * u * c, v * v * from.y + 2 * v * u * b + u * u * e); }
  }
  for (const p of points) p.offset = size ? p.offset / size : 0;
  return Object.assign(points, { size });
}

/** Bir noktayı rayların üzerinden sırayla geçirir; satıra girince satır parlar. */
export async function travel(layer: HTMLElement, legs: { d: string; row: string }[], { bad = false, big = false } = {}): Promise<void> {
  if (calm() || !legs.length) return;
  const dot = document.createElement("i");
  dot.className = `packet ${bad ? "bad" : ""} ${big ? "big" : ""}`;
  layer.append(dot);
  const half = big ? 8.5 : 4.5;
  try {
    for (const leg of legs) {
      const path = along(leg.d);
      // `offset-path` her karede bütün haritayı ana iş parçacığında yeniden katmanlatır; `translate` ekran kartında yürür.
      await dot.animate(path.map((p) => ({ translate: `${p.x - half}px ${p.y - half}px`, offset: p.offset })), { duration: (path.size / (big ? 420 : 560)) * 1000, easing: "cubic-bezier(.45, .1, .55, .9)", fill: "forwards" }).finished;
      if (leg.row) {
        const row = layer.parentElement?.querySelector(`[data-row="${CSS.escape(leg.row)}"]`);
        row?.animate([{ backgroundColor: "color-mix(in oklab, var(--marigold) 34%, transparent)" }, { backgroundColor: "transparent" }], { duration: big ? 900 : 500, easing: "ease-out" });
        if (big) await new Promise((done) => setTimeout(done, 260));
      }
    }
    await dot.animate([{ scale: 1, opacity: 1 }, { scale: 2.6, opacity: 0 }], { duration: 260, easing: "ease-out", fill: "forwards" }).finished;
  } catch {
    // Pencere kapandıysa canlandırma yarıda kesilir.
  } finally {
    dot.remove();
  }
}

const GLIDE = "cubic-bezier(.2, .8, .2, 1)";

/** Pencere ile görev çubuğundaki simgesi arasındaki dönüşüm. */
function towardsTask(el: HTMLElement, app: string): string | null {
  const task = el.closest(".desktop")?.querySelector(`.task[data-app="${app}"]`)?.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  if (!task || !box.width) return null;
  return `translate(${task.x + task.width / 2 - box.x - box.width / 2}px, ${task.y + task.height / 2 - box.y - box.height / 2}px) scale(.12)`;
}

/** Pencere simgesinden çıkar ya da simgesine iner. */
export function hop(el: HTMLElement, app: string, open: boolean): Promise<unknown> {
  const far = calm() ? null : towardsTask(el, app);
  if (!far) return Promise.resolve();
  const frames = [{ transform: far, opacity: 0 }, { opacity: 1, offset: .45 }, { transform: "none", opacity: 1 }];
  return el.animate(open ? frames : [frames[2]!, { opacity: 1, offset: .4 }, frames[0]!], { duration: open ? 240 : 190, easing: open ? GLIDE : "cubic-bezier(.5, 0, .8, .4)" }).finished.catch(() => {});
}

/** Uzun listenin kopyasında yalnızca ekrandaki satırlar kalır: binlerce satırı bir kez daha yerleştirmek pencereyi yarım saniye geç kapatıyordu. */
function thin(list: Element, copy: Element, box: DOMRect) {
  // Haritada parçalar kendi yerini taşır ve sırası yüksekliğe göre değildir.
  if (list instanceof SVGElement || getComputedStyle(list.lastElementChild!).position === "absolute") return;
  const rows = [...list.children], copies = [...copy.children];
  const first = rows.findIndex((r) => r.getBoundingClientRect().bottom > box.top);
  if (first < 0) return;
  const after = rows.findIndex((r, i) => i > first && r.getBoundingClientRect().top > box.bottom);
  copies.forEach((c, i) => (i < first || (after > 0 && i >= after)) && c.remove());
  if (!first) return;
  // Üstte kalanların yerini tek bir boş satır tutar.
  const gap = copies[0]!.cloneNode() as HTMLElement;
  gap.style.height = `${rows[first]!.getBoundingClientRect().top - rows[0]!.getBoundingClientRect().top}px`;
  gap.style.padding = "0";
  copy.prepend(gap);
}

/** Kapanan pencere küçülerek söner. Pencerenin kendisi beklemeden kapanır; sönen, onun görüntüsüdür. */
export function vanish(el: HTMLElement | null) {
  if (!el || el.hidden || calm()) return;
  const ghost = document.createElement("div");
  ghost.className = el.className;
  ghost.style.cssText = el.style.cssText;
  ghost.inert = true;
  ghost.ariaHidden = "true";
  ghost.append(...(el.cloneNode(true) as HTMLElement).childNodes);
  const now = ghost.querySelectorAll("*");
  const scrolled: [Element, number][] = [];
  const box = el.getBoundingClientRect();
  el.querySelectorAll("*").forEach((x, i) => {
    if (x.scrollTop) scrolled.push([now[i]!, x.scrollTop]);
    if (x.childElementCount > 100) thin(x, now[i]!, box);
  });
  el.parentElement!.append(ghost);
  for (const [x, top] of scrolled) x.scrollTop = top;
  const done = () => ghost.remove();
  ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.95)" }], { duration: 130, easing: "ease-in", fill: "forwards" }).finished.then(done, done);
}

/** Pencere yaslanınca ya da eski boyutuna dönünce arayı kayarak alır. */
export function reshape(el: HTMLElement, from: { x: number; y: number; w: number; h: number }, to: typeof from) {
  if (calm()) return;
  const at = (r: typeof from) => ({ left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  el.animate([at(from), at(to)], { duration: 220, easing: GLIDE });
}

/** Klasöre girerken liste sağdan, çıkarken soldan gelir. */
export function step(el: Element | null, dx: number) {
  if (el && !calm()) el.animate([{ transform: `translateX(${dx}px)`, opacity: .2 }, { transform: "none", opacity: 1 }], { duration: 200, easing: GLIDE });
}
