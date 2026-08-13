export type JsonPayload = Record<string, unknown> | null;

export async function parseJsonPayload(response: Response): Promise<JsonPayload> {
  return (await response.json().catch(() => null)) as JsonPayload;
}

export async function requestSameOrigin(
  input: string,
  init?: RequestInit,
): Promise<{ response: Response; payload: JsonPayload }> {
  const response = await fetch(input, {
    ...init,
    credentials: "same-origin",
  });
  const payload = await parseJsonPayload(response);
  return { response, payload };
}

export function assertResponseOk(
  response: Response,
  payload: JsonPayload,
  fallback: string,
): void {
  if (!response.ok) {
    throw new Error((payload?.error as string) || `${fallback} (${response.status})`);
  }
}
