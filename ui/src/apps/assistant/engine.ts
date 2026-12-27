// Konuşmayı yürütür: Claude'a sorar, okuyan araçları çalıştırır, planı kullanıcıya getirir. Pencereden bağımsız yaşar.
import { api, explain, isCancelled } from "../../ipc";
import type { Desk } from "../../desk";
import { describeScreen, outgoing, systemPrompt, TOOLS } from "../../lib/assistant";
import type { Step } from "../../lib/project";
import { lang, LANGUAGES, t } from "../../i18n";
import { Toolbox } from "./tools";

export type PlanStatus = "waiting" | "running" | "done" | "failed" | "declined";
export type Item =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "text"; text: string }
  | { id: number; kind: "tool"; title: string; sent: string | null; failed: boolean }
  | { id: number; kind: "plan"; summary: string; steps: Step[]; status: PlanStatus; at: number; error: string };

export interface View {
  items: Item[];
  /** Sürerken ne yaptığı; boşsa beklemede. */
  doing: "" | "thinking" | "reading" | "waiting" | "running";
  error: string;
  /** Hatadan sonra kaldığı yerden sürdürülebilir. */
  canRetry: boolean;
  tokens: number;
}

interface Block { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }
interface Answer {
  content: Block[];
  stop_reason: string;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
}
type Message = { role: "user" | "assistant"; content: unknown };
type Result = { type: "tool_result"; tool_use_id: string; content: string; is_error?: true };

const EMPTY: View = { items: [], doing: "", error: "", canRetry: false, tokens: 0 };
/** Sonsuz döngüde kullanıcının parası harcanmasın. */
const MAX_ROUNDS = 40;

export class Assistant {
  view = EMPTY;
  private messages: Message[] = [];
  private listeners = new Set<() => void>();
  private next = 1;
  private stopped = false;
  private decide: ((ok: boolean) => void) | null = null;
  private readonly tools: Toolbox;

  constructor(desk: Desk) {
    this.tools = new Toolbox(desk);
  }

  /** Yetki ya da profil değişince masaüstü yenilenir. */
  use(desk: Desk) {
    this.tools.desk = desk;
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.view;
  private set(patch: Partial<View>) {
    this.view = { ...this.view, ...patch };
    this.listeners.forEach((f) => f());
  }
  private add(item: { kind: "user" | "text"; text: string } | Omit<Extract<Item, { kind: "tool" }>, "id"> | Omit<Extract<Item, { kind: "plan" }>, "id">): number {
    const id = this.next++;
    this.set({ items: [...this.view.items, { ...item, id } as Item] });
    return id;
  }
  private patch(id: number, patch: object) {
    this.set({ items: this.view.items.map((i) => (i.id === id ? ({ ...i, ...patch } as Item) : i)) });
  }

  reset() {
    if (this.view.doing) return;
    this.messages = [];
    this.set(EMPTY);
  }
  stop() {
    this.stopped = true;
    void api.aiCancel();
    this.decide?.(false);
  }
  answer(ok: boolean) {
    this.decide?.(ok);
  }

  async send(text: string, model: string) {
    if (this.view.doing || !text.trim()) return;
    this.add({ kind: "user", text: text.trim() });
    this.set({ doing: "thinking", error: "", canRetry: false });
    this.stopped = false;
    this.tools.heard(text);
    await this.tools.refreshSecrets().catch(() => {});
    const screen = outgoing(describeScreen(this.tools.desk.screen()), this.tools.secrets);
    this.messages.push({ role: "user", content: [
      { type: "text", text: `<screen>\n${screen}\n</screen>` },
      { type: "text", text: outgoing(text.trim(), this.tools.secrets) },
    ] });
    await this.loop(model);
  }
  async retry(model: string) {
    if (this.view.doing || !this.view.canRetry) return;
    this.stopped = false;
    await this.loop(model);
  }

  private body(model: string): string {
    const { info } = this.tools.desk;
    const system = systemPrompt({ hostname: info.hostname, os: info.os, user: info.user, home: info.home, root: info.root, tools: [...info.tools].sort(), language: lang === "tr" ? "Turkish" : (LANGUAGES.find(([id]) => id === lang)?.[1] ?? "English") });
    return JSON.stringify({
      model, max_tokens: 16000, tools: TOOLS,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      cache_control: { type: "ephemeral" },
      messages: this.messages,
    });
  }

  private async loop(model: string) {
    this.set({ error: "", canRetry: false });
    try {
      if (this.stopped) return;
      for (let round = 0; ; round++) {
        if (round === MAX_ROUNDS) return this.set({ error: t("The assistant stopped after {0} rounds. Write \"continue\" if it should go on.", MAX_ROUNDS) });
        this.set({ doing: "thinking" });
        const a = JSON.parse(await api.aiChat(this.body(model))) as Answer;
        const u = a.usage;
        this.set({ tokens: this.view.tokens + (u?.input_tokens ?? 0) + (u?.output_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) });
        if (a.stop_reason === "refusal") return this.set({ error: t("Claude declined to answer this. Try saying it differently, or start a new conversation.") });
        if (!Array.isArray(a.content)) throw new Error(t("The address answered, but not like Claude."));
        // Yanıt birebir saklanır: düşünce blokları değişirse bir sonraki istek reddedilir.
        if (a.content.length) this.messages.push({ role: "assistant", content: a.content });
        for (const b of a.content) if (b.type === "text" && b.text?.trim()) this.add({ kind: "text", text: b.text.trim() });

        const calls = a.content.filter((b) => b.type === "tool_use");
        if (calls.length) {
          const results = await this.runTools(calls, a.stop_reason === "tool_use");
          this.messages.push({ role: "user", content: results });
          if (this.stopped) return;
          continue;
        }
        if (a.stop_reason === "pause_turn") continue;
        if (a.stop_reason === "max_tokens") return this.set({ error: t("The answer was cut off. Write \"continue\" if it should go on.") });
        if (a.stop_reason === "model_context_window_exceeded") return this.set({ error: t("This conversation is too long. Start a new one.") });
        return;
      }
    } catch (e) {
      if (!this.stopped) this.set({ error: explain(e), canRetry: true });
    } finally {
      this.set({ doing: "" });
    }
  }

  /** Her çağrının bir sonucu olmalı; durdurulunca ya da yarım gelince de. */
  private async runTools(calls: Block[], whole: boolean): Promise<Result[]> {
    const failed = (c: Block, why: string): Result => ({ type: "tool_result", tool_use_id: c.id!, content: why, is_error: true });
    if (!whole) return calls.map((c) => failed(c, "The answer was cut off before this call was complete, so it did not run. Try again with less text."));
    const results = new Map<string, Result>();
    this.set({ doing: "reading" });
    await Promise.all(calls.filter((c) => c.name !== "propose_plan").map(async (c) => {
      const input = (typeof c.input === "object" && c.input) || {};
      const id = this.add({ kind: "tool", title: Toolbox.label(c.name!, input), sent: null, failed: false });
      try {
        const sent = this.stopped ? "The user stopped this." : await this.tools.use(c.name!, input);
        this.patch(id, { sent });
        results.set(c.id!, { type: "tool_result", tool_use_id: c.id!, content: sent });
      } catch (e) {
        const sent = isCancelled(e) ? "The user did not give administrator rights." : outgoing(explain(e), this.tools.secrets);
        this.patch(id, { sent, failed: true });
        results.set(c.id!, failed(c, sent));
      }
    }));
    // Planlar sırayla: ikincisi, birincinin sonucundan sonra sorulur.
    for (const c of calls.filter((c) => c.name === "propose_plan")) {
      results.set(c.id!, this.stopped ? failed(c, "The user stopped this. Nothing was changed.") : await this.runPlan(c).catch((e) => failed(c, outgoing(explain(e), this.tools.secrets))));
    }
    return calls.map((c) => results.get(c.id!)!);
  }

  private async runPlan(c: Block): Promise<Result> {
    const steps = await this.tools.plan(c.input?.steps);
    const done = (content: string, bad = false): Result => ({ type: "tool_result", tool_use_id: c.id!, content, ...(bad && { is_error: true as const }) });
    if (this.stopped) return done("The user stopped this. Nothing was changed.", true);
    const id = this.add({ kind: "plan", summary: String(c.input?.summary ?? "").slice(0, 1000), steps, status: "waiting", at: 0, error: "" });
    this.set({ doing: "waiting" });
    const ok = await new Promise<boolean>((resolve) => (this.decide = resolve));
    this.decide = null;
    if (!ok) {
      this.patch(id, { status: "declined" });
      return done("The user declined this plan. Nothing was changed.");
    }
    this.set({ doing: "running" });
    this.patch(id, { status: "running" });
    const told: string[] = [];
    // Yalnızca onay kartında gösterilen adımlar, gösterildiği sırayla.
    for (const [at, s] of steps.entries()) {
      if (this.stopped) {
        this.patch(id, { status: "failed", at, error: t("Stopped at \"{0}\".", s.title) });
        this.tools.desk.touch();
        return done([...told, `The user stopped the plan before step ${at + 1}. It and the steps after it did not run.`].join("\n"), true);
      }
      this.patch(id, { at });
      const r = await this.tools.execute(s);
      told.push(outgoing(`Step ${at + 1} (${s.title}): ${r.ok ? "done" : "FAILED"}${r.output ? `\n${r.output}` : ""}`, this.tools.secrets, "end"));
      if (!r.ok) {
        this.patch(id, { status: "failed", at, error: r.output.slice(-1500) });
        this.tools.desk.touch();
        return done([...told, at + 1 < steps.length ? `The ${steps.length - at - 1} steps after it did not run.` : ""].filter(Boolean).join("\n"), true);
      }
    }
    this.patch(id, { status: "done", at: steps.length });
    // Açık pencereler yeni durumu göstersin.
    this.tools.desk.touch();
    return done(told.join("\n"));
  }
}

const all = new Map<number, Assistant>();
/** Pencere kapansa da konuşma, sunucuyla bağlantı sürdükçe kalır. */
export function assistantFor(desk: Desk): Assistant {
  let a = all.get(desk.id);
  if (!a) all.set(desk.id, (a = new Assistant(desk)));
  a.use(desk);
  return a;
}
export function assistantForget(session: number) {
  const a = all.get(session);
  if (a?.view.doing) a.stop();
  all.delete(session);
}
