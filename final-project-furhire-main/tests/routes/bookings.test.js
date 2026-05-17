'use strict';

// =========================================================
// Route tests for /api/bookings
// ---------------------------------------------------------
// Uses supertest to test booking CRUD + the state-machine
// transitions (accept, cancel, complete) with ownership and
// role gates.
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildTestEnv, cleanupTestDb, authCookieFor } = require('../helpers');

const dbPath = buildTestEnv();
const request = require('supertest');
const app = require('../../server');

after(() => cleanupTestDb(dbPath));


/** Verifies booking creation through the HTTP layer — auth requirement and pending initial state. */
describe('POST /api/bookings', () => {
  /** A valid Saturday slot on service 1 should create a pending booking. */
  it('lets a customer create a booking', async () => {
    // Service 1 (Rex Birthday) bookable Sat 10:00-17:00
    // 2026-05-23 is a Saturday
    const res = await request(app)
      .post('/api/bookings')
      .set('Cookie', authCookieFor(2))
      .send({
        serviceId: 1, date: '2026-05-23',
        startTime: '10:00', endTime: '11:00'
      });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'pending');
  });

  /** Bookings require a logged-in customer — no cookie means 401. */
  it('rejects unauthenticated', async () => {
    const res = await request(app)
      .post('/api/bookings')
      .send({ serviceId: 1, date: '2026-05-23', startTime: '10:00', endTime: '11:00' });
    assert.equal(res.status, 401);
  });
});


/** Verifies the customer-perspective booking list filtered by role=customer. */
describe('GET /api/bookings (customer view)', () => {
  /** Jamie (id 2) should see only bookings where she is the customer. */
  it('lists Jamie\'s bookings', async () => {
    const res = await request(app)
      .get('/api/bookings?role=customer')
      .set('Cookie', authCookieFor(2));
    assert.equal(res.status, 200);
    // Seed gives Jamie at least 4 bookings (1, 3, 5, 7)
    assert.ok(res.body.length >= 4);
    for (const b of res.body) {
      assert.equal(b.customerId, 2);
    }
  });
});


/** Verifies the provider-perspective booking list filtered by role=provider. */
describe('GET /api/bookings (provider view)', () => {
  /** Alex (id 1) should see bookings on services attached to his pets. */
  it('lists provider 1 (Alex)\'s bookings', async () => {
    const res = await request(app)
      .get('/api/bookings?role=provider')
      .set('Cookie', authCookieFor(1));
    assert.equal(res.status, 200);
    // Alex's services have at least 3 bookings in the seed (3, 4, 6)
    assert.ok(res.body.length >= 3);
  });
});


/** Verifies the booking state-machine routes — accept, cancel, and ownership gates. */
describe('PUT /api/bookings/:id/* (state machine)', () => {
  /** Provider accepts a pending booking → status should become "accepted". */
  it('provider can accept a pending booking', async () => {
    // Booking 4 is pending, on Alex's service
    const res = await request(app)
      .put('/api/bookings/4/accept')
      .set('Cookie', authCookieFor(1));
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'accepted');
  });

  /** The customer who made the booking cannot accept it — only the provider can. */
  it('non-provider is blocked from accepting', async () => {
    // Jamie (2) is not the provider of any booking
    const res = await request(app)
      .put('/api/bookings/5/accept')  // Jamie's own booking — but she's the customer not the provider
      .set('Cookie', authCookieFor(2));
    assert.equal(res.status, 403);
  });

  /** Customers should be allowed to cancel their own pending bookings. */
  it('customer can cancel their own pending booking', async () => {
    // Booking 5 is Jamie's pending booking
    const res = await request(app)
      .put('/api/bookings/5/cancel')
      .set('Cookie', authCookieFor(2));
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'cancelled');
  });
});
