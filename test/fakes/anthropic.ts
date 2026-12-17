import { route } from "./network";

export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";

/** What a test sets `ANTHROPIC_API_KEY` to, so the AI Summary is made and reaches `anthropic`. */
export const ANTHROPIC_API_KEY = "test-anthropic-key";

/** The briefing as the model writes it (see the output schema in src/news-radar/briefing.ts). */
export type FakeBriefing = {
  enough: boolean;
  bottom_line: string;
  entries: {
    item: number;
    headline: string;
    happened: string;
    why: string;
    update: boolean;
    outlook: { text: string; likelihood: string; confidence: string } | null;
  }[];
  watch: { item: number; date: string; what: string }[];
};

type Next =
  | { kind: "reply"; text: string; stopReason: string; stopDetails?: unknown }
  | { kind: "error"; status: number; type: string; message: string }
  | { kind: "hang" }
  | { kind: "unreachable" };

/**
 * Stands in for the Anthropic Messages API, which the AI Summary reaches through the official
 * SDK and so through `fetch`. A test sets what Claude answers next (`writes`, `refuses`,
 * `answersWith`, `failsWith`, `hangs`, `unreachable`) and reads back each request's body and headers. Unset, it
 * writes a briefing with nothing worth briefing. The key is unset unless a test sets it
 * (`vi.stubEnv("ANTHROPIC_API_KEY", ANTHROPIC_API_KEY)`). `test/setup-env.ts` resets it before
 * each test.
 */
class FakeAnthropic {
  readonly requests: { body: { model: string; system: string; messages: { role: string; content: string }[]; [key: string]: unknown }; headers: Headers }[] = [];
  private queue: Next[] = [];

  reset(): void {
    this.requests.length = 0;
    this.queue = [];
  }

  /** The text of the last request's user message: the numbered items. */
  get lastPrompt(): string {
    const request = this.requests.at(-1);
    if (!request) throw new Error("the Anthropic API was not called");
    return request.body.messages[0].content;
  }

  /** Claude's next answer is this briefing. */
  writes(briefing: FakeBriefing): void {
    this.queue.push({ kind: "reply", text: JSON.stringify(briefing), stopReason: "end_turn" });
  }

  /** Claude's next answer is this text, as it is. */
  answersWith(text: string, stopReason = "end_turn"): void {
    this.queue.push({ kind: "reply", text, stopReason });
  }

  /** Claude declines the next request (and so does every fallback). */
  refuses(category = "general_harms"): void {
    this.queue.push({ kind: "reply", text: "", stopReason: "refusal", stopDetails: { type: "refusal", category, explanation: null } });
  }

  /** The next `times` requests get an API error. */
  failsWith(status: number, type = "api_error", message = "Something went wrong", times = 1): void {
    for (let i = 0; i < times; i++) this.queue.push({ kind: "error", status, type, message });
  }

  /** The next `times` requests never get an answer, until the caller gives up. */
  hangs(times = 1): void {
    for (let i = 0; i < times; i++) this.queue.push({ kind: "hang" });
  }

  /** The next request cannot connect. */
  unreachable(): void {
    this.queue.push({ kind: "unreachable" });
  }

  async handle(request: Request): Promise<Response> {
    const key = request.headers.get("x-api-key") ?? request.headers.get("authorization")?.replace(/^Bearer /, "");
    if (key !== ANTHROPIC_API_KEY) {
      return Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 });
    }
    this.requests.push({ body: await request.json(), headers: request.headers });
    const next = this.queue.shift() ?? { kind: "reply", text: JSON.stringify({ enough: false, bottom_line: "Nothing stood out.", entries: [], watch: [] }), stopReason: "end_turn" };
    if (next.kind === "hang") {
      return new Promise((_, reject) => request.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    }
    if (next.kind === "unreachable") throw new TypeError("fetch failed");
    if (next.kind === "error") {
      return Response.json({ type: "error", error: { type: next.type, message: next.message } }, { status: next.status, headers: { "x-should-retry": "false" } });
    }
    return Response.json({
      id: `msg_test_${this.requests.length}`,
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: next.stopReason === "refusal" ? [] : [{ type: "text", text: next.text, citations: null }],
      stop_reason: next.stopReason,
      stop_sequence: null,
      stop_details: next.stopDetails ?? null,
      usage: { input_tokens: 4000, output_tokens: 3000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    });
  }
}

export const anthropic = new FakeAnthropic();
route(ANTHROPIC_MESSAGES_URL, (request) => anthropic.handle(request));
