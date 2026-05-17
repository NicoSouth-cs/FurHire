'use strict';

// =========================================================
// Route tests for /api/auth/*
// ---------------------------------------------------------
// Uses supertest so we can hit the Express handler chain
// directly without binding a port.
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildTestEnv, cleanupTestDb, authCookieFor } = require('../helpers');

const dbPath = buildTestEnv();
const request = require('supertest');
const app = require('../../server');

after(() => cleanupTestDb(dbPath));


/** Verifies the "who am I" endpoint — 401 without cookie, user object with one. */
describe('GET /api/auth/me', () => {
  /** Requests without the furhire_session cookie should be rejected. */
  it('returns 401 when no auth cookie is present', async () => {
    const res = await request(app).get('/api/auth/me');
    assert.equal(res.status, 401);
  });

  /** A valid JWT cookie should return the user's profile object. */
  it('returns the authed user', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', authCookieFor(2));
    assert.equal(res.status, 200);
    assert.equal(res.body.id, 2);
    assert.equal(res.body.name, 'Jamie Lee');
  });
});


/** Verifies the profile-update endpoint — name change, validation, and auth requirement. */
describe('PUT /api/auth/me', () => {
  /** A valid name update should persist and return the updated user. */
  it('updates the display name', async () => {
    const res = await request(app)
      .put('/api/auth/me')
      .set('Cookie', authCookieFor(2))
      .send({ name: 'Jamie Updated' });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Jamie Updated');
  });

  /** Whitespace-only names should fail validation at the model layer and return 400. */
  it('rejects empty name with 400', async () => {
    const res = await request(app)
      .put('/api/auth/me')
      .set('Cookie', authCookieFor(2))
      .send({ name: '   ' });
    assert.equal(res.status, 400);
  });

  /** Profile updates without a cookie should be rejected with 401. */
  it('rejects unauthenticated requests', async () => {
    const res = await request(app).put('/api/auth/me').send({ name: 'X' });
    assert.equal(res.status, 401);
  });
});
