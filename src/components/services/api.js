import { config } from '../config/config.js';
import { storage } from '../utils/storage.js';
import { ApiError, getApiErrorMessage } from '../utils/apiError.js';
import { normalizeApiPath } from '../utils/apiPath.js';

export { ApiError };

function buildUrl(path, params) {
  const base = config.apiBaseUrl ? config.apiBaseUrl.replace(/\/+$/, '') : '';
  const cleanPath = normalizeApiPath(path, config.apiPrefix || '');
  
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
    /password|code|token|secret|messages/i.test(key) ? [key, '[REDACTED]'] : [key, value]
  )));
}

async function request(method, path, {
  params,
  body,
  rawBody,
  responseType = 'json',
  headers = {},
  signal: externalSignal,
  retryOnNetworkError = false,
  keepalive = false,
  timeoutMs = config.requestTimeout || 15000,
} = {}) {
  const url = buildUrl(path, params);
  const controller = new AbortController();
  let timedOut = false;
  const abortFromExternalSignal = () => controller.abort();
  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener('abort', abortFromExternalSignal, { once: true });
  }
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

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
    externalSignal?.removeEventListener('abort', abortFromExternalSignal);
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
      const errorMsg = getApiErrorMessage(data, res.status);
      throw new ApiError(errorMsg, { status: res.status, details: data });
    }

    return data;

  } catch (err) {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', abortFromExternalSignal);
    if (err.name === 'AbortError') {
      if (externalSignal?.aborted && !timedOut) throw err;
      throw new ApiError('So\'rov vaqti tugadi (Timeout)', { code: 'TIMEOUT' });
    }
    if (err instanceof ApiError) throw err;
    
    console.error('[API Network Error]', err);
    throw new ApiError('Internet aloqasi yo\'q yoki server javob bermayapti', { code: 'NETWORK_ERROR', details: err.message });
  }
}

export const api = {
  get: (path, opts) => request('GET', path, opts),
  post: (path, body, opts) => request('POST', path, { ...opts, body }),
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