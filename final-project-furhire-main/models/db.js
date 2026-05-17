// =========================================================
// FurHire — SQLite database handle
// ---------------------------------------------------------
// Opens (and lazily bootstraps) the project's SQLite database.
// Every model imports this single shared `db` instance.
//
// Bootstrap behavior:
//   - Foreign-key enforcement is always turned on.
//   - On first boot (fresh clone, empty DB, or `users` table
//     missing for any reason), the schema in
//     SQL/create_tables.sql is applied automatically. If the
//     schema run succeeds AND the database is brand-new, the
//     demo seed in SQL/create_data.sql is also loaded so the
//     marketplace has something to display.
//   - On subsequent boots, both files are skipped — the schema
//     is idempotent (`CREATE TABLE IF NOT EXISTS`) but the seed
//     uses fixed primary keys and would conflict on re-run.
//
// This means a teammate can `git clone` and `npm start` and
// have a working app, instead of seeing an `SQLITE_ERROR: no
// such table: users` bouncing every Google sign-in attempt to
// a generic "Sign-in failed" message.
// =========================================================

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();


/**
 * Absolute path to the SQLite file backing the app.
 *
 * Defaults to SQL/furhire.db relative to the project root, but
 * tests override this via the FURHIRE_DB_PATH env var so each
 * test file can point at its own isolated temp DB without
 * stomping on the dev database.
 */
const dbPath = process.env.FURHIRE_DB_PATH ||
               path.join(__dirname, '..', 'SQL', 'furhire.db');

/** Schema DDL applied on first boot. */
const schemaPath = path.join(__dirname, '..', 'SQL', 'create_tables.sql');

/** Demo data loaded only on a brand-new (zero-byte) database. */
const seedPath = path.join(__dirname, '..', 'SQL', 'create_data.sql');


/**
 * Decide whether the demo seed should be loaded after the
 * schema is applied. We seed only when the file was missing or
 * truly empty BEFORE we opened it — once SQLite has touched
 * the file, we can't tell "schema-but-no-data" from "schema-
 * applied-then-rows-deleted-by-hand", and re-seeding the
 * latter would clobber real data.
 *
 * @returns {boolean}
 */
function shouldSeedFreshDb() {
  try {
    return fs.statSync(dbPath).size === 0;
  } catch (_) {
    // File doesn't exist — fresh install.
    return true;
  }
}


// Decide BEFORE we open the DB (since `new Database` creates
// the file if missing, which would race the stat check above).
const needsSeed = shouldSeedFreshDb();
const db = new sqlite3.Database(dbPath);


/**
 * Apply the schema DDL, then conditionally load the demo seed.
 * Errors are logged to the console; the server still starts so
 * a partial bootstrap can be diagnosed via /api endpoints
 * rather than a silent crash on import.
 *
 * @param {sqlite3.Database} handle
 */
function bootstrapIfFresh(handle) {
  // Probe for the `users` table. Missing = run the schema.
  handle.get(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='users'",
    (err, row) => {
      if (err) return console.error('[db] table probe failed:', err.message);
      if (row) return; // Already initialized — nothing to do.

      console.log('[db] no `users` table found, applying schema…');
      applySqlFile(handle, schemaPath, 'schema', (schemaErr) => {
        if (schemaErr) return;
        if (!needsSeed) return;
        console.log('[db] fresh DB — loading demo seed…');
        applySqlFile(handle, seedPath, 'seed', () => {});
      });
    }
  );
}


/**
 * Read a .sql file from disk and feed it to SQLite via
 * `db.exec` (which understands multi-statement SQL). Logs a
 * tagged success or failure line so the boot output makes it
 * obvious which step worked and which didn't.
 *
 * @param {sqlite3.Database} handle
 * @param {string} filePath           — absolute path to the SQL file
 * @param {string} label              — short tag for log lines
 * @param {(err: Error|null) => void} callback
 */
function applySqlFile(handle, filePath, label, callback) {
  let sqlText;
  try {
    sqlText = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    console.error(`[db] could not read ${label} file:`, e.message);
    return callback(e);
  }
  handle.exec(sqlText, (execErr) => {
    if (execErr) {
      console.error(`[db] ${label} apply failed:`, execErr.message);
      return callback(execErr);
    }
    console.log(`[db] ${label} applied`);
    callback(null);
  });
}


db.serialize(() => {
  db.run('PRAGMA foreign_keys = ON');
  bootstrapIfFresh(db);
});


module.exports = db;
