// Her sunucunun kendi duvar rengi var: hangi makinede olduğun ilk bakışta belli olsun diye.
export const COLORS = [
  { id: "petrol", name: "Petrol", hex: "#1d4a52" },
  { id: "erik", name: "Erik", hex: "#55304f" },
  { id: "cam", name: "Çam", hex: "#2b4b36" },
  { id: "kiremit", name: "Kiremit", hex: "#873a2a" },
  { id: "lacivert", name: "Lacivert", hex: "#2b3f6b" },
  { id: "fume", name: "Füme", hex: "#3d4447" },
] as const;

export const hexOf = (id: string) => COLORS.find((c) => c.id === id)?.hex ?? COLORS[0].hex;
