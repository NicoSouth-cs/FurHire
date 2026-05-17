'use strict';

// =========================================================
// Route tests for /api/reviews and
// /api/services/:id/reviews
// ---------------------------------------------------------
// Uses supertest to test review creation (auth, trigger
// gates, uniqueness) and the public per-service listing.
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildTestEnv, cleanupTestDb, authCookieFor } = require('../helpers');

const dbPath = buildTestEnv();
const request = require('supertest');
const app = require('../../server');

after(() => cleanupTestDb(dbPath));


/** Verifies the public review listing — no auth required, scoped by service. */
describe('GET /api/services/:id/reviews', () => {
  /** Service 3 has one seeded 5-star review. */
  it('lists reviews for a service publicly', async () => {
    const res = await request(app).get('/api/services/3/reviews');
    assert.equal(res.status, 200);
    // Service 3 has 1 seeded review
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].rating, 5);
  });

  /** Services without reviews should return an empty array, not 404. */
  it('returns empty list for service with no reviews', async () => {
    const res = await request(app).get('/api/services/1/reviews');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });
});


/** Verifies review creation — auth, booking-status gate, uniqueness, and rating bounds. */
describe('POST /api/reviews', () => {
  /** Review submission requires authentication. */
  it('rejects unauthenticated', async () => {
    const res = await request(app)
      .post('/api/reviews')
      .send({ bookingId: 1, rating: 5, comment: 'Hi' });
    assert.equal(res.status, 401);
  });

  /** Only completed bookings can be reviewed — the trigger enforces this. */
  it('rejects review on a non-completed booking', async () => {
    // Booking 4 is pending
    const res = await request(app)
      .post('/api/reviews')
      .set('Cookie', authCookieFor(4))
      .send({ bookingId: 4, rating: 5, comment: 'Should fail' });
    assert.ok(res.status >= 400);
  });

  /** The UNIQUE constraint on booking_id prevents double-reviewing. */
  it('rejects duplicate review on the same booking', async () => {
    // Booking 1 already has a review (Jamie reviewed Luna therapy)
    const res = await request(app)
      .post('/api/reviews')
      .set('Cookie', authCookieFor(2))
      .send({ bookingId: 1, rating: 4, comment: 'Try again' });
    assert.ok(res.status >= 400);
  });

  /** Ratings outside the 1–5 range should be caught by validation. */
  it('rejects rating outside 1..5', async () => {
    const res = await request(app)
      .post('/api/reviews')
      .set('Cookie', authCookieFor(2))
      .send({ bookingId: 1, rating: 99, comment: 'Eh' });
    assert.ok(res.status >= 400);
  });
});
