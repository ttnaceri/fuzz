export class ApiError extends Error {
  constructor(message, { status = 0, code = 'API_ERROR', details = null } = {}) {
    super(status ? `${message} (HTTP ${status})` : message);
    this.name = 'ApiError';
    this.status = status;
    this.backendMessage = message;
    this.code = code;
    this.details = details;
  }
}

export function getApiErrorMessage(data, status) {
  if (typeof data === 'string' && data.trim()) return data.trim();

  if (data && typeof data === 'object') {
    const message = data.error || data.message;
    if (typeof message === 'string' && message.trim()) return message;
  }

  return `HTTP xato: ${status}`;
}
