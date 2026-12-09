const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { Readable } = require('node:stream');

function resolveByteRange(rangeHeader, size) {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match || size === 0 || (!match[1] && !match[2])) return false;

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return false;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) {
      return false;
    }
    end = Math.min(end, size - 1);
  }

  return { start, end };
}

async function createMp4Response(request, filePath) {
  const { size } = await fs.stat(filePath);
  const range = resolveByteRange(request.headers.get('range'), size);
  const headers = {
    'Accept-Ranges': 'bytes',
    'Content-Type': 'video/mp4',
  };

  if (range === false) {
    headers['Content-Range'] = `bytes */${size}`;
    return new Response(null, { status: 416, headers });
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  headers['Content-Length'] = String(Math.max(0, end - start + 1));
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;

  const body = request.method === 'HEAD' || size === 0
    ? null
    : Readable.toWeb(createReadStream(filePath, { start, end }));
  return new Response(body, {
    status: range ? 206 : 200,
    headers,
  });
}

module.exports = { createMp4Response, resolveByteRange };
