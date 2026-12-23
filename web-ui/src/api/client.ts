import { API_BASE_PATH, TIMEOUT_MS } from '@/shared/constants/defaults';
import { getValidStepupToken, requestMfaStepup } from '@/shared/stores/stepup.store';

export const AUTH_TOKEN_STORAGE_KEY = 'hopfort_access_token';

/** 后端标准服务端分页响应结构 */
export interface PageResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

/** 构造 URL 查询串（自动跳过空值/空字符串） */
export function buildQueryString(
  params: Record<string, string | number | boolean | null | undefined>,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const str = String(v).trim();
    if (!str) continue;
    sp.set(k, str);
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function parseErrorResponse(response: Response, path: string): Promise<ApiError> {
  let code = 'REQUEST_FAILED';
  let message = `HTTP ${response.status}`;
  try {
    const body = (await response.json()) as { code?: string; message?: string };
    if (body.code) code = body.code;
    if (body.message) message = body.message;
  } catch {
    // Fallback to HTTP status message.
  }
  if (
    response.status === 401 &&
    path !== '/auth/login' &&
    path !== '/auth/mfa/stepup' &&
    path !== '/auth/totp/confirm' &&
    path !== '/auth/totp/disable' &&
    path !== '/auth/totp/recovery-codes/regenerate'
  ) {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  }
  return new ApiError(response.status, code, message);
}

export interface ApiRequestInit extends RequestInit {
  timeoutMs?: number;
}

export async function apiRequest<T>(
  path: string,
  init: ApiRequestInit = {},
  retryAfterStepup = true,
): Promise<T> {
  const { timeoutMs, ...fetchInit } = init;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs ?? TIMEOUT_MS.API_REQUEST);
  const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  const stepupToken = getValidStepupToken();

  try {
    const response = await fetch(`${API_BASE_PATH}${path}`, {
      ...fetchInit,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(stepupToken ? { 'X-Mfa-Stepup-Token': stepupToken } : {}),
        ...fetchInit.headers,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      const apiErr = await parseErrorResponse(response, path);
      if (retryAfterStepup && apiErr.code === 'MFA_STEPUP_REQUIRED') {
        const freshToken = await requestMfaStepup();
        return apiRequest<T>(
          path,
          {
            ...init,
            headers: {
              ...init.headers,
              'X-Mfa-Stepup-Token': freshToken,
            },
          },
          false,
        );
      }
      throw apiErr;
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      return (await response.json()) as T;
    }
    return (await response.text()) as unknown as T;
  } finally {
    window.clearTimeout(timer);
  }
}

/** 统一 multipart 文件上传（自动附加鉴权头、支持 Step-Up OTP 自动续作与 JSON 响应解析）。 */
export async function apiUpload<T = void>(
  path: string,
  formData: FormData,
  retryAfterStepup = true,
): Promise<T> {
  const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  const stepupToken = getValidStepupToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (stepupToken) headers['X-Mfa-Stepup-Token'] = stepupToken;

  const response = await fetch(`${API_BASE_PATH}${path}`, {
    method: 'POST',
    headers,
    body: formData,
  });
  if (!response.ok) {
    const apiErr = await parseErrorResponse(response, path);
    if (retryAfterStepup && apiErr.code === 'MFA_STEPUP_REQUIRED') {
      await requestMfaStepup();
      return apiUpload<T>(path, formData, false);
    }
    throw apiErr;
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return undefined as T;
}

/** 统一二进制文件下载（自动附加鉴权头、支持 Step-Up OTP 自动续作与 401/错误体处理）。 */
export async function apiDownloadBlob(path: string, retryAfterStepup = true): Promise<Blob> {
  const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  const stepupToken = getValidStepupToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (stepupToken) headers['X-Mfa-Stepup-Token'] = stepupToken;

  const response = await fetch(`${API_BASE_PATH}${path}`, { headers });
  if (!response.ok) {
    const apiErr = await parseErrorResponse(response, path);
    if (retryAfterStepup && apiErr.code === 'MFA_STEPUP_REQUIRED') {
      await requestMfaStepup();
      return apiDownloadBlob(path, false);
    }
    throw apiErr;
  }
  return response.blob();
}

export interface ApiStreamTextOptions {
  signal?: AbortSignal;
  onChunk: (chunk: string) => void;
}

/** 统一流式文本读取（边下载边通过回调产出 UTF-8 文本分片，支持 AbortSignal 与 Step-Up 续作）。 */
export async function apiStreamText(
  path: string,
  options: ApiStreamTextOptions,
  retryAfterStepup = true,
): Promise<void> {
  const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  const stepupToken = getValidStepupToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (stepupToken) headers['X-Mfa-Stepup-Token'] = stepupToken;

  const response = await fetch(`${API_BASE_PATH}${path}`, {
    headers,
    signal: options.signal,
  });
  if (!response.ok) {
    const apiErr = await parseErrorResponse(response, path);
    if (retryAfterStepup && apiErr.code === 'MFA_STEPUP_REQUIRED') {
      await requestMfaStepup();
      return apiStreamText(path, options, false);
    }
    throw apiErr;
  }

  if (!response.body) {
    const text = await response.text();
    if (text) options.onChunk(text);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const YIELD_BUDGET_MS = 12;
  let sliceStart = performance.now();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const chunk = decoder.decode(value, { stream: true });
        if (chunk) options.onChunk(chunk);
      }
      // 局域网高速流式传输时定期让出主线程，避免同步解析阻塞首帧渲染与交互响应
      if (performance.now() - sliceStart >= YIELD_BUDGET_MS) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        if (options.signal?.aborted) break;
        sliceStart = performance.now();
      }
    }
    if (!options.signal?.aborted) {
      const tail = decoder.decode();
      if (tail) options.onChunk(tail);
    }
  } finally {
    reader.releaseLock();
  }
}
