import { DEFAULT_SERVER_PORT } from '../../types/protocol';

export interface HealthResponse {
  status: string;
  active_model: string | null;
  available_aliases: Record<string, string>;
}

export class ServerUnreachableError extends Error {
  readonly port: number;
  constructor(port: number, cause?: unknown) {
    super(
      `Transcribe 2.0 server is not reachable at http://127.0.0.1:${port}. Start FastAPI (uvicorn) and try again.`,
    );
    this.name = 'ServerUnreachableError';
    this.port = port;
    this.cause = cause;
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function buildHttpBaseUrl(port: number = DEFAULT_SERVER_PORT): string {
  return `http://127.0.0.1:${port}`;
}

export function buildWsTranscribeUrl(port: number = DEFAULT_SERVER_PORT): string {
  return `ws://127.0.0.1:${port}/api/v1/ws/transcribe`;
}

async function requestJson<T>(
  port: number,
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = init?.timeoutMs ?? 4000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${buildHttpBaseUrl(port)}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { detail?: string; message?: string };
        detail = body.detail ?? body.message ?? detail;
      } catch {
        // ignore non-JSON error body
      }
      throw new ApiError(response.status, detail);
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ServerUnreachableError(port, err);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkHealth(port: number): Promise<HealthResponse> {
  return requestJson<HealthResponse>(port, '/api/v1/health', { timeoutMs: 2500 });
}
