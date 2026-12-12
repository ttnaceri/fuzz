export async function ensureGameReleaseDateColumn(db) {
  const columns = await db.prepare('PRAGMA table_info(games)').all();
  if ((columns.results || []).some((column) => column.name === 'release_date')) return;

  try {
    await db.prepare('ALTER TABLE games ADD COLUMN release_date TEXT').run();
  } catch (error) {
    const updatedColumns = await db.prepare('PRAGMA table_info(games)').all();
    if (!(updatedColumns.results || []).some((column) => column.name === 'release_date')) {
      throw error;
    }
  }
}

export async function ensureGameArchiveUrlColumn(db) {
  const columns = await db.prepare('PRAGMA table_info(games)').all();
  if ((columns.results || []).some((column) => column.name === 'archive_url')) return;

  try {
    await db.prepare('ALTER TABLE games ADD COLUMN archive_url TEXT').run();
  } catch (error) {
    const updatedColumns = await db.prepare('PRAGMA table_info(games)').all();
    if (!(updatedColumns.results || []).some((column) => column.name === 'archive_url')) {
      throw error;
    }
  }
}

export function normalizeGameInstallUrl(value, fieldName) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048) {
    throw new Error(`${fieldName} noto‘g‘ri`);
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${fieldName} noto‘g‘ri`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error(`${fieldName} faqat HTTP yoki HTTPS havola bo‘lishi kerak`);
  }
  return url.toString();
}
