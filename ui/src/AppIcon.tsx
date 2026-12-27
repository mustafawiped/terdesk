import type { AppId } from "./desk";
import { APPS } from "./apps/registry";

/** Uygulamanın kendi renginde karosu. Görev çubuğunda, başlıkta ve menüde aynı karo durur. */
export function AppIcon({ app, size }: { app: AppId; size: number }) {
  const { icon: Icon, tint } = APPS[app];
  return (
    <i className="app-icon" style={{ background: tint[0], color: tint[1], width: size, height: size, borderRadius: size * .27 }} aria-hidden="true">
      <Icon size={Math.round(size * .62)} strokeWidth={size > 24 ? 1.9 : 2.2} />
    </i>
  );
}
