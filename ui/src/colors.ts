// Her sunucunun kendi duvar rengi var: hangi makinede olduğun ilk bakışta belli olsun diye.
import { t } from "./i18n";
export const COLORS = [
  { id: "petrol", name: t("Petrol"), hex: "#1d4a52" },
  { id: "erik", name: t("Plum"), hex: "#55304f" },
  { id: "cam", name: t("Pine"), hex: "#2b4b36" },
  { id: "kiremit", name: t("Brick"), hex: "#873a2a" },
  { id: "lacivert", name: t("Navy"), hex: "#2b3f6b" },
  { id: "fume", name: t("Charcoal"), hex: "#3d4447" },
] as const;

export const hexOf = (id: string) => COLORS.find((c) => c.id === id)?.hex ?? COLORS[0].hex;
