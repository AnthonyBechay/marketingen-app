import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

const DEFAULT_MODEL = "claude-opus-5-5";

// Models Anthropic has retired. If ANTHROPIC_MODEL still points at one of
// these (e.g. an old Coolify env var), every call would 404, so fall back.
const RETIRED_MODELS = [
  "claude-sonnet-4-5",
  "claude-sonnet-4-0",
  "claude-sonnet-4",
  "claude-opus-4-1",
  "claude-opus-4-0",
  "claude-3-7-sonnet",
  "claude-3-5-sonnet",
  "claude-3-5-haiku",
  "claude-3-haiku",
  "claude-3-opus",
];

function resolveModel(): string {
  const configured = process.env.ANTHROPIC_MODEL?.trim();
  if (!configured) return DEFAULT_MODEL;
  if (RETIRED_MODELS.some((m) => configured.startsWith(m))) {
    console.warn(
      `[anthropic] ANTHROPIC_MODEL="${configured}" is retired; using ${DEFAULT_MODEL} instead. Update the env var.`,
    );
    return DEFAULT_MODEL;
  }
  return configured;
}

export const ANTHROPIC_MODEL = resolveModel();

// `effort` is rejected by older models (Haiku 4.5, Sonnet 4.5 and earlier).
const SUPPORTS_EFFORT = !/haiku-4|sonnet-4-5|sonnet-4-0|claude-3/.test(ANTHROPIC_MODEL);

let _client: Anthropic | null = null;
export function anthropic() {
  if (!_client) {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new AiError("ANTHROPIC_API_KEY is not set on the server.");
    }
    _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return _client;
}

/** An error whose message is safe and readable to show in the UI. */
export class AiError extends Error {}

/**
 * Ask Claude for output that matches `schema`, using structured outputs so the
 * reply is always valid JSON of the right shape (no hand-parsing, no fences,
 * no broken escaping). Throws AiError with a human-readable message.
 */
export async function generateStructured<T extends z.ZodType>({
  system,
  user,
  schema,
  maxTokens = 16000,
  effort = "medium",
}: {
  system: string;
  /** Plain text, or content blocks (e.g. a screenshot plus text). */
  user: string | Anthropic.ContentBlockParam[];
  schema: T;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
}): Promise<z.infer<T>> {
  let resp;
  try {
    resp = await anthropic().messages.parse({
      model: ANTHROPIC_MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
      output_config: {
        ...(SUPPORTS_EFFORT ? { effort } : {}),
        format: zodOutputFormat(schema),
      },
    });
  } catch (e) {
    throw toAiError(e);
  }

  if (resp.stop_reason === "refusal") {
    throw new AiError("Claude declined this request. Try rephrasing the idea.");
  }
  if (resp.stop_reason === "max_tokens") {
    throw new AiError("The AI response was too long and got cut off. Try a shorter idea or fewer slides.");
  }
  if (resp.parsed_output == null) {
    throw new AiError("The AI returned no usable content. Please try again.");
  }
  return resp.parsed_output as z.infer<T>;
}

function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Anthropic.AuthenticationError) {
    return new AiError("The Anthropic API key is invalid. Check ANTHROPIC_API_KEY.");
  }
  if (e instanceof Anthropic.NotFoundError) {
    return new AiError(`Model "${ANTHROPIC_MODEL}" was not found. Check ANTHROPIC_MODEL.`);
  }
  if (e instanceof Anthropic.RateLimitError) {
    return new AiError("Rate limited by Anthropic. Wait a minute and try again.");
  }
  if (e instanceof Anthropic.BadRequestError) {
    return new AiError(`Anthropic rejected the request: ${e.message}`);
  }
  if (e instanceof Anthropic.APIError) {
    return new AiError(`Anthropic API error${e.status ? ` (${e.status})` : ""}. Try again shortly.`);
  }
  if (e instanceof Anthropic.AnthropicError && e.message.startsWith("Failed to parse structured output")) {
    console.error("[anthropic]", e.message);
    return new AiError(`The AI response didn't match the expected format: ${formatZodMessage(e.message)}`);
  }
  console.error("[anthropic]", e);
  return new AiError((e as Error)?.message || "Unknown AI error");
}

// The SDK embeds the raw Zod issue list (a JSON array) in its message.
// Turn it into "slides.2.stats: expected array; ..." for the UI.
function formatZodMessage(message: string): string {
  const start = message.indexOf("[");
  if (start === -1) return message;
  try {
    const issues = JSON.parse(message.slice(start)) as Array<{ path?: (string | number)[]; message?: string }>;
    return issues
      .slice(0, 3)
      .map((i) => `${(i.path ?? []).join(".") || "root"}: ${i.message ?? "invalid"}`)
      .join("; ");
  } catch {
    return message.slice(0, 200);
  }
}
