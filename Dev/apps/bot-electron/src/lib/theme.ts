export type ThemeKey = "velora" | "ocean" | "midnight" | "brand";

export interface ThemeMeta {
  key: ThemeKey;
  label: string;
  description: string;
  accentColor: string;
  dynamic?: boolean;
}

export const THEMES: ThemeMeta[] = [
  {
    key: "velora",
    label: "Velora",
    description: "Official brand — warm dark & amber gold",
    accentColor: "#f59e0b",
  },
  {
    key: "ocean",
    label: "Ocean",
    description: "Blue-teal, original theme",
    accentColor: "#31c48d",
  },
  {
    key: "midnight",
    label: "Midnight",
    description: "Pure dark with indigo accents",
    accentColor: "#6366f1",
  },
  {
    key: "brand",
    label: "Your Brand",
    description: "Pulls accent color from your Velora profile",
    accentColor: "#888888",
    dynamic: true,
  },
];

const STORAGE_KEY = "velora.theme";
const BRAND_ACCENT_KEY = "velora.brandAccent";
const DEFAULT_THEME: ThemeKey = "velora";

export function getTheme(): ThemeKey {
  const stored = localStorage.getItem(STORAGE_KEY) as ThemeKey | null;
  return stored && THEMES.some((t) => t.key === stored) ? stored : DEFAULT_THEME;
}

export function getCachedBrandAccent(): string {
  return localStorage.getItem(BRAND_ACCENT_KEY) || "#888888";
}

export function setTheme(key: ThemeKey): void {
  localStorage.setItem(STORAGE_KEY, key);
  document.documentElement.setAttribute("data-theme", key);
  if (key !== "brand") {
    document.documentElement.style.removeProperty("--accent");
    document.documentElement.style.removeProperty("--accent-strong");
    document.documentElement.style.removeProperty("--scroll-thumb");
    document.documentElement.style.removeProperty("--scroll-thumb-hover");
  }
}

export function initTheme(): void {
  const key = getTheme();
  setTheme(key);
  if (key === "brand") {
    const cached = getCachedBrandAccent();
    if (cached !== "#888888") {
      applyBrandAccent(cached);
    }
  }
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.replace("#", "").match(/^([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
  return m ? { r: parseInt(m[1] ?? "0", 16), g: parseInt(m[2] ?? "0", 16), b: parseInt(m[3] ?? "0", 16) } : null;
}

function darkenHex(hex: string, amount: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  return [rgb.r, rgb.g, rgb.b]
    .map((c) => Math.max(0, Math.round(c * (1 - amount))).toString(16).padStart(2, "0"))
    .reduce((acc, h) => acc + h, "#");
}

export function applyBrandAccent(accentColor: string): void {
  localStorage.setItem(BRAND_ACCENT_KEY, accentColor);
  const el = document.documentElement;
  el.style.setProperty("--accent", accentColor);
  el.style.setProperty("--accent-strong", darkenHex(accentColor, 0.2));
  const rgb = hexToRgb(accentColor);
  if (rgb) {
    el.style.setProperty("--scroll-thumb", `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.45)`);
    el.style.setProperty("--scroll-thumb-hover", `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.7)`);
  }
  const brandMeta = THEMES.find((t) => t.key === "brand");
  if (brandMeta) brandMeta.accentColor = accentColor;
}
