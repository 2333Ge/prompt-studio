import { isModelDisabledError } from "@/lib/siliconflow/models";

export const SILICONFLOW_BASE_URL = "https://api.siliconflow.cn/v1";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamDelta {
  reasoning: string;
  content: string;
}

export function formatSiliconflowError(
  status: number,
  message: string,
  model: string,
  label = "模型",
): Error {
  if (isModelDisabledError(message)) {
    return new Error(`模型「${model}」已下线或未开通。请在设置页更换${label}。`);
  }
  return new Error(message || `API 错误 (${status})`);
}

export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onDelta?: (update: StreamDelta) => void,
): Promise<StreamDelta> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let reasoning = "";
  let content = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;

      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;

      try {
        const chunk = JSON.parse(payload) as {
          choices?: {
            delta?: {
              content?: string | null;
              reasoning_content?: string | null;
            };
          }[];
        };
        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;

        let changed = false;
        if (delta.reasoning_content) {
          reasoning += delta.reasoning_content;
          changed = true;
        }
        if (delta.content) {
          content += delta.content;
          changed = true;
        }
        if (changed) {
          onDelta?.({ reasoning, content });
        }
      } catch {
        // skip malformed SSE chunks
      }
    }
  }

  return { reasoning, content };
}

export async function streamChatCompletion(options: {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  enableThinking?: boolean;
  thinkingBudget?: number;
  emptyBodyError: string;
  modelLabel?: string;
  onDelta?: (update: StreamDelta) => void;
}): Promise<StreamDelta> {
  const body: Record<string, unknown> = {
    model: options.model,
    messages: options.messages,
    temperature: options.temperature ?? 0.3,
    stream: true,
    enable_thinking: options.enableThinking ?? false,
  };
  if (options.enableThinking && options.thinkingBudget != null) {
    body.thinking_budget = options.thinkingBudget;
  }

  const response = await fetch(`${SILICONFLOW_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    let message = "";
    try {
      const payload = (await response.json()) as { message?: string; error?: { message?: string } };
      message = payload.message ?? payload.error?.message ?? "";
    } catch {
      // ignore parse error
    }
    throw formatSiliconflowError(response.status, message, options.model, options.modelLabel);
  }

  if (!response.body) {
    throw new Error(options.emptyBodyError);
  }

  return readChatStream(response.body, options.onDelta);
}
