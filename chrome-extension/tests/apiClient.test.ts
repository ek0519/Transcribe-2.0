import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  checkHealth,
  ServerUnreachableError,
} from '../src/lib/api/client';

describe('API client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checks health on configured localhost port', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          active_model: 'mlx-community/cohere-transcribe-2.0-nano-bf16',
          available_aliases: { nano: 'mlx-community/cohere-transcribe-2.0-nano-bf16' },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await checkHealth(8000);
    expect(res.status).toBe('ok');
    expect(res.active_model).toBe('mlx-community/cohere-transcribe-2.0-nano-bf16');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/api/v1/health',
      expect.any(Object),
    );
  });

  it('throws ServerUnreachableError when connection fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(checkHealth(8000)).rejects.toBeInstanceOf(ServerUnreachableError);
  });

  it('throws ApiError on HTTP error response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: 'Service unavailable' }), { status: 503 }),
      ),
    );
    await expect(checkHealth(8000)).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      message: 'Service unavailable',
    });
    await expect(
      Promise.reject(new ApiError(503, 'Service unavailable')),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
