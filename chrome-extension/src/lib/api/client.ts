import { DEFAULT_SERVER_HOST, DEFAULT_SERVER_PORT } from '../../types/protocol';

export interface HealthResponse {
  status: string;
  active_model: string | null;
  available_aliases: Record<string, string>;
}

export class ServerUnreachableError extends Error {
  readonly host: string;
  readonly port: number;
  constructor(port: number, host: string = DEFAULT_SERVER_HOST, cause?: unknown) {
    super(
      `Transcribe 2.0 server is not reachable at http://${host}:${port}. Start FastAPI (uvicorn) and try again.`,
    );
    this.name = 'ServerUnreachableError';
    this.host = host;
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

export function buildHttpBaseUrl(
  port: number = DEFAULT_SERVER_PORT,
  host: string = DEFAULT_SERVER_HOST,
): string {
  return `http://${host}:${port}`;
}

export function buildWsTranscribeUrl(
  port: number = DEFAULT_SERVER_PORT,
  host: string = DEFAULT_SERVER_HOST,
): string {
  return `ws://${host}:${port}/api/v1/ws/transcribe`;
}

async function requestJson<T>(
  port: number,
  host: string,
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = init?.timeoutMs ?? 4000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${buildHttpBaseUrl(port, host)}${path}`, {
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
    throw new ServerUnreachableError(port, host, err);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkHealth(
  port: number,
  host: string = DEFAULT_SERVER_HOST,
): Promise<HealthResponse> {
  return requestJson<HealthResponse>(port, host, '/api/v1/health', { timeoutMs: 2500 });
}
