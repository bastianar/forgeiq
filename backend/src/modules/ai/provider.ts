import { AppError } from '../../shared/errors/app-error.js';

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  callId: string;
  name: string;
  arguments: string;
}

export interface ModelRequest {
  instructions: string;
  input: unknown[];
  tools: ToolDefinition[];
  signal: AbortSignal;
}

export interface ModelReply {
  text: string;
  /** The reply was cut off at the output limit. */
  truncated: boolean;
  toolCalls: ToolCall[];
  /** Replayed as input on the next round, exactly as received. */
  items: unknown[];
  tokens: number;
}

export type AiProvider = (request: ModelRequest) => Promise<ModelReply>;

export const unavailableError = (message = 'The AI service is unavailable. Try again later.') =>
  new AppError(503, 'AI_SERVICE_UNAVAILABLE', message);

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

interface Options {
  apiKey: string;
  model: string;
  maxOutputTokens: number;
  attemptTimeoutMs: number;
  fetch?: typeof fetch;
  retryDelayMs?: number;
  /** Receives safe diagnostics only: never content or the key. */
  onError?: (details: { status?: number; attempt: number; type?: string; code?: string }) => void;
}

interface OutputItem {
  type: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: { type: string; text?: string; refusal?: string }[];
}

/** The OpenAI Responses API, stateless: nothing is stored on the provider's side. */
export function openAiProvider(options: Options): AiProvider {
  const send = options.fetch ?? fetch;
  const delay = options.retryDelayMs ?? 500;

  return async ({ instructions, input, tools, signal }) => {
    const body = JSON.stringify({
      model: options.model,
      instructions,
      input,
      tools: tools.map((tool) => ({ type: 'function', strict: false, ...tool })),
      max_output_tokens: options.maxOutputTokens,
      store: false,
    });

    for (let attempt = 1; attempt <= 3; attempt++) {
      let response: Response | undefined;
      try {
        response = await send('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            'Content-Type': 'application/json',
          },
          body,
          signal: AbortSignal.any([signal, AbortSignal.timeout(options.attemptTimeoutMs)]),
        });
        if (response.ok) return readReply(await response.json());
      } catch (error) {
        if (error instanceof AppError) throw error;
        response = undefined;
      }
      options.onError?.({
        ...(response && { status: response.status, ...(await errorKind(response)) }),
        attempt,
      });
      const retry = !response || response.ok || RETRYABLE.has(response.status);
      if (!retry || signal.aborted || attempt === 3) break;
      await new Promise((resolve) => setTimeout(resolve, delay * attempt));
    }
    throw unavailableError();
  };
}

/** OpenAI's error type and code. The message is left out: it can quote the request. */
async function errorKind(response: Response) {
  if (response.ok) return {};
  try {
    const { error } = (await response.json()) as { error?: { type?: string; code?: string } };
    return {
      ...(error?.type && { type: error.type }),
      ...(error?.code && { code: error.code }),
    };
  } catch {
    return {};
  }
}

function readReply(json: unknown): ModelReply {
  const reply = json as {
    status?: string;
    output?: OutputItem[];
    usage?: { total_tokens?: number };
  };
  if (!Array.isArray(reply.output) || reply.status === 'failed') throw unavailableError();
  const text = reply.output
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .map((part) => part.text ?? part.refusal ?? '')
    .join('');
  return {
    text,
    truncated: reply.status === 'incomplete',
    toolCalls: reply.output
      .filter((item) => item.type === 'function_call')
      .map((item) => ({
        callId: item.call_id ?? '',
        name: item.name ?? '',
        arguments: item.arguments ?? '{}',
      })),
    items: reply.output,
    tokens: reply.usage?.total_tokens ?? 0,
  };
}
