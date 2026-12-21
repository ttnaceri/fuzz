import { useRef, useState } from 'react';
import { api } from '../services/api.js';
import { config } from '../config/config.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import ImageCropDialog from './ImageCropDialog.jsx';

export default function ImageUploader({ value, onChange, label = "Rasm yuklash", cropSquare = false }) {
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileToCrop, setFileToCrop] = useState(null);
  const fileInputRef = useRef(null);
  const { error: toastError, success } = useToast();
  const { t } = useLanguage();

  const uploadImage = async (file) => {
    setUploading(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error(t('imageUpload.uploadFailed')));
        };
        reader.onerror = () => reject(reader.error || new Error(t('imageUpload.uploadFailed')));
        reader.readAsDataURL(file);
      });
      const res = await api.post('/api/upload', {
        base64: dataUrl.split(',')[1],
        mimeType: file.type,
      });
      if (typeof res?.url !== 'string' || !res.url) throw new Error(t('imageUpload.uploadFailed'));
      const fullUrl = `${config.apiBaseUrl.replace(/\/+$/, '')}${res.url}`;
      await onChange(fullUrl);
      success(t('imageUpload.success'));
    } catch (err) {
      toastError(err.message || t('imageUpload.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const handleImageUpload = (file) => {
    if (!file || uploading || fileToCrop) return;
    if (!file.type.startsWith('image/')) {
      toastError(t('imageUpload.invalidType'));
      return;
    }
    if (file.size > 1024 * 1024) {
      toastError(t('imageUpload.tooLarge'));
      return;
    }
    if (cropSquare) {
      setFileToCrop(file);
      return;
    }
    uploadImage(file);
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    handleImageUpload(file);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    handleImageUpload(event.dataTransfer.files?.[0]);
  };

  const handlePaste = (event) => {
    const imageItem = Array.from(event.clipboardData?.items || [])
      .find((item) => item.type.startsWith('image/'));
    const file = imageItem?.getAsFile();
    if (!file) return;
    event.preventDefault();
    handleImageUpload(file);
  };

  const handleClear = async (event) => {
    event.stopPropagation();
    try {
      await onChange('');
    } catch (err) {
      toastError(err.message || t('imageUpload.uploadFailed'));
    }
  };

  return (
    <div>
      {fileToCrop && cropSquare && (
        <ImageCropDialog
          file={fileToCrop}
          onCancel={() => setFileToCrop(null)}
          onCrop={(croppedFile) => {
            setFileToCrop(null);
            return uploadImage(croppedFile);
          }}
        />
      )}
      <label style={{ display: 'block', color: '#b9a6a2', marginBottom: '0.5rem' }}>{label}</label>
      <div
        role="group"
        tabIndex={0}
        aria-label={`${label}. ${t('imageUpload.drop')}`}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onPaste={handlePaste}
        style={{
          position: 'relative',
          minHeight: '100px',
          padding: '1rem',
          border: `2px dashed ${dragging ? '#f0b44d' : '#48201a'}`,
          borderRadius: '8px',
          backgroundColor: '#100b0a',
          color: '#b9a6a2',
          cursor: uploading ? 'wait' : 'pointer',
          textAlign: 'center',
          outlineOffset: '3px',
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          disabled={uploading}
          style={{ display: 'none' }}
        />
        {value && (
          <div style={{ marginBottom: '0.75rem', position: 'relative', display: 'inline-block' }}>
            <img
              src={value}
              alt={label}
              style={{
                maxHeight: '100px',
                maxWidth: cropSquare ? '100px' : '100%',
                width: cropSquare ? '100px' : undefined,
                height: cropSquare ? '100px' : undefined,
                objectFit: cropSquare ? 'cover' : undefined,
                borderRadius: cropSquare ? 0 : '4px',
                border: '1px solid #48201a',
              }}
            />
            <button
              type="button"
              onClick={handleClear}
              disabled={uploading}
              aria-label={t('imageUpload.remove')}
              style={{ position: 'absolute', top: -7, right: -7, background: '#ed5555', color: '#fff', border: 'none', borderRadius: '50%', width: '22px', height: '22px', cursor: 'pointer' }}
            >
              ×
            </button>
          </div>
        )}
        {uploading ? (
          <p role="status" style={{ color: '#f0b44d', margin: 0 }}>{t('imageUpload.uploading')}</p>
        ) : (
          <p style={{ margin: 0 }}>{t('imageUpload.drop')}<br />{t('imageUpload.paste')}</p>
        )}
        {!uploading && (
          <button type="button" className="btn btn-secondary" onClick={() => fileInputRef.current?.click()}>
            {t('imageUpload.choose')}
          </button>
        )}
      </div>
    </div>
  );
}