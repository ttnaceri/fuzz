import { useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';

const MAX_FILE_BYTES = 1_500_000;
const MAX_SKIN_FILE_BYTES = 10_000_000;
const DEFAULT_ACCEPTED_FILES = '.zip,.7z,.rar,.png,.jpg,.jpeg,.webp,.glb,.fbx';

export default function CreatorAssetUploader({
  value,
  onChange,
  label,
  disabled = false,
  accept = DEFAULT_ACCEPTED_FILES,
  maxBytes = MAX_FILE_BYTES,
  uploadParams,
}) {
  const [uploading, setUploading] = useState(false);
  const { error: toastError } = useToast();
  const { t } = useLanguage();

  const handleChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > maxBytes) {
      toastError(t(maxBytes === MAX_SKIN_FILE_BYTES ? 'discover.skinUploadTooLarge' : 'discover.uploadTooLarge'));
      event.target.value = '';
      return;
    }

    setUploading(true);
    try {
      const result = await api.postFile('/api/marketplace/assets', file, { params: uploadParams });
      onChange(result.assetKey);
    } catch (uploadError) {
      toastError(uploadError.message || t('discover.uploadFailed'));
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  };

  return (
    <div className="creator-asset-uploader">
      <label className="form-label">{label}</label>
      <input
        type="file"
        accept={accept}
        onChange={handleChange}
        disabled={disabled || uploading}
      />
      {uploading && <span role="status">Yuklanmoqda…</span>}
      {value && !uploading && <span className="text-muted">{t('discover.fileStored')}</span>}
    </div>
  );
}
