'use strict';

// =========================================================
// Tests for models/userModel.js
// ---------------------------------------------------------
// Sets up a fresh seeded test DB before requiring the model
// so the singleton db handle points at our temp file.
// =========================================================

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildTestEnv, cleanupTestDb, callAsync } = require('../helpers');

const dbPath = buildTestEnv();
const userModel = require('../../models/userModel');

after(() => cleanupTestDb(dbPath));


/** Verifies single-user lookup by primary key — shape, boolean coercion, and null for misses. */
describe('userModel.getById', () => {
  /** Seed user Alex (id 1) should come back with camelCase keys and boolean coercion. */
  it('returns the seed user with expected shape', async () => {
    const user = await callAsync(cb => userModel.getById(1, cb));
    assert.equal(user.id, 1);
    assert.equal(user.name, 'Alex Cruz');
    assert.equal(user.suspended, false);
    assert.equal(user.isAdmin, false);
  });

  /** Non-existent IDs should return null, not throw or return undefined. */
  it('returns null for an unknown id', async () => {
    const user = await callAsync(cb => userModel.getById(999, cb));
    assert.equal(user, null);
  });
});


/** Verifies the Google OAuth lookup path — the primary login identifier. */
describe('userModel.getByGoogleId', () => {
  /** Existing Google ID should resolve to the correct user. */
  it('looks up by google_id', async () => {
    const user = await callAsync(cb => userModel.getByGoogleId('google-jamie-002', cb));
    assert.equal(user.email, 'jamie@furhire.test');
  });

  /** A Google ID not in the DB means the user hasn't signed up yet. */
  it('returns null when missing', async () => {
    const user = await callAsync(cb => userModel.getByGoogleId('nope', cb));
    assert.equal(user, null);
  });
});


/** Verifies email lookup — used for the legacy-user attachment path in findOrCreateGoogleUser. */
describe('userModel.getByEmail', () => {
  /** Emails are lowercased on insert, so uppercase lookups should still match. */
  it('is case-insensitive', async () => {
    const user = await callAsync(cb => userModel.getByEmail('ALEX@FURHIRE.TEST', cb));
    assert.equal(user.id, 1);
  });
});


/** Exercises the 3-path OAuth upsert: existing googleId, legacy email match, and brand-new user. */
describe('userModel.findOrCreateGoogleUser', () => {
  /** Path 1: known Google ID → return existing user, isNewUser=false. */
  it('returns isNewUser=false for an existing googleId', async () => {
    const result = await callAsync(cb => userModel.findOrCreateGoogleUser(
      'google-alex-001', 'alex@furhire.test', 'Alex Cruz', cb
    ));
    assert.equal(result.isNewUser, false);
    assert.equal(result.user.id, 1);
  });

  /** Path 2: unknown Google ID but matching email → attach Google ID to existing row. */
  it('attaches a googleId to a legacy email match (path 2)', async () => {
    // Pre-seed a user with NO google_id by direct SQL:
    const sqlite3 = require('sqlite3');
    const db = new sqlite3.Database(dbPath);
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO users (google_id, name, email, suspended, is_admin)
         VALUES ('legacy-100', 'Legacy User', 'legacy@furhire.test', 0, 0)`,
        (err) => err ? reject(err) : resolve()
      );
    });
    db.close();

    const result = await callAsync(cb => userModel.findOrCreateGoogleUser(
      'NEW-GOOGLE-ID', 'legacy@furhire.test', 'Legacy User', cb
    ));
    assert.equal(result.isNewUser, false);
    assert.equal(result.user.email, 'legacy@furhire.test');
  });

  /** Path 3: completely new user → insert row, isNewUser=true. */
  it('creates a new user when both lookups miss', async () => {
    const result = await callAsync(cb => userModel.findOrCreateGoogleUser(
      'google-fresh-999', 'fresh@furhire.test', 'Fresh User', cb
    ));
    assert.equal(result.isNewUser, true);
    assert.equal(result.user.email, 'fresh@furhire.test');
    assert.equal(result.user.suspended, false);
  });

  /** Mixed-case email from Google should be normalized to lowercase on insert. */
  it('lowercases email on insert', async () => {
    const result = await callAsync(cb => userModel.findOrCreateGoogleUser(
      'google-mixed-888', 'MIXED@FurHire.TEST', 'Mixed Case', cb
    ));
    assert.equal(result.user.email, 'mixed@furhire.test');
  });
});


/** Verifies display-name update with validation and the post-update refresh path. */
describe('userModel.updateName', () => {
  /** Successful update should return the refreshed row with the new name. */
  it('updates and returns the refreshed row', async () => {
    const updated = await callAsync(cb => userModel.updateName(2, 'Jamie L.', cb));
    assert.equal(updated.name, 'Jamie L.');
  });

  /** Whitespace-only names should fail validation before hitting the DB. */
  it('rejects empty names', async () => {
    await assert.rejects(
      callAsync(cb => userModel.updateName(2, '   ', cb)),
      /Name is required/
    );
  });

  /** Names exceeding LIMITS.USER_NAME should be caught by validateString. */
  it('rejects names over the length limit', async () => {
    await assert.rejects(
      callAsync(cb => userModel.updateName(2, 'x'.repeat(81), cb)),
      /Name must be 80 characters or fewer/
    );
  });
});


/** Verifies the admin suspension action — guards against suspending other admins. */
describe('userModel.suspend', () => {
  /** Suspending a regular user should set suspended=true. */
  it('flips suspended=true on a non-admin', async () => {
    const user = await callAsync(cb => userModel.suspend(2, cb));
    assert.equal(user.suspended, true);
  });

  /** Admins cannot be suspended — prevents an admin from locking themselves or each other out. */
  it('is a no-op on admin rows (asymmetry guard)', async () => {
    // User 5 is the seeded Admin
    const user = await callAsync(cb => userModel.suspend(5, cb));
    assert.equal(user.suspended, false);
    assert.equal(user.isAdmin, true);
  });

  /** Suspending a non-existent user should return null, not throw. */
  it('returns null for an unknown id', async () => {
    const user = await callAsync(cb => userModel.suspend(999, cb));
    assert.equal(user, null);
  });
});


/** Verifies lifting a suspension restores the user to active status. */
describe('userModel.unsuspend', () => {
  /** Round-trip: suspend then unsuspend should leave the user active again. */
  it('flips suspended=false', async () => {
    // Setup: user 4 currently active. Suspend then unsuspend.
    await callAsync(cb => userModel.suspend(4, cb));
    const user = await callAsync(cb => userModel.unsuspend(4, cb));
    assert.equal(user.suspended, false);
  });
});
