import assert from 'node:assert/strict';
import test from 'node:test';
import { getSquareCropRect } from './imageCrop.js';

test('calculates a centered square crop for a 16:9 image', () => {
  const imageWidth = 1600;
  const imageHeight = 900;
  const frameSize = 320;
  const scale = frameSize / imageHeight;
  const rect = getSquareCropRect({
    imageWidth,
    imageHeight,
    frameSize,
    offsetX: (frameSize - imageWidth * scale) / 2,
    offsetY: 0,
  });

  assert.deepEqual(rect, { x: 350, y: 0, size: 900 });
});

test('keeps dragged and zoomed square crop inside source image bounds', () => {
  const rect = getSquareCropRect({
    imageWidth: 1600,
    imageHeight: 900,
    frameSize: 320,
    offsetX: -500,
    offsetY: -120,
    zoom: 2,
  });

  assert.deepEqual(rect, { x: 703.125, y: 168.75, size: 450 });
});

test('rejects invalid crop dimensions', () => {
  assert.throws(() => getSquareCropRect({
    imageWidth: 0,
    imageHeight: 900,
    frameSize: 320,
    offsetX: 0,
    offsetY: 0,
  }), /o‘lchamlar noto‘g‘ri/);
});
