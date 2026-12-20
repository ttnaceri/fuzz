const schemaPromises = new WeakMap();

export async function ensureProfileImageSchema(db) {
  let migration = schemaPromises.get(db);
  if (!migration) {
    migration = (async () => {
      try {
        await db.prepare('ALTER TABLE users ADD COLUMN avatar_url TEXT').run();
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
      }
    })();
    schemaPromises.set(db, migration);
  }
  try {
    await migration;
  } catch (error) {
    schemaPromises.delete(db);
    throw error;
  }
}
