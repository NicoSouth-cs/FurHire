'use strict';

// =========================================================
// Schema-level trigger tests
// ---------------------------------------------------------
// Direct sqlite3 queries (no models) — verify the schema
// triggers ABORT on the inputs they're supposed to reject and
// pass through legitimate ones.
// =========================================================

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3');

const { buildTestEnv, cleanupTestDb, promisifyDb } = require('../helpers');

const dbPath = buildTestEnv();
const db = new sqlite3.Database(dbPath);
const sql = promisifyDb(db);

before(async () => {
  await sql.run('PRAGMA foreign_keys = ON');
});

after(() => {
  db.close();
  cleanupTestDb(dbPath);
});


/** Verifies the BEFORE INSERT trigger on booking_requests — initial status, time ordering, service state, and availability. */
describe('validate_booking_request_insert trigger', () => {
  /** New bookings must start as "pending" — inserting with any other status should ABORT. */
  it('rejects an insert with status != pending', async () => {
    await assert.rejects(
      sql.run(
        `INSERT INTO booking_requests
           (service_id, customer_id, date, start_time, end_time, status)
         VALUES (1, 2, '2026-05-23', '10:00', '11:00', 'accepted')`
      ),
      /must start as pending/i
    );
  });

  /** Backwards time ranges should be caught by the trigger before hitting the table. */
  it('rejects when end_time <= start_time', async () => {
    await assert.rejects(
      sql.run(
        `INSERT INTO booking_requests
           (service_id, customer_id, date, start_time, end_time, status)
         VALUES (1, 2, '2026-05-23', '11:00', '10:00', 'pending')`
      ),
      /End time must be after start time/i
    );
  });

  /** Booking a soft-removed service should fail — the trigger checks removed=0. */
  it('rejects when service is soft-removed', async () => {
    // Service 6 has removed=1 in the seed
    await assert.rejects(
      sql.run(
        `INSERT INTO booking_requests
           (service_id, customer_id, date, start_time, end_time, status)
         VALUES (6, 2, '2026-05-23', '10:00', '11:00', 'pending')`
      ),
      /Service not found/i
    );
  });

  /** The trigger verifies the requested time falls within the service's availability slots. */
  it('rejects when time falls outside availability', async () => {
    // Service 1 (Rex) is bookable Sat 10:00-17:00 + Sun 12:00-17:00.
    // Try a Saturday at 8 am — outside window.
    await assert.rejects(
      sql.run(
        `INSERT INTO booking_requests
           (service_id, customer_id, date, start_time, end_time, status)
         VALUES (1, 2, '2026-05-23', '08:00', '09:00', 'pending')`
      ),
      /availability/i
    );
  });

  /** A well-formed pending booking within availability should pass all trigger checks. */
  it('accepts a valid pending booking', async () => {
    // Use a totally fresh slot to avoid colliding with any prior
    // test inserts in this file. Service 5 (Kiwi) on Friday 16:30.
    // BUT Kiwi is on vacation — that's enforced at the API layer,
    // not the trigger, so this insert succeeds.
    const result = await sql.run(
      `INSERT INTO booking_requests
         (service_id, customer_id, date, start_time, end_time, status)
       VALUES (5, 2, '2026-05-22', '16:30', '17:00', 'pending')`
    );
    assert.ok(result.lastID > 0);
  });
});


/** Verifies the BEFORE UPDATE trigger that enforces the booking state machine transitions. */
describe('validate_booking_status_update trigger', () => {
  let bookingId;

  before(async () => {
    // Create a fresh pending booking we can mutate. Pick a slot
    // that's NOT already in the seed: service 2 (Rex school
    // visit) on 2026-05-19 (a Tuesday) at 12:00 — well clear of
    // booking 4's 10:00 slot.
    const r = await sql.run(
      `INSERT INTO booking_requests
         (service_id, customer_id, date, start_time, end_time, status)
       VALUES (2, 4, '2026-05-19', '12:00', '12:30', 'pending')`
    );
    bookingId = r.lastID;
  });

  /** pending → accepted is a legal provider-approval transition. */
  it('allows pending → accepted', async () => {
    await sql.run(
      `UPDATE booking_requests SET status = 'accepted' WHERE id = ?`,
      [bookingId]
    );
    const row = await sql.get(
      `SELECT status FROM booking_requests WHERE id = ?`,
      [bookingId]
    );
    assert.equal(row.status, 'accepted');
  });

  /** accepted → completed is a legal service-fulfillment transition. */
  it('allows accepted → completed', async () => {
    await sql.run(
      `UPDATE booking_requests SET status = 'completed' WHERE id = ?`,
      [bookingId]
    );
    const row = await sql.get(
      `SELECT status FROM booking_requests WHERE id = ?`,
      [bookingId]
    );
    assert.equal(row.status, 'completed');
  });

  /** completed → cancelled is an illegal transition — the trigger should ABORT. */
  it('rejects completed → cancelled (illegal)', async () => {
    await assert.rejects(
      sql.run(
        `UPDATE booking_requests SET status = 'cancelled' WHERE id = ?`,
        [bookingId]
      ),
      /Invalid booking status transition/i
    );
  });

  /** Setting the same status again is a no-op — the trigger should allow it. */
  it('allows the same-status no-op update', async () => {
    // SET status = 'completed' WHERE status is already completed → no-op.
    await sql.run(
      `UPDATE booking_requests SET status = 'completed' WHERE id = ?`,
      [bookingId]
    );
  });
});


/** Verifies the BEFORE INSERT trigger on reviews — only completed bookings can be reviewed. */
describe('validate_review_insert trigger', () => {
  /** Booking 4 is pending — the trigger should ABORT the review insert. */
  it('rejects review on a pending booking', async () => {
    await assert.rejects(
      sql.run(
        `INSERT INTO reviews (booking_id, rating, comment, created_at)
         VALUES (4, 5, 'too soon', datetime('now'))`
      ),
      /completed bookings/i
    );
  });
});


/** Verifies the partial UNIQUE index that prevents duplicate active bookings on the same slot. */
describe('idx_unique_active_booking_slot', () => {
  /** Booking 4 holds the slot pending — a second pending insert on the same slot should fail. */
  it('blocks a second pending booking for the same slot', async () => {
    // Booking 4 in seed: service 2, 2027-12-28 10:00-10:30, pending
    await assert.rejects(
      sql.run(
        `INSERT INTO booking_requests
           (service_id, customer_id, date, start_time, end_time, status)
         VALUES (2, 4, '2027-12-28', '10:00', '10:30', 'pending')`
      ),
      /UNIQUE constraint/i
    );
  });

  /** Cancelled bookings don't count toward the uniqueness constraint — multiple cancelled rows are fine. */
  it('allows a second cancelled booking for the same slot', async () => {
    // Two cancelled rows on the same slot is fine (audit trail).
    const r = await sql.run(
      `INSERT INTO booking_requests
         (service_id, customer_id, date, start_time, end_time, status)
       VALUES (2, 4, '2027-12-28', '11:00', '11:30', 'pending')`
    );
    await sql.run(
      `UPDATE booking_requests SET status = 'cancelled' WHERE id = ?`,
      [r.lastID]
    );
    const r2 = await sql.run(
      `INSERT INTO booking_requests
         (service_id, customer_id, date, start_time, end_time, status)
       VALUES (2, 4, '2027-12-28', '11:00', '11:30', 'pending')`
    );
    await sql.run(
      `UPDATE booking_requests SET status = 'cancelled' WHERE id = ?`,
      [r2.lastID]
    );
    // Both rows now exist with status 'cancelled'.
    const rows = await sql.all(
      `SELECT id FROM booking_requests
        WHERE service_id = 2 AND date = '2027-12-28'
          AND start_time = '11:00' AND status = 'cancelled'`
    );
    assert.ok(rows.length >= 2);
  });
});
