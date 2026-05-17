'use strict';

// =========================================================
// Route tests for /api/services/:id/availability and
// /api/availability/:slotId
// ---------------------------------------------------------
// Uses supertest to test slot CRUD with ownership gates.
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildTestEnv, cleanupTestDb, authCookieFor } = require('../helpers');

const dbPath = buildTestEnv();
const request = require('supertest');
const app = require('../../server');

after(() => cleanupTestDb(dbPath));


/** Verifies the public availability listing — no auth required. */
describe('GET /api/services/:id/availability (public)', () => {
  /** Service 1 has 2 seeded slots (Sat + Sun). */
  it('lists slots for a service', async () => {
    const res = await request(app).get('/api/services/1/availability');
    assert.equal(res.status, 200);
    // Service 1 has 2 slots (Sat + Sun) in the seed
    assert.equal(res.body.length, 2);
  });

  /** Unknown services should return empty or 404, depending on the route's behavior. */
  it('returns empty for an unknown service', async () => {
    const res = await request(app).get('/api/services/999/availability');
    assert.ok(res.status === 200 || res.status === 404);
  });
});


/** Verifies slot creation — ownership gate and the returned slot shape. */
describe('POST /api/services/:id/availability', () => {
  /** Alex (id 1) owns service 1 — should be allowed to add a Monday slot. */
  it('lets the owner add a slot', async () => {
    const res = await request(app)
      .post('/api/services/1/availability')
      .set('Cookie', authCookieFor(1))
      .send({ dayOfWeek: 'Mon', startTime: '09:00', endTime: '12:00' });
    assert.ok(res.status >= 200 && res.status < 300);
    assert.equal(res.body.dayOfWeek, 'Mon');
  });

  /** Non-owners should be blocked from adding slots to someone else's service. */
  it('blocks non-owners with 403', async () => {
    const res = await request(app)
      .post('/api/services/1/availability')
      .set('Cookie', authCookieFor(2))
      .send({ dayOfWeek: 'Mon', startTime: '09:00', endTime: '12:00' });
    assert.equal(res.status, 403);
  });
});


/** Verifies slot deletion — ownership gate. */
describe('DELETE /api/availability/:slotId', () => {
  /** The slot's service owner should be allowed to delete it. */
  it('owner can delete a slot', async () => {
    // Slot 1 belongs to service 1 (Alex)
    const res = await request(app)
      .delete('/api/availability/1')
      .set('Cookie', authCookieFor(1));
    assert.ok(res.status >= 200 && res.status < 300);
  });

  /** Non-owners should get 403 when trying to delete someone else's slot. */
  it('non-owner is blocked', async () => {
    // Slot 2 also belongs to Alex's service 1
    const res = await request(app)
      .delete('/api/availability/2')
      .set('Cookie', authCookieFor(2));
    assert.equal(res.status, 403);
  });
});
