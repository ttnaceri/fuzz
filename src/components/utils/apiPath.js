export function normalizeApiPath(path, prefix = '') {
  let cleanPath = path.startsWith('/') ? path : `/${path}`;
  const alreadyApiPath = cleanPath === '/api' || cleanPath.startsWith('/api/');
  const normalizedPrefix = prefix.replace(/\/+$/, '');
  const alreadyPrefixed = normalizedPrefix
    && (cleanPath === normalizedPrefix || cleanPath.startsWith(`${normalizedPrefix}/`));

  if (!alreadyApiPath && !alreadyPrefixed) {
    cleanPath = `/api${cleanPath}`;
  }

  return cleanPath;
}
