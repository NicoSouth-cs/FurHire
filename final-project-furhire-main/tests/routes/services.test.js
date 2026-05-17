'use strict';

// =========================================================
// Route tests for /api/services
// ---------------------------------------------------------
// Uses supertest to test service CRUD — public listing,
// search filtering, ownership-gated creation and soft-
// deletion.
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildTestEnv, cleanupTestDb, authCookieFor } = require('../helpers');

const dbPath = buildTestEnv();
const request = require('supertest');
const app = require('../../server');

after(() => cleanupTestDb(dbPath));


/** Verifies the public service listing — no auth, enriched shape, search filtering. */
describe('GET /api/services (public)', () => {
  /** All 5 active services should be returned with nested pet and provider objects. */
  it('returns the active services without auth', async () => {
    const res = await request(app).get('/api/services');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 5);
    // Each result has the enriched shape
    for (const svc of res.body) {
      assert.ok(svc.pet);
      assert.ok(svc.provider);
    }
  });

  /** The ?q parameter should filter services by title substring. */
  it('filters by ?q', async () => {
    const res = await request(app).get('/api/services?q=therapy');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
    assert.match(res.body[0].title, /Therapy/i);
  });
});


/** Verifies single-service public read — enriched shape and soft-removal visibility. */
describe('GET /api/services/:id (public)', () => {
  /** Active service 3 should return with nested pet, provider, and review count. */
  it('returns the enriched service', async () => {
    const res = await request(app).get('/api/services/3');
    assert.equal(res.status, 200);
    assert.equal(res.body.pet.name, 'Luna');
    assert.equal(res.body.reviewCount, 1);
  });

  /** Soft-removed services should appear as 404 to the public. */
  it('returns 404 for soft-removed services', async () => {
    const res = await request(app).get('/api/services/6');
    assert.equal(res.status, 404);
  });
});


/** Verifies service creation — ownership gate, validation, and category normalization. */
describe('POST /api/services', () => {
  /** Alex (id 1) owns Rex (pet 1) — should be allowed to create a service on that pet. */
  it('creates a service for an owned pet', async () => {
    // Alex (1) owns Rex (1)
    const res = await request(app)
      .post('/api/services')
      .set('Cookie', authCookieFor(1))
      .send({
        petId: 1, title: 'New Walk', category: 'walking',
        description: 'Friendly walks', price: 30, duration: 30
      });
    assert.equal(res.status, 200);
    assert.equal(res.body.title, 'New Walk');
    assert.equal(res.body.category, 'Walking'); // normalized
  });

  /** Creating a service on someone else's pet should be blocked with 403. */
  it('rejects creating a service for someone else\'s pet', async () => {
    const res = await request(app)
      .post('/api/services')
      .set('Cookie', authCookieFor(2)) // Jamie doesn't own Rex
      .send({
        petId: 1, title: 'Hijack', category: 'X',
        description: 'X', price: 1, duration: 1
      });
    assert.equal(res.status, 403);
  });

  /** Negative prices should fail validation and return 400. */
  it('rejects negative price with 400', async () => {
    const res = await request(app)
      .post('/api/services')
      .set('Cookie', authCookieFor(1))
      .send({
        petId: 1, title: 'X', category: 'X',
        description: 'X', price: -1, duration: 1
      });
    assert.equal(res.status, 400);
  });
});


/** Verifies service soft-deletion — ownership gate and subsequent 404 on public read. */
describe('DELETE /api/services/:id', () => {
  /** Owner soft-removes service 1 — public GET should then return 404. */
  it('soft-removes for the owner', async () => {
    // Service 1 owned by Alex (Rex's owner)
    const res = await request(app)
      .delete('/api/services/1')
      .set('Cookie', authCookieFor(1));
    assert.ok(res.status >= 200 && res.status < 300);

    // Public read now misses
    const after = await request(app).get('/api/services/1');
    assert.equal(after.status, 404);
  });

  /** Non-owners should be blocked from deleting someone else's service. */
  it('blocks deletion by non-owner', async () => {
    const res = await request(app)
      .delete('/api/services/2') // service 2 also Alex's
      .set('Cookie', authCookieFor(2));
    assert.equal(res.status, 403);
  });
});
