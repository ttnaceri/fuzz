const MAX_DURATION_SECONDS = 100 * 365 * 24 * 60 * 60;
const MIN_SPEED_BYTES_PER_SECOND = 1024;
const MAX_TIMEOUT_MS = 2_147_483_647;

function parsePeriodSeconds(value) {
  const match = String(value || '').trim().match(/^(\d+(?:\.\d+)?)\s*(sn|s|m|h|d|w|y|c)$/i);
  if (!match) {
    throw new Error('Vaqt formati noto‘g‘ri. s, m, h, d, w, sn, y yoki c dan foydalaning.');
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const secondsPerUnit = {
    s: 1,
    m: 60,
    h: 60 * 60,
    d: 24 * 60 * 60,
    w: 7 * 24 * 60 * 60,
    sn: 90 * 24 * 60 * 60,
    y: 365 * 24 * 60 * 60,
    c: 100 * 365 * 24 * 60 * 60,
  }[unit];
  const seconds = amount * secondsPerUnit;
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_DURATION_SECONDS) {
    throw new Error('Vaqt 100 yildan oshmasligi va noldan katta bo‘lishi kerak.');
  }
  return seconds;
}

function parseLocalDateTime(value, now = Date.now()) {
  const match = String(value || '').trim().match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (!match) {
    throw new Error('Vaqt YYYY-MM-DD HH:mm ko‘rinishida bo‘lsin (kompyuterning mahalliy vaqti).');
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0'] = match;
  const parts = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const [year, month, day, hour, minute, second] = parts;
  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    year < 1970
    || date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
    || date.getHours() !== hour
    || date.getMinutes() !== minute
    || date.getSeconds() !== second
  ) {
    throw new Error('Sana yoki soat noto‘g‘ri.');
  }

  const deadlineAt = date.getTime();
  if (deadlineAt <= now) throw new Error('Belgilangan vaqt kelajakda bo‘lishi kerak.');
  if (deadlineAt - now > MAX_DURATION_SECONDS * 1000) {
    throw new Error('Deadline 100 yildan uzoq bo‘lishi mumkin emas.');
  }
  return deadlineAt;
}

function parseInstallCommand(command, now = Date.now()) {
  const normalized = String(command || '').trim().replace(/^\/+/, '');
  const match = normalized.match(/^set(?:\s+(.*))?$/i);
  if (!match) {
    throw new Error('Foydalanish: /set download end until <YYYY-MM-DD HH:mm>, /set <KB|MB> per <vaqt> yoki /set speed <max|min> <true|false>.');
  }

  const argument = (match[1] || '').trim();
  const deadlineMatch = argument.match(/^download\s+end\s+until\s+(.+)$/i);
  if (deadlineMatch) {
    return {
      type: 'deadline',
      deadlineAt: parseLocalDateTime(deadlineMatch[1], now),
    };
  }

  const speedMatch = argument.match(/^speed\s+(max|min)\s+(true|false)$/i);
  if (speedMatch) {
    return {
      type: 'speed',
      mode: speedMatch[1].toLowerCase(),
      enabled: speedMatch[2].toLowerCase() === 'true',
    };
  }

  if (/^speed(?:\s|$)/i.test(argument)) {
    throw new Error('Foydalanish: /set speed <max|min> <true|false>.');
  }

  const sizeMatch = argument.match(/^(\d+(?:\.\d+)?)\s*(KB|MB)\s+per\s+(.+)$/i);
  if (sizeMatch) {
    const size = Number(sizeMatch[1]);
    const unit = sizeMatch[2].toUpperCase();
    const periodSeconds = parsePeriodSeconds(sizeMatch[3]);
    const sizeBytes = size * (unit === 'MB' ? 1024 * 1024 : 1024);
    if (
      !Number.isFinite(size)
      || size <= 0
      || sizeBytes < 1
      || !Number.isSafeInteger(Math.round(sizeBytes))
    ) {
      throw new Error('Hajm musbat va hisoblash uchun yaroqli bo‘lishi kerak.');
    }
    return {
      type: 'rate',
      bytesPerSecond: sizeBytes / periodSeconds,
      size,
      unit,
      periodSeconds,
      period: sizeMatch[3].trim(),
    };
  }

  throw new Error('Foydalanish: /set download end until <YYYY-MM-DD HH:mm>, /set <KB|MB> per <vaqt> yoki /set speed <max|min> <true|false>.');
}

function formatDuration(seconds) {
  const totalSeconds = Math.ceil(seconds);
  const years = Math.floor(totalSeconds / (365 * 24 * 60 * 60));
  const days = Math.floor((totalSeconds % (365 * 24 * 60 * 60)) / (24 * 60 * 60));
  const hours = Math.floor((totalSeconds % (24 * 60 * 60)) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;
  const parts = [];
  if (years) parts.push(`${years} yil`);
  if (days) parts.push(`${days} kun`);
  if (hours) parts.push(`${hours} soat`);
  if (minutes) parts.push(`${minutes} daqiqa`);
  if (remainingSeconds || parts.length === 0) parts.push(`${remainingSeconds} soniya`);
  return parts.join(' ');
}

function formatLocalDateTime(timestamp) {
  const date = new Date(timestamp);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

class LocalInstallScheduler {
  constructor(startedAt = Date.now()) {
    this.maxModeStartedAt = startedAt;
    this.maxModeStartBytes = 0;
    this.totalBytes = null;
    this.downloadedBytes = 0;
    this.phase = 'connecting';
    this.mode = 'max';
    this.fixedBytesPerSecond = null;
    this.deadlineAt = null;
    this.changeWaiters = new Set();
  }

  setTotalBytes(totalBytes) {
    this.totalBytes = Number.isSafeInteger(totalBytes) && totalBytes > 0 ? totalBytes : null;
  }

  setPhase(phase, now = Date.now()) {
    this.phase = phase;
    if (phase === 'downloading') {
      this.maxModeStartedAt = now;
      this.maxModeStartBytes = this.downloadedBytes;
    }
  }

  recordBytes(byteCount) {
    this.downloadedBytes = Math.min(
      this.totalBytes || Number.MAX_SAFE_INTEGER,
      this.downloadedBytes + byteCount,
    );
  }

  setSpeed(mode, now = Date.now()) {
    if (mode === 'max') {
      this.mode = 'max';
      this.fixedBytesPerSecond = null;
      this.maxModeStartedAt = now;
      this.maxModeStartBytes = this.downloadedBytes;
    } else if (mode === 'min') {
      this.mode = 'min';
      this.fixedBytesPerSecond = MIN_SPEED_BYTES_PER_SECOND;
    } else {
      throw new Error('Noma’lum tezlik sozlamasi.');
    }
    this.deadlineAt = null;
    this.notifyChange();
    return this.getBytesPerSecond(now);
  }

  setRate(bytesPerSecond) {
    if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
      throw new Error('Yuklab olish tezligi musbat bo‘lishi kerak.');
    }
    this.mode = 'rate';
    this.fixedBytesPerSecond = bytesPerSecond;
    this.deadlineAt = null;
    this.notifyChange();
  }

  getBytesPerSecond(now = Date.now()) {
    if (this.mode === 'max') return null;
    if (this.mode === 'min' || this.mode === 'rate') return this.fixedBytesPerSecond;
    if (this.mode === 'deadline') {
      const remainingBytes = Math.max(0, this.totalBytes - this.downloadedBytes);
      if (remainingBytes === 0) return null;
      const remainingSeconds = Math.max(0.001, (this.deadlineAt - now) / 1000);
      return remainingBytes / remainingSeconds;
    }
    return null;
  }

  getMinimumSeconds(now = Date.now()) {
    if (!this.totalBytes) return null;
    const remainingBytes = Math.max(0, this.totalBytes - this.downloadedBytes);
    if (remainingBytes === 0) return 0;

    let bytesPerSecond = this.mode === 'deadline' && this.deadlineAt <= now
      ? null
      : this.getBytesPerSecond(now);
    if (bytesPerSecond === null) {
      const elapsedSeconds = (now - this.maxModeStartedAt) / 1000;
      const maximumSpeedBytes = this.downloadedBytes - this.maxModeStartBytes;
      if (elapsedSeconds < 1 || maximumSpeedBytes < 1) return null;
      bytesPerSecond = maximumSpeedBytes / elapsedSeconds;
    }
    if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return null;
    return remainingBytes / bytesPerSecond;
  }

  setDeadlineAt(deadlineAt, now = Date.now()) {
    if (this.phase !== 'downloading') {
      return { ok: false, error: 'Deadline faqat faol arxiv yuklab olinayotganda belgilanadi.' };
    }
    if (!this.totalBytes) {
      return { ok: false, error: 'Arxiv hajmini aniqlab bo‘lmadi; deadline hisoblanmaydi.' };
    }
    const seconds = (deadlineAt - now) / 1000;
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return { ok: false, error: 'Belgilangan vaqt kelajakda bo‘lishi kerak.' };
    }

    const minimumSeconds = this.getMinimumSeconds(now);
    if (minimumSeconds === null) {
      return { ok: false, error: 'Tezlikni hisoblash uchun kamida 1 soniya yuklanishini kutib, qayta urinib ko‘ring.' };
    }
    if (seconds < minimumSeconds) {
      return {
        ok: false,
        error: `Belgilangan vaqt juda qisqa. Minimal vaqt: ${formatDuration(minimumSeconds)}.`,
        minimumSeconds,
      };
    }

    this.mode = 'deadline';
    this.fixedBytesPerSecond = null;
    this.deadlineAt = deadlineAt;
    this.notifyChange();
    return { ok: true, minimumSeconds };
  }

  notifyChange() {
    for (const wake of this.changeWaiters) wake();
  }

  waitForChange(timeoutMs) {
    return new Promise((resolve) => {
      let timer;
      const finish = () => {
        clearTimeout(timer);
        this.changeWaiters.delete(finish);
        resolve();
      };
      this.changeWaiters.add(finish);
      timer = setTimeout(finish, Math.min(MAX_TIMEOUT_MS, Math.max(1, timeoutMs)));
    });
  }

  async waitForRate(byteCount) {
    const waitStartedAt = Date.now();
    while (true) {
      const bytesPerSecond = this.getBytesPerSecond();
      if (bytesPerSecond === null) return;
      const requiredMs = (byteCount / bytesPerSecond) * 1000;
      const elapsedMs = Date.now() - waitStartedAt;
      if (elapsedMs >= requiredMs) return;
      await this.waitForChange(requiredMs - elapsedMs);
    }
  }
}

async function* throttleInstallChunks(source, scheduler) {
  for await (const chunk of source) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let offset = 0;
    while (offset < buffer.length) {
      const bytesPerSecond = scheduler.getBytesPerSecond();
      const pieceSize = bytesPerSecond === null
        ? buffer.length - offset
        : Math.max(1, Math.min(buffer.length - offset, Math.floor(bytesPerSecond * 0.25)));
      const piece = buffer.subarray(offset, offset + pieceSize);
      await scheduler.waitForRate(piece.length);
      scheduler.recordBytes(piece.length);
      offset += piece.length;
      yield piece;
    }
  }
}

module.exports = {
  LocalInstallScheduler,
  MIN_SPEED_BYTES_PER_SECOND,
  formatDuration,
  formatLocalDateTime,
  parseInstallCommand,
  parsePeriodSeconds,
  throttleInstallChunks,
};
