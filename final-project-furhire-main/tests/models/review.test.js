'use strict';

// =========================================================
// Tests for models/reviewModel.js
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildTestEnv, cleanupTestDb, callAsync } = require('../helpers');

const dbPath = buildTestEnv();
const reviewModel = require('../../models/reviewModel');

after(() => cleanupTestDb(dbPath));


/** Verifies single-review lookup by booking — used on the booking detail page. */
describe('reviewModel.getByBookingId', () => {
  /** Booking 1 has a seeded 5-star review on Luna's therapy visit. */
  it('returns the seeded review on booking 1', async () => {
    const r = await callAsync(cb => reviewModel.getByBookingId(1, cb));
    assert.equal(r.rating, 5);
    assert.match(r.comment, /Luna was wonderfully calm/);
  });

  /** Bookings without reviews should return null, not an empty object. */
  it('returns null for unreviewed bookings', async () => {
    const r = await callAsync(cb => reviewModel.getByBookingId(3, cb));
    assert.equal(r, null);
  });
});


/** Verifies review listing per service — feeds the review section on the service detail page. */
describe('reviewModel.getByServiceId', () => {
  /** Service 3 (Luna therapy) has exactly one 5-star review in the seed. */
  it('returns reviews for service 3 (Luna therapy, 1 review)', async () => {
    const list = await callAsync(cb => reviewModel.getByServiceId(3, cb));
    assert.equal(list.length, 1);
    assert.equal(list[0].rating, 5);
  });

  /** Services with no reviews should return an empty array. */
  it('returns empty for services with no reviews', async () => {
    const list = await callAsync(cb => reviewModel.getByServiceId(1, cb));
    assert.deepEqual(list, []);
  });

  /** Pagination should cap the result count when limit is provided. */
  it('respects pagination', async () => {
    const list = await callAsync(cb =>
      reviewModel.getByServiceId(3, { limit: 1 }, cb)
    );
    assert.equal(list.length, 1);
  });
});


/** Verifies review creation — rating bounds, comment validation, trigger gates, and uniqueness. */
describe('reviewModel.create', () => {
  /** Rating 0 is below the minimum (1) — should be caught by validateIntegerInRange. */
  it('rejects rating below 1', async () => {
    await assert.rejects(
      callAsync(cb => reviewModel.create(1, 0, 'Great', cb)),
      /between 1 and 5/
    );
  });

  /** Rating 6 is above the maximum (5) — should be caught by validateIntegerInRange. */
  it('rejects rating above 5', async () => {
    await assert.rejects(
      callAsync(cb => reviewModel.create(1, 6, 'Great', cb)),
      /between 1 and 5/
    );
  });

  /** Review comments are required — empty strings should fail. */
  it('rejects empty comment', async () => {
    await assert.rejects(
      callAsync(cb => reviewModel.create(1, 5, '', cb)),
      /Comment is required/
    );
  });

  /** Comments exceeding LIMITS.REVIEW_COMMENT should be caught. */
  it('rejects too-long comment', async () => {
    await assert.rejects(
      callAsync(cb => reviewModel.create(1, 5, 'x'.repeat(1001), cb)),
      /Comment must be 1000 characters or fewer/
    );
  });

  /** The validate_review_insert trigger only allows reviews on completed bookings. */
  it('rejects when booking is not completed (trigger)', async () => {
    // Booking 4 is pending after seed. Reviews require status=completed.
    await assert.rejects(
      callAsync(cb => reviewModel.create(4, 5, 'Should fail', cb)),
      /completed bookings/
    );
  });

  /** The UNIQUE constraint on booking_id prevents double-reviewing. */
  it('rejects duplicate review on same booking (UNIQUE)', async () => {
    // Booking 1 already has review id 1 in the seed.
    await assert.rejects(
      callAsync(cb => reviewModel.create(1, 4, 'Again?', cb))
    );
  });

  /** End-to-end happy path: create a booking, drive it to completed, then review it. */
  it('creates a review on a fresh completed booking (happy path)', async () => {
    // Spin up a brand-new booking, drive it to completed, then
    // review it. Verifies the post-create refresh path through
    // rowToReview which the rejection-only tests above don't hit.
    const sqlite3 = require('sqlite3');
    const db = new sqlite3.Database(dbPath);
    const run = (sql, params = []) => new Promise((resolve, reject) => {
      db.run(sql, params, function (err) {
        if (err) return reject(err);
        resolve({ lastID: this.lastID });
      });
    });

    // Service 4 (Luna reading buddy) is bookable Sat 10:00-13:00.
    // 2026-05-30 is a Saturday (and far past any seed booking).
    const ins = await run(
      `INSERT INTO booking_requests
         (service_id, customer_id, date, start_time, end_time, status)
       VALUES (4, 4, '2026-05-30', '11:00', '11:30', 'pending')`
    );
    await run(`UPDATE booking_requests SET status='accepted' WHERE id=?`, [ins.lastID]);
    await run(`UPDATE booking_requests SET status='completed' WHERE id=?`, [ins.lastID]);
    db.close();

    const review = await callAsync(cb =>
      reviewModel.create(ins.lastID, 4, 'Lovely time, very calm', cb)
    );
    assert.equal(review.bookingId, ins.lastID);
    assert.equal(review.rating, 4);
    assert.equal(review.comment, 'Lovely time, very calm');
    assert.ok(review.createdAt, 'createdAt should be populated');
  });
});
