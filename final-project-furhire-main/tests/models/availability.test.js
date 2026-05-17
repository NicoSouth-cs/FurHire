'use strict';

// =========================================================
// Tests for models/availabilityModel.js
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildTestEnv, cleanupTestDb, callAsync } = require('../helpers');

const dbPath = buildTestEnv();
const availabilityModel = require('../../models/availabilityModel');

after(() => cleanupTestDb(dbPath));


/** Verifies slot listing per service — used on the service detail page and booking form. */
describe('availabilityModel.getByServiceId', () => {
  /** Service 1 (Rex Birthday) has Sat + Sun slots in the seed. */
  it('returns slots for a service', async () => {
    // Service 1 (Rex Birthday) has 2 slots in the seed
    const slots = await callAsync(cb => availabilityModel.getByServiceId(1, cb));
    assert.equal(slots.length, 2);
    assert.deepEqual(slots.map(s => s.dayOfWeek).sort(), ['Sat', 'Sun']);
  });

  /** Non-existent or slot-less services should return an empty array, not null. */
  it('returns empty for service with no slots', async () => {
    const slots = await callAsync(cb => availabilityModel.getByServiceId(999, cb));
    assert.deepEqual(slots, []);
  });

  /** Pagination should cap the result count when limit is provided. */
  it('respects pagination', async () => {
    const slots = await callAsync(cb =>
      availabilityModel.getByServiceId(1, { limit: 1 }, cb)
    );
    assert.equal(slots.length, 1);
  });
});


/** Verifies slot creation — including schema CHECK constraints on day and time ordering. */
describe('availabilityModel.create', () => {
  /** Happy path: a new Monday slot should be inserted and returned with camelCase fields. */
  it('inserts and returns enriched row', async () => {
    const slot = await callAsync(cb =>
      availabilityModel.create(1, 'Mon', '09:00', '12:00', cb)
    );
    assert.equal(slot.dayOfWeek, 'Mon');
    assert.equal(slot.startTime, '09:00');
  });

  /** The schema CHECK constraint only allows Mon–Sun — invented days should ABORT. */
  it('rejects via schema CHECK on bad day_of_week', async () => {
    await assert.rejects(
      callAsync(cb => availabilityModel.create(1, 'Funday', '09:00', '12:00', cb))
    );
  });

  /** End time must be after start time — the schema CHECK constraint enforces this. */
  it('rejects via schema CHECK when end <= start', async () => {
    await assert.rejects(
      callAsync(cb => availabilityModel.create(1, 'Mon', '12:00', '09:00', cb))
    );
  });
});


/** Verifies slot deletion — the row should be fully removed. */
describe('availabilityModel.delete', () => {
  /** Successful delete returns the deleted ID; subsequent getById returns null. */
  it('returns { id } and removes the slot', async () => {
    // Slot 1 (Sat 10:00-17:00 for service 1)
    const result = await callAsync(cb => availabilityModel.delete(1, cb));
    assert.deepEqual(result, { id: 1 });
    const got = await callAsync(cb => availabilityModel.getById(1, cb));
    assert.equal(got, null);
  });
});


/** Verifies the booking-time availability check — matches day-of-week and time range. */
describe('availabilityModel.isTimeAvailable', () => {
  /** A Monday request within the Monday 09:00–12:00 window should be accepted. */
  it('accepts a time inside an availability window', async () => {
    // Service 3 (Luna Therapy) is Mon 09:00-12:00
    const ok = await callAsync(cb =>
      availabilityModel.isTimeAvailable(3, '2026-05-18', '10:00', '11:00', cb)
    );
    assert.equal(ok, true);
  });

  /** A time entirely outside any slot window should be rejected. */
  it('rejects a time outside the window', async () => {
    const ok = await callAsync(cb =>
      availabilityModel.isTimeAvailable(3, '2026-05-18', '14:00', '15:00', cb)
    );
    assert.equal(ok, false);
  });

  /** Right time but wrong day — the day-of-week must match a configured slot. */
  it('rejects when day-of-week doesn\'t match', async () => {
    // Service 3 has Mon + Wed slots; ask for a Tuesday
    const ok = await callAsync(cb =>
      availabilityModel.isTimeAvailable(3, '2026-05-19', '10:00', '11:00', cb)
    );
    assert.equal(ok, false);
  });
});
