import type { ApiErrorResponse } from '@krikbuzz-pulse/shared';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryAfterSec: number | null;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterSec: number | null = null,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('content-type') && options.body) {
    headers.set('content-type', 'application/json');
  }
  if (options.token) {
    headers.set('authorization', `Bearer ${options.token}`);
  }

  const res = await fetch(`${API_BASE}/api${path}`, {
    ...options,
    headers,
  });

  const retryHeader = res.headers.get('retry-after');
  const retryAfterSec = retryHeader ? Number(retryHeader) : null;

  if (!res.ok) {
    let code = 'ERROR';
    let message = `Request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as Partial<ApiErrorResponse>;
      if (errBody.error) {
        code = errBody.error.code;
        message = errBody.error.message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new ApiClientError(res.status, code, message, retryAfterSec);
  }

  return (await res.json()) as T;
}

