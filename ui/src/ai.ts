// Yapay zekâ bağlantısının bütün pencerelerde ortak durumu. Anahtar burada tutulmaz: denendikten sonra
// yalnızca Rust tarafında, bellekte durur. Diske sağlayıcı, adres ve model adı yazılır.
import { useSyncExternalStore } from "react";
import { api, type AiKind } from "./ipc";
import type { Prompt } from "./lib/ai";
import { t } from "./i18n";

export interface Provider {
  id: string;
  name: string;
  kind: AiKind;
  url: string;
}
export const PROVIDERS: Provider[] = [
  { id: "claude", name: "Claude", kind: "anthropic", url: "https://api.anthropic.com/v1" },
  { id: "openai", name: "OpenAI", kind: "openai", url: "https://api.openai.com/v1" },
  { id: "gemini", name: "Gemini", kind: "openai", url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { id: "ollama", name: t("Ollama (on this computer)"), kind: "ollama", url: "http://localhost:11434" },
  { id: "other", name: t("Another provider"), kind: "openai", url: "" },
];

export interface AiState {
  provider: string;
  url: string;
  model: string;
  models: string[];
  connected: boolean;
}

const SAVED = "terdesk.ai";
const listeners = new Set<() => void>();

function saved(): AiState {
  const first = PROVIDERS[0]!;
  const start = { provider: first.id, url: first.url, model: "", models: [], connected: false };
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(SAVED) ?? "null") as Partial<AiState> | null;
    const known = PROVIDERS.find((p) => p.id === v?.provider);
    return known ? { ...start, provider: known.id, url: String(v?.url || known.url), model: String(v?.model ?? "") } : start;
  } catch {
    return start;
  }
}
let state = saved();

function set(patch: Partial<AiState>) {
  state = { ...state, ...patch };
  const { provider, url, model } = state;
  localStorage.setItem(SAVED, JSON.stringify({ provider, url, model }));
  listeners.forEach((f) => f());
}

export const useAi = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => state,
  );

/** Metin yazmayan modeller listeyi kalabalıklaştırmasın. */
const OTHER_WORK = /embed|tts|whisper|audio|image|dall-e|moderation|realtime|transcri|babbage|davinci|imagen|veo|sora|lyria|aqa|robotics/i;

export async function connectAi(provider: Provider, url: string, key: string) {
  const all = await api.aiConnect(provider.kind, url, key);
  const chat = all.filter((m) => !OTHER_WORK.test(m));
  const models = chat.length ? chat : all;
  if (!models.length) {
    throw new Error(provider.kind === "ollama" ? t("Ollama has no models yet. Download one first, for example: ollama pull qwen2.5-coder") : t("This provider lists no models."));
  }
  set({ provider: provider.id, url, models, model: [state.model, provider.kind === "anthropic" ? "claude-opus-5-6" : ""].find((m) => models.includes(m)) ?? models[0]!, connected: true });
}
export const pickModel = (model: string) => set({ model });
export function forgetAi() {
  void api.aiForget();
  set({ connected: false, models: [] });
}

export const askAi = (p: Prompt) => api.aiAsk(state.model, p.system, p.prompt);

/** Metnin gideceği yer; bilgisayardan çıkmıyorsa null. */
export function destination(url: string): string | null {
  try {
    const { hostname, host } = new URL(url);
    return /^(?:localhost|127\.[\d.]+|\[::1\])$/.test(hostname) ? null : host;
  } catch {
    return url;
  }
}
