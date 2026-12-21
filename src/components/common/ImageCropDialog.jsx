import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';
import { getSquareCropRect } from '../utils/imageCrop.js';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function createSquareImage(file, image, cropRect) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Rasmni kesish muhiti ochilmadi.');

  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    cropRect.x,
    cropRect.y,
    cropRect.size,
    cropRect.size,
    0,
    0,
    canvas.width,
    canvas.height,
  );

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Kesilgan rasmni tayyorlab bo‘lmadi.'));
        return;
      }
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'profile-image';
      resolve(new File([blob], `${baseName}-square.jpg`, {
        type: 'image/jpeg',
        lastModified: Date.now(),
      }));
    }, 'image/jpeg', 0.9);
  });
}

export default function ImageCropDialog({ file, onCancel, onCrop }) {
  const { t } = useLanguage();
  const { error: toastError } = useToast();
  const imageRef = useRef(null);
  const frameSize = Math.min(320, Math.round((window.innerWidth || 400) * 0.8));
  const [imageSize, setImageSize] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [processing, setProcessing] = useState(false);
  const dragRef = useRef(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const scale = imageSize
    ? (frameSize / Math.min(imageSize.width, imageSize.height)) * zoom
    : 1;
  const imageWidth = imageSize ? imageSize.width * scale : 0;
  const imageHeight = imageSize ? imageSize.height * scale : 0;

  const handleImageLoad = (event) => {
    const image = event.currentTarget;
    const nextSize = { width: image.naturalWidth, height: image.naturalHeight };
    const nextScale = frameSize / Math.min(nextSize.width, nextSize.height);
    setImageSize(nextSize);
    setOffset({
      x: (frameSize - nextSize.width * nextScale) / 2,
      y: (frameSize - nextSize.height * nextScale) / 2,
    });
  };

  const handleZoomChange = (event) => {
    const nextZoom = Number(event.target.value);
    setZoom(nextZoom);
    if (!imageSize) return;
    const nextScale = (frameSize / Math.min(imageSize.width, imageSize.height)) * nextZoom;
    setOffset({
      x: clamp((frameSize - imageSize.width * nextScale) / 2, frameSize - imageSize.width * nextScale, 0),
      y: clamp((frameSize - imageSize.height * nextScale) / 2, frameSize - imageSize.height * nextScale, 0),
    });
  };

  const handlePointerDown = (event) => {
    if (!imageSize) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };

  const handlePointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.x;
    const deltaY = event.clientY - drag.y;
    dragRef.current = { ...drag, x: event.clientX, y: event.clientY };
    setOffset((current) => ({
      x: clamp(current.x + deltaX, frameSize - imageWidth, 0),
      y: clamp(current.y + deltaY, frameSize - imageHeight, 0),
    }));
  };

  const handleCrop = async () => {
    if (!imageRef.current || !imageSize || processing) return;
    setProcessing(true);
    try {
      const cropRect = getSquareCropRect({
        ...imageSize,
        frameSize,
        offsetX: offset.x,
        offsetY: offset.y,
        zoom,
      });
      await onCrop(await createSquareImage(file, imageRef.current, cropRect));
    } catch (cropError) {
      toastError(cropError.message || t('imageCrop.failed'));
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="image-crop-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !processing) onCancel();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100000,
        display: 'grid',
        placeItems: 'center',
        overflowY: 'auto',
        padding: '1rem',
        background: 'rgba(0, 0, 0, 0.82)',
      }}
    >
      <section style={{
        display: 'grid',
        justifyItems: 'center',
        gap: '1rem',
        width: 'min(100%, 440px)',
        padding: '1.25rem',
        border: '1px solid #48201a',
        borderRadius: '8px',
        background: '#100b0a',
        color: '#f5eeee',
      }}>
        <h2 id="image-crop-title" style={{ margin: 0, fontSize: '1.2rem' }}>{t('imageCrop.title')}</h2>
        <p style={{ margin: 0, color: '#b9a6a2', textAlign: 'center' }}>{t('imageCrop.instruction')}</p>
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => { dragRef.current = null; }}
          onPointerCancel={() => { dragRef.current = null; }}
          style={{
            position: 'relative',
            width: frameSize,
            height: frameSize,
            maxWidth: '80vw',
            maxHeight: '80vw',
            overflow: 'hidden',
            boxShadow: 'inset 0 0 0 2px #f0b44d',
            background: '#000',
            cursor: imageSize ? 'grab' : 'wait',
            touchAction: 'none',
          }}
        >
          <img
            ref={imageRef}
            src={previewUrl}
            alt={t('imageCrop.title')}
            draggable="false"
            onLoad={handleImageLoad}
            style={{
              position: 'absolute',
              left: offset.x,
              top: offset.y,
              width: imageWidth || '100%',
              height: imageHeight || '100%',
              maxWidth: 'none',
              userSelect: 'none',
              pointerEvents: 'none',
            }}
          />
        </div>
        <label style={{ display: 'grid', width: '100%', gap: '0.4rem', color: '#b9a6a2' }}>
          {t('imageCrop.zoom')}
          <input
            type="range"
            min="1"
            max="3"
            step="0.01"
            value={zoom}
            onChange={handleZoomChange}
            aria-label={t('imageCrop.zoom')}
          />
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', width: '100%' }}>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={processing}>
            {t('imageCrop.cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleCrop} disabled={!imageSize || processing}>
            {processing ? t('imageUpload.uploading') : t('imageCrop.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
