import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { calm } from "./motion";

/** Listeden çıkanları kapanış canlandırması bitene kadar elde tutar. */
export function useExits<T>(items: T[], id: (x: T) => string | number, ms = 170): { item: T; leaving: boolean }[] {
  const last = useRef(items);
  const [gone, setGone] = useState<T[]>([]);
  useLayoutEffect(() => {
    const left = last.current.filter((o) => !items.some((n) => id(n) === id(o)));
    last.current = items;
    if (!left.length || calm()) return;
    setGone((g) => [...g, ...left]);
    setTimeout(() => setGone((g) => g.filter((x) => !left.includes(x))), ms);
  });
  return [...items.map((item) => ({ item, leaving: false })), ...gone.filter((g) => !items.some((n) => id(n) === id(g))).map((item) => ({ item, leaving: true }))];
}

/** Sırası değişen satırlar yeni yerlerine kayar. Yalnızca ilk `most` satır izlenir. */
export function useShuffle(ref: RefObject<HTMLElement | null>, order: string, most = 40) {
  const before = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const now = new Map<string, number>();
    const moved: [HTMLElement, number][] = [];
    for (let el = ref.current?.firstElementChild as HTMLElement | null | undefined; el && now.size < most; el = el.nextElementSibling as HTMLElement | null) {
      const key = el.dataset.key ?? "";
      const top = el.offsetTop;
      const old = before.current.get(key);
      now.set(key, top);
      if (old !== undefined && old !== top) moved.push([el, old - top]);
    }
    before.current = now;
    // Önce hepsi ölçülür, sonra oynatılır: araya giren her canlandırma tabloyu yeniden yerleştiriyordu.
    if (moved.length && !calm())
      for (const [el, by] of moved) el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }, [ref, order, most]);
}
