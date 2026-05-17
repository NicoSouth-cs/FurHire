'use strict';

// =========================================================
// Tests for models/bookingModel.js
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildTestEnv, cleanupTestDb, callAsync } = require('../helpers');

const dbPath = buildTestEnv();
const bookingModel = require('../../models/bookingModel');

after(() => cleanupTestDb(dbPath));


// Some seed bookings:
//   id 1 — Luna therapy completed (with review)
//   id 3 — Rex party accepted (future)
//   id 4 — Rex school visit pending (future, Tue 2027-12-28)
//   id 5 — Luna reading buddy pending (future, Sat 2027-12-25)


/** Verifies the enriched single-booking read — the primary data source for booking detail views. */
describe('bookingModel.getJoinedById', () => {
  /** Completed booking 1 should return nested service, pet, and customer objects. */
  it('returns enriched booking with service/pet/customer', async () => {
    const b = await callAsync(cb => bookingModel.getJoinedById(1, cb));
    assert.equal(b.status, 'completed');
    assert.equal(b.service.title, 'Therapy Comfort Visit');
    assert.equal(b.pet.name, 'Luna');
    assert.equal(b.customer.name, 'Jamie Lee');
  });

  /** Non-existent booking IDs should return null. */
  it('returns null for unknown id', async () => {
    const b = await callAsync(cb => bookingModel.getJoinedById(999, cb));
    assert.equal(b, null);
  });
});


/** Verifies booking creation — date/time validation, availability check, and slot uniqueness. */
describe('bookingModel.create', () => {
  /** A valid Saturday slot on service 1 should create a pending booking. */
  it('inserts a valid future booking', async () => {
    // Service 1 (Rex Birthday Party) is Sat 10:00-17:00
    // 2026-05-23 is a Saturday
    const b = await callAsync(cb =>
      bookingModel.create(1, 2, '2026-05-23', '10:00', '11:00', cb)
    );
    assert.equal(b.status, 'pending');
    assert.equal(b.service.title, 'Birthday Party Trick Show');
  });

  /** Non-ISO date formats should be caught by validateIsoDate before hitting the DB. */
  it('rejects bad ISO date format', async () => {
    await assert.rejects(
      callAsync(cb => bookingModel.create(1, 2, 'May 12', '10:00', '11:00', cb)),
      /YYYY-MM-DD/
    );
  });

  /** Backwards time ranges should be rejected at the model layer. */
  it('rejects when endTime <= startTime', async () => {
    await assert.rejects(
      callAsync(cb => bookingModel.create(1, 2, '2026-05-23', '11:00', '10:00', cb)),
      /End time must be after start time/
    );
  });

  /** The idx_unique_active_booking_slot partial index blocks duplicate active bookings on the same slot. */
  it('rejects when slot already has an active booking', async () => {
    // Booking 3 (id=3) is accepted at 2027-12-25 14:00-14:45 for service 1.
    // Try to insert another active booking at the exact same slot.
    await assert.rejects(
      callAsync(cb =>
        bookingModel.create(1, 4, '2027-12-25', '14:00', '14:45', cb)
      ),
      /already booked/
    );
  });
});


/** Verifies customer-perspective booking list — the "My Bookings" page data source. */
describe('bookingModel.getByCustomerId', () => {
  /** Jamie (id 2) has seed bookings 1, 3, 5, 7 — assert containment since earlier tests may add more. */
  it('returns Jamie\'s bookings (customer 2)', async () => {
    const list = await callAsync(cb => bookingModel.getByCustomerId(2, cb));
    const ids = new Set(list.map(b => b.id));
    // Jamie is the customer on seed bookings 1, 3, 5, 7. Other tests
    // in this file may have inserted additional bookings for Jamie,
    // so we assert containment rather than exact equality.
    for (const id of [1, 3, 5, 7]) {
      assert.ok(ids.has(id), `expected booking ${id} in Jamie's list`);
    }
  });

  /** Pagination should cap the result count when limit is provided. */
  it('respects pagination', async () => {
    const list = await callAsync(cb =>
      bookingModel.getByCustomerId(2, { limit: 2 }, cb)
    );
    assert.equal(list.length, 2);
  });
});


/** Verifies provider-perspective booking list — resolves through the service→pet→owner chain. */
describe('bookingModel.getByProviderId', () => {
  /** Alex (id 1) owns Rex, whose services have bookings 3, 4, 6 in the seed. */
  it('returns bookings whose service\'s pet belongs to provider', async () => {
    // Provider 1 (Alex) owns Rex (id 1) which has services 1, 2, 6.
    // Seed bookings on those: 3, 4, 6. Earlier tests may have added
    // more — assert containment.
    const list = await callAsync(cb => bookingModel.getByProviderId(1, cb));
    const ids = new Set(list.map(b => b.id));
    for (const id of [3, 4, 6]) {
      assert.ok(ids.has(id), `expected booking ${id} in provider 1 list`);
    }
  });
});


/** Verifies the booking state machine — legal transitions and the trigger-enforced constraints. */
describe('bookingModel.updateStatus', () => {
  /** pending → accepted is a legal transition for provider approval. */
  it('transitions pending → accepted', async () => {
    // Booking 4 starts as pending
    const b = await callAsync(cb => bookingModel.updateStatus(4, 'accepted', cb));
    assert.equal(b.status, 'accepted');
  });

  /** Typos like "declied" should be caught by validateBookingStatus before the DB update. */
  it('rejects bogus status strings', async () => {
    await assert.rejects(
      callAsync(cb => bookingModel.updateStatus(4, 'declied', cb)),
      /Must be one of/
    );
  });

  /** cancelled → completed violates the state machine — the schema trigger should ABORT. */
  it('rejects illegal transitions via the trigger', async () => {
    // Booking 7 is already cancelled. cancelled → completed is illegal.
    await assert.rejects(
      callAsync(cb => bookingModel.updateStatus(7, 'completed', cb))
    );
  });
});
