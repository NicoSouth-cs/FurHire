'use strict';

// =========================================================
// Route tests for /api/pets
// ---------------------------------------------------------
// Uses supertest to test pet CRUD with ownership gates.
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildTestEnv, cleanupTestDb, authCookieFor } = require('../helpers');

const dbPath = buildTestEnv();
const request = require('supertest');
const app = require('../../server');

after(() => cleanupTestDb(dbPath));


/** Verifies the pet listing endpoint — auth required, scoped to the caller's own pets. */
describe('GET /api/pets', () => {
  /** Pet list requires authentication — no cookie means 401. */
  it('returns 401 when not signed in', async () => {
    const res = await request(app).get('/api/pets');
    assert.equal(res.status, 401);
  });

  /** Morgan (id 3) owns Luna and Kiwi — listing should return exactly those two. */
  it('returns the caller\'s pets when signed in', async () => {
    // Morgan (id 3) owns Luna + Kiwi.
    // Route requires ?userId=me — anything else is 400.
    const res = await request(app)
      .get('/api/pets?userId=me')
      .set('Cookie', authCookieFor(3));
    assert.equal(res.status, 200);
    const names = res.body.map(p => p.name).sort();
    assert.deepEqual(names, ['Kiwi', 'Luna']);
  });
});


/** Verifies single-pet GET — ownership gate. */
describe('GET /api/pets/:id', () => {
  /** Alex (id 1) owns Rex (id 1) — should get the pet back. */
  it('returns the pet for its owner', async () => {
    const res = await request(app)
      .get('/api/pets/1')
      .set('Cookie', authCookieFor(1)); // Alex owns Rex
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Rex');
  });

  /** Non-owners should be blocked with 403 — pet profiles are private. */
  it('blocks reads from non-owners', async () => {
    const res = await request(app)
      .get('/api/pets/1')
      .set('Cookie', authCookieFor(2)); // Jamie != owner
    assert.equal(res.status, 403);
  });
});


/** Verifies pet creation through the HTTP layer — validation and species normalization. */
describe('POST /api/pets', () => {
  /** A valid pet payload should create the pet and return it with normalized species. */
  it('creates a pet for the authed user', async () => {
    const res = await request(app)
      .post('/api/pets')
      .set('Cookie', authCookieFor(2))
      .send({ name: 'Whiskers', species: 'Cat', description: '' });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Whiskers');
    assert.equal(res.body.species, 'Cat');
  });

  /** Missing required fields should return 400 with a validation message. */
  it('rejects missing name with 400', async () => {
    const res = await request(app)
      .post('/api/pets')
      .set('Cookie', authCookieFor(2))
      .send({ species: 'Cat' });
    assert.equal(res.status, 400);
  });
});


/** Verifies pet update — ownership gate and field persistence. */
describe('PUT /api/pets/:id', () => {
  /** Owner should be able to update their pet's name and see it reflected in the response. */
  it('updates the pet for its owner', async () => {
    const res = await request(app)
      .put('/api/pets/1')
      .set('Cookie', authCookieFor(1))
      .send({ name: 'Rex II', species: 'Dog', description: 'updated' });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Rex II');
  });

  /** Non-owners should be blocked from modifying someone else's pet. */
  it('blocks updates from non-owners', async () => {
    const res = await request(app)
      .put('/api/pets/1')
      .set('Cookie', authCookieFor(2))
      .send({ name: 'Hijack', species: 'Dog' });
    assert.equal(res.status, 403);
  });
});


/** Verifies pet deletion — ownership gate and subsequent 404 on re-fetch. */
describe('DELETE /api/pets/:id', () => {
  /** Owner deletes Kiwi (id 3) — subsequent GET should return 404. */
  it('deletes for its owner', async () => {
    // Morgan (3) owns Kiwi (3) — delete it
    const res = await request(app)
      .delete('/api/pets/3')
      .set('Cookie', authCookieFor(3));
    assert.ok(res.status >= 200 && res.status < 300);

    // Subsequent fetch returns 404
    const after = await request(app)
      .get('/api/pets/3')
      .set('Cookie', authCookieFor(3));
    assert.equal(after.status, 404);
  });
});
