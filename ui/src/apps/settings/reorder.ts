import { useEffect, useLayoutEffect, useRef, type MouseEvent, type PointerEvent as RPointerEvent } from "react";
import { calm } from "../../motion";

const GLIDE = "cubic-bezier(.2, .8, .2, 1)";
const middle = (el: HTMLElement) => el.offsetLeft + el.offsetWidth / 2;

/**
 * Yan yana duran simgeleri sürükleyerek dizer. Simge imleci izler, geçtiği komşular yer açar.
 * `ids` taşınabilenlerdir; şeritte her birinin düğmesi `data-app` taşır.
 */
export function useReorder<A extends string>(ids: A[], onMove: (id: A, target: A, after: boolean) => void) {
  const strip = useRef<HTMLDivElement>(null);
  const held = useRef<{ id: A; el: HTMLElement; from: number; grab: number; x: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const spots = useRef(new Map<string, number>());
  const stop = useRef<AbortController | null>(null);
  const now = useRef({ ids, onMove });
  now.current = { ids, onMove };

  const find = (id: A) => strip.current?.querySelector<HTMLElement>(`[data-app="${id}"]`) ?? null;
  const follow = () => {
    const h = held.current;
    if (h?.moved) h.el.style.transform = `translateX(${h.x - middle(h.el)}px)`;
  };

  // Yeri değişen simge yeni yerine kayar: taşıyan ister fare olsun ister düğmeler.
  useLayoutEffect(() => {
    // Şerit gizliyken bütün yerler sıfırdır; görünür olunca simgeler oradan uçmasın.
    if (!strip.current?.offsetWidth) return spots.current.clear();
    const next = new Map<string, number>();
    for (const el of strip.current.querySelectorAll<HTMLElement>("[data-app]")) {
      const id = el.dataset.app!;
      const old = spots.current.get(id);
      next.set(id, el.offsetLeft);
      if (old !== undefined && old !== el.offsetLeft && id !== held.current?.id && !calm())
        el.animate([{ transform: `translateX(${old - el.offsetLeft}px)` }, { transform: "none" }], { duration: 240, easing: GLIDE });
    }
    spots.current = next;
    follow();
  });
  useEffect(() => () => stop.current?.abort(), []);

  const onPointerDown = (e: RPointerEvent) => {
    dragged.current = false;
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-app]");
    const id = el?.dataset.app as A;
    if (e.button !== 0 || !el || !now.current.ids.includes(id)) return;
    const local = (x: number) => x - strip.current!.getBoundingClientRect().left + strip.current!.scrollLeft;
    held.current = { id, el, from: e.clientX, grab: local(e.clientX) - middle(el), x: 0, moved: false };
    stop.current?.abort();
    const { signal } = (stop.current = new AbortController());

    addEventListener("pointermove", (ev) => {
      const h = held.current!;
      if (!h.moved && Math.abs(ev.clientX - h.from) < 6) return;
      h.moved = dragged.current = true;
      h.el.dataset.held = "";
      h.x = Math.max(0, Math.min(strip.current!.scrollWidth, local(ev.clientX) - h.grab));
      follow();
      const at = now.current.ids.indexOf(h.id);
      const before = now.current.ids.slice(0, at).find((o) => { const n = find(o); return n && h.x < middle(n); });
      const after = now.current.ids.slice(at + 1).findLast((o) => { const n = find(o); return n && h.x > middle(n); });
      if (before) now.current.onMove(h.id, before, false);
      else if (after) now.current.onMove(h.id, after, true);
    }, { signal });

    const drop = () => {
      stop.current?.abort();
      const h = held.current;
      held.current = null;
      if (!h?.moved) return;
      const from = h.el.style.transform;
      h.el.style.transform = "";
      delete h.el.dataset.held;
      if (!calm()) h.el.animate([{ transform: from }, { transform: "none" }], { duration: 260, easing: GLIDE });
    };
    addEventListener("pointerup", drop, { signal });
    addEventListener("pointercancel", drop, { signal });
  };
  // Bırakmak tıklama sayılmasın: taşınan simge penceresini açmasın.
  const onClickCapture = (e: MouseEvent) => {
    if (!dragged.current || e.detail === 0) return;
    dragged.current = false;
    e.stopPropagation();
  };
  return { ref: strip, onPointerDown, onClickCapture };
}
