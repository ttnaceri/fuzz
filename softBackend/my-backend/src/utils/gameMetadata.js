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
