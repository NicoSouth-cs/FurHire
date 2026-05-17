'use strict';

// =========================================================
// FurHire — Shared test helpers
// ---------------------------------------------------------
// Every test file requires this BEFORE requiring server.js or
// any model file. The buildTestEnv() call sets the env vars
// (FURHIRE_DB_PATH, JWT_SECRET, etc.) so the model singleton's
// database handle points at an isolated temp DB rather than
// the real SQL/furhire.db.
//
// We use the sqlite3 CLI to apply schema + seed synchronously
// before requiring the app — that way the auto-bootstrap probe
// in models/db.js sees the `users` table already exists and
// skips its own (async) bootstrap, eliminating the race.
//
// Each call returns the temp file path so the test can clean
// up in its `after` hook.
// =========================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const jwt = require('jsonwebtoken');

const SCHEMA_FILE = path.join(__dirname, '..', 'SQL', 'create_tables.sql');
const SEED_FILE = path.join(__dirname, '..', 'SQL', 'create_data.sql');
const TEST_JWT_SECRET = 'test-jwt-secret-do-not-use-in-prod';
const TEST_SESSION_SECRET = 'test-session-secret-do-not-use-in-prod';


/**
 * Generate a unique temp DB path. Uses pid + timestamp + random
 * suffix so parallel test files don't collide and a crashed run
 * leaves traceable orphans.
 *
 * @returns {string}
 */
function freshDbPath() {
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return path.join(os.tmpdir(), `furhire-test-${stamp}.db`);
}


/**
 * Apply schema + (optionally) seed to a freshly created SQLite
 * file via the sqlite3 CLI. Synchronous so the file is fully
 * populated before anything else runs.
 *
 * @param {string} dbPath
 * @param {{ seed?: boolean }} [opts] — seed defaults to true
 */
function applySchemaAndSeed(dbPath, { seed = true } = {}) {
  // Make sure no leftover from a previous run.
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    try { fs.unlinkSync(dbPath + suffix); } catch (_) {}
  }
  execFileSync('sqlite3', [dbPath], {
    input: fs.readFileSync(SCHEMA_FILE, 'utf8'),
    stdio: ['pipe', 'ignore', 'pipe']
  });
  if (seed) {
    execFileSync('sqlite3', [dbPath], {
      input: fs.readFileSync(SEED_FILE, 'utf8'),
      stdio: ['pipe', 'ignore', 'pipe']
    });
  }
}


/**
 * One-shot environment setup for a test file. MUST be called at
 * the top of the test file BEFORE any `require('../../server')`
 * or `require('../../models/...')` so the env vars are visible
 * when the modules initialize.
 *
 * @param {{ seed?: boolean }} [opts] — seed defaults to true
 * @returns {string} the temp DB path (pass to cleanupTestDb)
 */
function buildTestEnv(opts) {
  const dbPath = freshDbPath();
  applySchemaAndSeed(dbPath, opts);

  process.env.FURHIRE_DB_PATH = dbPath;
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  // Set placeholder OAuth credentials so server.js doesn't
  // print "Google OAuth configured: no" and refuse to mount
  // the strategy. We never actually call /auth/google in tests.
  process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || 'test-client-secret';
  process.env.GOOGLE_CALLBACK_URL = process.env.GOOGLE_CALLBACK_URL || 'http://localhost:3000/auth/google/callback';

  return dbPath;
}


/**
 * Delete the temp DB and all its journal companions. Call from
 * the test file's `after` hook.
 *
 * @param {string} dbPath
 */
function cleanupTestDb(dbPath) {
  if (!dbPath) return;
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    try { fs.unlinkSync(dbPath + suffix); } catch (_) {}
  }
}


/**
 * Sign a JWT exactly the way server.js does, so route tests
 * can attach a valid `furhire_session` cookie via supertest.
 *
 * @param {number} userId
 * @returns {string} JWT compact string
 */
function signTestToken(userId) {
  return jwt.sign({ sub: userId }, TEST_JWT_SECRET, { expiresIn: '24h' });
}


/**
 * Build the `Cookie` header value for a logged-in test request.
 *
 * Usage with supertest:
 *   await request(app).get('/api/pets').set('Cookie', authCookieFor(2));
 *
 * @param {number} userId — pick a seed id (1=Alex, 2=Jamie, 3=Morgan, 4=Taylor, 5=Admin)
 * @returns {string}
 */
function authCookieFor(userId) {
  return `furhire_session=${signTestToken(userId)}`;
}


/**
 * Promisify a sqlite3 db.run / db.get / db.all callback so we
 * can write tests with await instead of nested callbacks.
 *
 * @param {sqlite3.Database} db
 * @returns {{ run: Function, get: Function, all: Function }}
 */
function promisifyDb(db) {
  return {
    run: (sql, params = []) => new Promise((resolve, reject) => {
      db.run(sql, params, function (err) {
        if (err) return reject(err);
        resolve({ lastID: this.lastID, changes: this.changes });
      });
    }),
    get: (sql, params = []) => new Promise((resolve, reject) => {
      db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
    }),
    all: (sql, params = []) => new Promise((resolve, reject) => {
      db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
    })
  };
}


/**
 * Wait until a sqlite3 callback either resolves or rejects.
 * Tiny sugar so model methods can be awaited inside async
 * test functions.
 *
 * @param {Function} fn — function that takes one final callback arg
 * @returns {Promise<any>}
 */
function callAsync(fn) {
  return new Promise((resolve, reject) => {
    fn((err, result) => (err ? reject(err) : resolve(result)));
  });
}


module.exports = {
  buildTestEnv,
  cleanupTestDb,
  signTestToken,
  authCookieFor,
  promisifyDb,
  callAsync,
  TEST_JWT_SECRET
};
