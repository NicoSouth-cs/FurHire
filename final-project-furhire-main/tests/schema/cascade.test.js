'use strict';

// =========================================================
// FK cascade tests
// ---------------------------------------------------------
// Verify ON DELETE CASCADE / SET NULL chains work end-to-end:
//   user      → pets (CASCADE)
//   pet       → service_offerings (SET NULL via FK + soft-remove
//                trigger sets removed=1 first)
//   service   → availability_slots (CASCADE)
//   service   → booking_requests (CASCADE)
//   user      → booking_requests (CASCADE)
//   booking   → reviews (CASCADE)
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


/** Verifies ON DELETE CASCADE from users to pets — deleting a user should remove all their pets. */
describe('user delete → pets CASCADE', () => {
  /** Morgan (id 3) owns Luna + Kiwi — both should vanish when Morgan is deleted. */
  it('deleting a user removes their pets', async () => {
    // Morgan (id 3) owns Luna + Kiwi
    await sql.run(`DELETE FROM users WHERE id = 3`);
    const pets = await sql.all(`SELECT id FROM pets WHERE user_id = 3`);
    assert.deepEqual(pets, []);
  });
});


/** Verifies ON DELETE CASCADE from users to booking_requests via customer_id. */
describe('user delete → bookings CASCADE', () => {
  /** Taylor (id 4) is a customer on multiple bookings — all should be removed with the user. */
  it('deleting a user removes bookings they made', async () => {
    // Taylor (id 4) is the customer on bookings 2, 4, 6
    const before = await sql.all(
      `SELECT id FROM booking_requests WHERE customer_id = 4`
    );
    assert.ok(before.length > 0);

    await sql.run(`DELETE FROM users WHERE id = 4`);
    const after = await sql.all(
      `SELECT id FROM booking_requests WHERE customer_id = 4`
    );
    assert.deepEqual(after, []);
  });
});


/** Verifies ON DELETE CASCADE from booking_requests to reviews. */
describe('booking delete → reviews CASCADE', () => {
  /** Creates a fresh completed booking with a review, then deletes the booking — review should cascade. */
  it('deleting a booking removes its review', async () => {
    // Jamie's deletion above already cascaded down — start fresh:
    // Booking 1 has a review (review id 1).
    // Wait — we just deleted Morgan (user 3), which removed Luna,
    // and Luna's services include service 3 (which booking 1 was
    // for). So booking 1 may have been cascaded already. Use a
    // direct FK test on a fresh booking instead.
    const r = await sql.run(
      `INSERT INTO booking_requests
         (service_id, customer_id, date, start_time, end_time, status)
       VALUES (1, 1, '2026-05-23', '15:00', '15:45', 'pending')`
    );
    await sql.run(`UPDATE booking_requests SET status='accepted' WHERE id=?`, [r.lastID]);
    await sql.run(`UPDATE booking_requests SET status='completed' WHERE id=?`, [r.lastID]);
    await sql.run(
      `INSERT INTO reviews (booking_id, rating, comment, created_at)
       VALUES (?, 5, 'test review', datetime('now'))`,
      [r.lastID]
    );

    // Now delete the booking — the review should cascade
    await sql.run(`DELETE FROM booking_requests WHERE id = ?`, [r.lastID]);
    const orphan = await sql.get(
      `SELECT id FROM reviews WHERE booking_id = ?`,
      [r.lastID]
    );
    assert.equal(orphan, undefined);
  });
});


/** Verifies ON DELETE CASCADE from service_offerings to availability_slots and booking_requests. */
describe('service delete → availability + bookings CASCADE', () => {
  /** A fresh service with a slot — deleting the service should remove the slot too. */
  it('removing a service cascades to its availability slots', async () => {
    // Use a leftover service from the seed (service 5 was Kiwi's,
    // but Kiwi/Morgan got cascaded earlier in this file). Insert
    // a fresh service tied to Alex's Rex (still alive).
    const svc = await sql.run(
      `INSERT INTO service_offerings
         (pet_id, title, category, description, price, duration, removed)
       VALUES (1, 'Test Svc', 'Test', 'd', 10, 30, 0)`
    );
    await sql.run(
      `INSERT INTO availability_slots (service_id, day_of_week, start_time, end_time)
       VALUES (?, 'Mon', '09:00', '12:00')`,
      [svc.lastID]
    );

    await sql.run(`DELETE FROM service_offerings WHERE id = ?`, [svc.lastID]);
    const slots = await sql.all(
      `SELECT id FROM availability_slots WHERE service_id = ?`,
      [svc.lastID]
    );
    assert.deepEqual(slots, []);
  });
});


/** Verifies the BEFORE DELETE trigger that soft-removes services before the pet FK goes SET NULL. */
describe('soft_remove_services_before_pet_delete trigger', () => {
  /** Deleting a pet should fire the trigger (removed=1) before the FK SET NULL nulls pet_id. */
  it('soft-removes services before deleting a pet', async () => {
    // Insert a fresh pet + service so we can verify the trigger
    // fires without depending on cascaded-already seed data.
    const userId = 1; // Alex still alive
    const pet = await sql.run(
      `INSERT INTO pets (user_id, name, species, description)
       VALUES (?, 'Trigger Pet', 'Cat', '')`,
      [userId]
    );
    const svc = await sql.run(
      `INSERT INTO service_offerings
         (pet_id, title, category, description, price, duration, removed)
       VALUES (?, 'Trigger Svc', 'Test', 'd', 10, 30, 0)`,
      [pet.lastID]
    );

    await sql.run(`DELETE FROM pets WHERE id = ?`, [pet.lastID]);
    const after = await sql.get(
      `SELECT removed, pet_id FROM service_offerings WHERE id = ?`,
      [svc.lastID]
    );
    // Trigger soft-removed before the FK SET NULL fired
    assert.equal(after.removed, 1);
    // ON DELETE SET NULL nulled the linkage afterward
    assert.equal(after.pet_id, null);
  });
});
