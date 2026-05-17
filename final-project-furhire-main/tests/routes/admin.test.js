'use strict';

// =========================================================
// Route tests for /api/admin/*
// ---------------------------------------------------------
// Uses supertest so we can hit the Express handler chain
// directly without binding a port. User 5 is the seeded
// admin — anyone else should be 403'd by requireAdmin.
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildTestEnv, cleanupTestDb, authCookieFor } = require('../helpers');

const dbPath = buildTestEnv();
const request = require('supertest');
const app = require('../../server');

after(() => cleanupTestDb(dbPath));


/** Verifies the requireAdmin middleware blocks non-admin and unauthenticated requests. */
describe('Admin routes — requireAdmin gate', () => {
  /** Logged-in non-admin users should get 403, not 401. */
  it('returns 403 for non-admin authed users', async () => {
    const res = await request(app)
      .get('/api/admin/services')
      .set('Cookie', authCookieFor(2)); // Jamie, not admin
    assert.equal(res.status, 403);
  });

  /** No cookie at all should return 401 before the admin check even fires. */
  it('returns 401 for unauthenticated requests', async () => {
    const res = await request(app).get('/api/admin/services');
    assert.equal(res.status, 401);
  });
});


/** Verifies the admin service listing includes soft-removed services for moderation. */
describe('GET /api/admin/services', () => {
  /** Admin should see all 6 seed services, including the one with removed=1. */
  it('admin sees every service including soft-removed', async () => {
    const res = await request(app)
      .get('/api/admin/services')
      .set('Cookie', authCookieFor(5));
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 6);
    const removed = res.body.filter(s => s.removed);
    assert.equal(removed.length, 1);
  });
});


/** Verifies the admin user listing returns all users. */
describe('GET /api/admin/users', () => {
  /** The seed has 5 users — admin should see all of them. */
  it('admin sees every user', async () => {
    const res = await request(app)
      .get('/api/admin/users')
      .set('Cookie', authCookieFor(5));
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 5);
  });
});


/** Verifies admin soft-removal of services — the service should vanish from public reads. */
describe('DELETE /api/admin/services/:id', () => {
  /** After soft-removal, public GET /api/services/:id should return 404. */
  it('admin can soft-remove a service', async () => {
    const res = await request(app)
      .delete('/api/admin/services/1')
      .set('Cookie', authCookieFor(5));
    assert.ok(res.status >= 200 && res.status < 300);

    // Public read now misses
    const after = await request(app).get('/api/services/1');
    assert.equal(after.status, 404);
  });
});


/** Verifies admin user suspension — including the no-op guard on admin rows. */
describe('PUT /api/admin/users/:id/suspend', () => {
  /** Suspending a regular user should set suspended=true in the response. */
  it('admin can suspend a user', async () => {
    const res = await request(app)
      .put('/api/admin/users/2/suspend')
      .set('Cookie', authCookieFor(5));
    assert.equal(res.status, 200);
    assert.equal(res.body.suspended, true);
  });

  /** Admin self-suspension is silently blocked — prevents lockout. */
  it('suspending an admin is a no-op', async () => {
    const res = await request(app)
      .put('/api/admin/users/5/suspend')
      .set('Cookie', authCookieFor(5));
    assert.equal(res.status, 200);
    assert.equal(res.body.suspended, false);
  });
});


/** Verifies admin can lift a suspension — round-trip suspend then unsuspend. */
describe('PUT /api/admin/users/:id/unsuspend', () => {
  /** After suspending and unsuspending, the user should be active again. */
  it('admin can lift a suspension', async () => {
    // Suspend then unsuspend user 4
    await request(app)
      .put('/api/admin/users/4/suspend')
      .set('Cookie', authCookieFor(5));
    const res = await request(app)
      .put('/api/admin/users/4/unsuspend')
      .set('Cookie', authCookieFor(5));
    assert.equal(res.status, 200);
    assert.equal(res.body.suspended, false);
  });
});
