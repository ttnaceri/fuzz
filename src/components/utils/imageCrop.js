export function getSquareCropRect({
  imageWidth,
  imageHeight,
  frameSize,
  offsetX,
  offsetY,
  zoom = 1,
}) {
  if (
    !Number.isFinite(imageWidth) || imageWidth <= 0
    || !Number.isFinite(imageHeight) || imageHeight <= 0
    || !Number.isFinite(frameSize) || frameSize <= 0
    || !Number.isFinite(zoom) || zoom < 1
  ) {
    throw new Error('Rasmni kvadrat qilib kesish uchun o‘lchamlar noto‘g‘ri.');
  }

  const scale = (frameSize / Math.min(imageWidth, imageHeight)) * zoom;
  const cropSize = frameSize / scale;
  const x = Math.max(0, Math.min(imageWidth - cropSize, -offsetX / scale));
  const y = Math.max(0, Math.min(imageHeight - cropSize, -offsetY / scale));

  return { x, y, size: cropSize };
}
