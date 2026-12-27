// Pencere yöneticisi: yalnızca konum, boyut ve sıra bilgisi. Çizim Window.tsx içinde.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Snap = "full" | "left" | "right" | null;

export interface Win<P = unknown> extends Rect {
  id: number;
  app: string;
  props: P;
  title: string;
  z: number;
  minimized: boolean;
  snap: Snap;
  /** Sağ kenarda durur; sonra açılanlar üstüne değil yanına gelir. */
  side?: boolean;
}

export interface Area {
  w: number;
  h: number;
}

export interface WmState {
  windows: Win[];
  nextId: number;
  topZ: number;
}

export type WmAction =
  | { type: "open"; app: string; props: unknown; title: string; w: number; h: number; area: Area; side?: boolean }
  | { type: "close"; id: number }
  | { type: "focus"; id: number }
  | { type: "minimize"; id: number }
  | { type: "place"; id: number; rect: Rect }
  | { type: "snap"; id: number; snap: Snap }
  | { type: "props"; id: number; props: unknown }
  | { type: "title"; id: number; title: string };

export const emptyWm: WmState = { windows: [], nextId: 1, topZ: 0 };

export const TITLE_H = 36;
export const MIN_W = 360;
export const MIN_H = 220;

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), Math.max(lo, hi));

/** Başlık çubuğu her zaman tutulabilir kalsın: pencere ekranın dışında kaybolamaz. */
export function keepReachable(r: Rect, area: Area): Rect {
  return { ...r, x: clamp(r.x, 80 - r.w, area.w - 80), y: clamp(r.y, 0, area.h - TITLE_H) };
}

/** Pencerenin şu an ekranda kapladığı yer. */
export function frame(win: Win, area: Area): Rect {
  switch (win.snap) {
    case "full":
      return { x: 0, y: 0, w: area.w, h: area.h };
    case "left":
      return { x: 0, y: 0, w: Math.floor(area.w / 2), h: area.h };
    case "right":
      return { x: Math.floor(area.w / 2), y: 0, w: Math.ceil(area.w / 2), h: area.h };
    default:
      return keepReachable(win, area);
  }
}

export function active(state: WmState): Win | undefined {
  return state.windows.filter((w) => !w.minimized).reduce<Win | undefined>((a, b) => (!a || b.z > a.z ? b : a), undefined);
}

export function wm(state: WmState, a: WmAction): WmState {
  const edit = (id: number, patch: Partial<Win>) => ({
    ...state,
    windows: state.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)),
  });
  switch (a.type) {
    case "open": {
      const beside = state.windows.find((w) => w.side && !w.minimized && !w.snap && w.x > a.area.w / 2);
      const room = beside && !a.side ? beside.x : a.area.w;
      const w = Math.min(a.w, room - 32);
      const h = a.side ? a.area.h - 32 : Math.min(a.h, a.area.h - 32);
      // Üst üste binmesin diye her yeni pencere biraz kayar.
      const step = (state.windows.length % 7) * 28;
      const x = a.side ? room - w - 16 : clamp((room - w) / 2 - 60 + step, 16, room - w - 16);
      const y = clamp((a.area.h - h) / 2 - 60 + step, 16, a.area.h - h - 16);
      const win: Win = {
        id: state.nextId, app: a.app, props: a.props, title: a.title,
        x: Math.round(x), y: Math.round(y), w, h,
        z: state.topZ + 1, minimized: false, snap: null, ...(a.side && { side: true }),
      };
      return { windows: [...state.windows, win], nextId: state.nextId + 1, topZ: state.topZ + 1 };
    }
    case "close":
      return { ...state, windows: state.windows.filter((w) => w.id !== a.id) };
    case "focus": {
      const win = state.windows.find((w) => w.id === a.id);
      if (!win || (win.z === state.topZ && !win.minimized)) return state;
      return { ...edit(a.id, { z: state.topZ + 1, minimized: false }), topZ: state.topZ + 1 };
    }
    case "minimize":
      return edit(a.id, { minimized: true });
    case "place":
      return edit(a.id, { ...a.rect, w: Math.max(MIN_W, a.rect.w), h: Math.max(MIN_H, a.rect.h), snap: null });
    case "snap":
      return edit(a.id, { snap: a.snap });
    case "props":
      return edit(a.id, { props: a.props });
    case "title":
      return state.windows.some((w) => w.id === a.id && w.title !== a.title) ? edit(a.id, { title: a.title }) : state;
  }
}
