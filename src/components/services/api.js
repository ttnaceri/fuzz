import { config } from '../config/config.js';
import { storage } from '../utils/storage.js';

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'API_ERROR', details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function buildUrl(path, params) {
  const base = config.apiBaseUrl ? config.apiBaseUrl.replace(/\/+$/, '') : '';
  const prefix = config.apiPrefix || '';
  let cleanPath = path.startsWith('/') ? path : `/${path}`;
  
  // Agar path allaqachon /api bilan boshlanmasa, qo'shamiz
  if (!cleanPath.startsWith('/api') && !cleanPath.startsWith(prefix)) {
    cleanPath = `/api${cleanPath}`;
  }
  
  let url = `${base}${cleanPath}`;
  
  if (!base) {
    throw new ApiError('Backend URL manzili sozlanmagan!', { code: 'NO_BACKEND' });
  }
  
  if (params && typeof params === 'object') {
    const usp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') usp.append(k, String(v));
    });
    const qs = usp.toString();
    if (qs) url += `?${qs}`;
  }
  return url;
}

function redactRequestBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  return Object.fromEntries(Object.entries(body).map(([key, value]) => (
    /password|code|token|secret/i.test(key) ? [key, '[REDACTED]'] : [key, value]
  )));
}

async function request(method, path, {
  params,
  body,
  rawBody,
  responseType = 'json',
  headers = {},
  retryOnNetworkError = false,
  keepalive = false,
} = {}) {
  const url = buildUrl(path, params);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.requestTimeout || 15000);

  const finalHeaders = { 'Accept': 'application/json', ...headers };
  const authToken = storage.getAuth()?.token || storage.getAuthSession()?.token;
  if (authToken && !finalHeaders.Authorization) finalHeaders.Authorization = `Bearer ${authToken}`;
  let finalBody;
  
  if (rawBody !== undefined) {
    finalBody = rawBody;
  } else if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    finalBody = JSON.stringify(body);
  }

  try {
    console.log(`[API] ${method} ${url.split('?')[0]}`, redactRequestBody(body));

    let res;
    for (let attempt = 0; ; attempt += 1) {
      try {
        res = await fetch(url, {
          method,
          headers: finalHeaders,
          body: finalBody,
          signal: controller.signal,
          keepalive,
          cache: 'no-store',
        });
        break;
      } catch (err) {
        if (
          !retryOnNetworkError ||
          attempt >= 1 ||
          err.name === 'AbortError' ||
          (typeof navigator !== 'undefined' && !navigator.onLine)
        ) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }

    clearTimeout(timeout);
    if (res.ok && responseType === 'blob') {
      return {
        blob: await res.blob(),
        fileName: decodeURIComponent(res.headers.get('X-File-Name') || ''),
      };
    }

    const text = await res.text();
    let data = null;

    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }

    if (!res.ok) {
      const errorMsg = data?.error || data?.message || `HTTP xato: ${res.status}`;
      throw new ApiError(errorMsg, { status: res.status, details: data });
    }

    return data;

  } catch (err) {
    clearTimeout(timeout);
    if (err.name === 'AbortError') {
      throw new ApiError('So\'rov vaqti tugadi (Timeout)', { code: 'TIMEOUT' });
    }
    if (err instanceof ApiError) throw err;
    
    console.error('[API Network Error]', err);
    throw new ApiError('Internet aloqasi yo\'q yoki server javob bermayapti', { code: 'NETWORK_ERROR', details: err.message });
  }
}

async function streamRequest(path, body, onChunk) {
  const url = buildUrl(path);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(config.requestTimeout || 15000, 60000));
  const headers = {
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
  };
  const authToken = storage.getAuth()?.token || storage.getAuthSession()?.token;
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!response.ok) {
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      throw new ApiError(data?.error || data?.message || `HTTP xato: ${response.status}`, {
        status: response.status,
        details: data,
      });
    }

    if (!response.body) {
      throw new ApiError('AI javobi oqimi mavjud emas.', { code: 'EMPTY_STREAM' });
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let receivedResponse = false;
    let streamFinished = false;

    const processLine = (line) => {
      if (!line.startsWith('data:')) return false;
      const data = line.slice(5).trim();
      if (!data) return false;
      if (data === '[DONE]') return true;

      let event;
      try {
        event = JSON.parse(data);
      } catch {
        throw new ApiError('AI javob oqimi noto‘g‘ri formatda.', { code: 'INVALID_STREAM' });
      }

      if (event.error) {
        throw new ApiError(event.error, { code: 'AI_STREAM_ERROR' });
      }
      if (typeof event.response !== 'string') {
        throw new ApiError('AI javob oqimida matn topilmadi.', { code: 'INVALID_STREAM' });
      }

      if (event.response) {
        receivedResponse = true;
        onChunk(event.response);
      }
      return false;
    };

    while (!streamFinished) {
      const { value, done } = await reader.read();
      if (done) break;

      pending += decoder.decode(value, { stream: true });
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      for (const line of lines) {
        if (processLine(line)) {
          streamFinished = true;
          break;
        }
      }
    }

    pending += decoder.decode();
    if (pending && processLine(pending)) streamFinished = true;
    if (!receivedResponse) {
      throw new ApiError('AI bo‘sh javob qaytardi.', { code: 'EMPTY_RESPONSE' });
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new ApiError('AI javobini kutish vaqti tugadi.', { code: 'TIMEOUT' });
    }
    if (error instanceof ApiError) throw error;

    console.error('[AI Stream Error]', error);
    throw new ApiError('AI serveriga ulanib bo‘lmadi.', {
      code: 'NETWORK_ERROR',
      details: error?.message,
    });
  } finally {
    clearTimeout(timeout);
  }
}

export const api = {
  get: (path, opts) => request('GET', path, opts),
  post: (path, body, opts) => request('POST', path, { ...opts, body }),
  postStream: (path, body, onChunk) => streamRequest(path, body, onChunk),
  postFile: (path, file, opts = {}) => request('POST', path, {
    ...opts,
    rawBody: file,
    params: { filename: file.name, ...opts.params },
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  }),
  patch: (path, body, opts) => request('PATCH', path, { ...opts, body }),
  put: (path, body, opts) => request('PUT', path, { ...opts, body }),
  delete: (path, opts) => request('DELETE', path, opts),
  download: (path, opts) => request('GET', path, { ...opts, responseType: 'blob' }),
  isConfigured: () => Boolean(config.apiBaseUrl),
};