const assert = require('node:assert/strict');
const test = require('node:test');
const {
  LocalInstallScheduler,
  MIN_SPEED_BYTES_PER_SECOND,
  parseInstallCommand,
  parsePeriodSeconds,
  throttleInstallChunks,
} = require('./install-scheduler.cjs');

test('parses local clock deadlines', () => {
  const now = new Date(2029, 0, 1, 0, 0).getTime();
  const deadlineAt = new Date(2030, 0, 2, 3, 4).getTime();
  assert.deepEqual(
    parseInstallCommand('/set download end until 2030-01-02 03:04', now),
    { type: 'deadline', deadlineAt },
  );
});

test('parses KB and MB targets for each supported duration unit', () => {
  assert.deepEqual(parseInstallCommand('/set 1Kb per 1s'), {
    type: 'rate',
    bytesPerSecond: 1024,
    size: 1,
    unit: 'KB',
    periodSeconds: 1,
    period: '1s',
  });
  assert.equal(parseInstallCommand('/set 10 MB per 1h').bytesPerSecond, (10 * 1024 * 1024) / 3600);
  assert.equal(parseInstallCommand('/set 1 MB per 1sn').periodSeconds, 90 * 24 * 60 * 60);
  assert.deepEqual(
    ['1s', '1m', '1h', '1d', '1w', '1sn', '1y', '1c'].map(parsePeriodSeconds),
    [1, 60, 3600, 86400, 604800, 7776000, 31536000, 3153600000],
  );
});

test('parses speed mode toggles and resets false to default max', () => {
  assert.deepEqual(parseInstallCommand('/set speed max true'), {
    type: 'speed',
    mode: 'max',
    enabled: true,
  });
  assert.deepEqual(parseInstallCommand('/set speed min true'), {
    type: 'speed',
    mode: 'min',
    enabled: true,
  });
  assert.deepEqual(parseInstallCommand('/set speed min false'), {
    type: 'speed',
    mode: 'min',
    enabled: false,
  });
});

test('rejects invalid and out-of-range settings', () => {
  assert.throws(() => parseInstallCommand('/set download end until 2030-02-31 12:00'), /noto‘g‘ri/);
  assert.throws(() => parseInstallCommand('/set 0 KB per 1s'), /musbat/);
  assert.throws(() => parseInstallCommand('/set 1 KB per 1mo'), /Vaqt formati/);
  assert.throws(() => parseInstallCommand('/set speed max'), /max|min/);
});

test('reports minimum remaining time and does not accept an impossible deadline', () => {
  const scheduler = new LocalInstallScheduler(0);
  scheduler.setTotalBytes(10_000);
  scheduler.setPhase('downloading', 0);
  scheduler.recordBytes(2_000);

  const rejected = scheduler.setDeadlineAt(4_000, 1_000);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.minimumSeconds, 4);
  assert.equal(scheduler.mode, 'max');

  const accepted = scheduler.setDeadlineAt(9_000, 1_000);
  assert.equal(accepted.ok, true);
  assert.equal(scheduler.mode, 'deadline');
  assert.equal(scheduler.getBytesPerSecond(1_000), 1_000);
});

test('measures maximum speed only from unthrottled transfer periods', () => {
  const scheduler = new LocalInstallScheduler(0);
  scheduler.setTotalBytes(10_000);
  scheduler.setPhase('downloading', 0);
  scheduler.recordBytes(2_000);
  scheduler.setSpeed('min', 1_000);
  scheduler.setSpeed('max', 1_000);
  scheduler.recordBytes(3_000);

  assert.equal(scheduler.getMinimumSeconds(2_000), 5 / 3);
});

test('supports explicit speed caps and the minimum 1 KB/s preset', () => {
  const scheduler = new LocalInstallScheduler();
  scheduler.setSpeed('min');
  assert.equal(scheduler.getBytesPerSecond(), MIN_SPEED_BYTES_PER_SECOND);

  scheduler.setRate(512);
  assert.equal(scheduler.getBytesPerSecond(), 512);

  scheduler.setSpeed('max');
  assert.equal(scheduler.getBytesPerSecond(), null);
});

test('throttles streamed archive bytes at the configured rate', async () => {
  const scheduler = new LocalInstallScheduler();
  scheduler.setRate(2 * 1024);
  const startedAt = Date.now();
  let downloadedBytes = 0;
  for await (const chunk of throttleInstallChunks([Buffer.alloc(1024)], scheduler)) {
    downloadedBytes += chunk.length;
  }

  const elapsedMs = Date.now() - startedAt;
  assert.equal(downloadedBytes, 1024);
  assert.ok(elapsedMs >= 350, `Expected throttling to take at least 350ms; took ${elapsedMs}ms.`);
  assert.ok(elapsedMs < 2_000, `Expected throttling to complete under 2s; took ${elapsedMs}ms.`);
});

test('a speed change wakes a throttled stream without waiting for the old rate', async () => {
  const scheduler = new LocalInstallScheduler();
  scheduler.setRate(1);
  const startedAt = Date.now();
  const changeTimer = setTimeout(() => scheduler.setSpeed('max'), 30);
  const chunkSizes = [];
  try {
    for await (const chunk of throttleInstallChunks([Buffer.alloc(1)], scheduler)) {
      chunkSizes.push(chunk.length);
    }
  } finally {
    clearTimeout(changeTimer);
  }

  assert.deepEqual(chunkSizes, [1]);
  assert.ok(Date.now() - startedAt < 500);
});

test('requires a known archive size and measured speed for a deadline', () => {
  const scheduler = new LocalInstallScheduler(0);
  scheduler.setPhase('downloading', 0);
  assert.match(scheduler.setDeadlineAt(60_000, 0).error, /hajmini/);

  scheduler.setTotalBytes(5_000);
  assert.match(scheduler.setDeadlineAt(60_000, 500).error, /1 soniya/);
});
