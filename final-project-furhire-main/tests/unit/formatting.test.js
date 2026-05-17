'use strict';

// =========================================================
// Unit tests for the model row→object formatters
// ---------------------------------------------------------
// Pure-function tests against rowToX() — no DB needed because
// we synthesize raw "row" objects in-test.
// ---------------------------------------------------------
// IMPORTANT: this file does NOT require ../helpers, because the
// formatters don't touch the database. We require the model
// modules directly. They're plain object literals so importing
// is harmless — no DB connection is opened until a method
// that uses one is called.
// =========================================================

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Set a placeholder DB path so models/db.js doesn't open the
// real production DB at require time. We never run a query
// here, but db.js opens a handle when imported.
process.env.FURHIRE_DB_PATH = require('os').tmpdir() +
  `/furhire-fmt-test-${process.pid}.db`;

const userModel         = require('../../models/userModel');
const petModel          = require('../../models/petModel');
const serviceModel      = require('../../models/serviceModel');
const availabilityModel = require('../../models/availabilityModel');
const bookingModel      = require('../../models/bookingModel');
const reviewModel       = require('../../models/reviewModel');


/** Verifies rowToUser maps DB column names to camelCase and coerces integer flags to booleans. */
describe('userModel.rowToUser', () => {
  /** Seed-shaped row should emerge with camelCase keys and true/false instead of 1/0. */
  it('maps snake_case to camelCase + coerces booleans', () => {
    const row = {
      id: 1, google_id: 'g-1', name: 'Alex', email: 'a@x.com',
      suspended: 1, created_at: '2026-04-01T09:00:00Z', is_admin: 0
    };
    assert.deepEqual(userModel.rowToUser(row), {
      id: 1, googleId: 'g-1', name: 'Alex', email: 'a@x.com',
      suspended: true, createdAt: '2026-04-01T09:00:00Z', isAdmin: false
    });
  });

  /** Null input is a common edge case from LEFT JOIN misses — formatter should pass it through. */
  it('returns null for null input', () => {
    assert.equal(userModel.rowToUser(null), null);
  });
});


/** Covers rowToPet, normalizeSpecies, and normalizeVacation — the three pet-formatting helpers. */
describe('petModel formatters', () => {
  /** vacation_mode=1 should become vacationMode:true; empty description preserved as-is. */
  it('rowToPet coerces vacation_mode to boolean and defaults description', () => {
    const row = {
      id: 1, user_id: 2, name: 'Rex', species: 'Dog',
      description: '', vacation_mode: 1, vacation_until: '2026-12-31'
    };
    assert.deepEqual(petModel.rowToPet(row), {
      id: 1, userId: 2, name: 'Rex', species: 'Dog',
      description: '', vacationMode: true, vacationUntil: '2026-12-31'
    });
  });

  /** Null-safety guard — same LEFT JOIN miss pattern as userModel. */
  it('rowToPet returns null for null', () => {
    assert.equal(petModel.rowToPet(null), null);
  });

  /** Species should be title-cased and trimmed so "  DOG  " and "dog" both become "Dog". */
  it('normalizeSpecies title-cases and dedupes', () => {
    assert.equal(petModel.normalizeSpecies('dog'), 'Dog');
    assert.equal(petModel.normalizeSpecies('  DOG  '), 'Dog');
    assert.equal(petModel.normalizeSpecies('maine coon'), 'Maine Coon');
  });

  /** Null species (e.g. from a partially-filled form) should fall back to empty string. */
  it('normalizeSpecies handles null', () => {
    assert.equal(petModel.normalizeSpecies(null), '');
  });

  /** When vacation mode is off, any lingering date should be cleared to prevent stale banners. */
  it('normalizeVacation forces vacationUntil to null when mode is off', () => {
    assert.deepEqual(
      petModel.normalizeVacation(false, '2026-12-31'),
      { vacationMode: false, vacationUntil: null }
    );
  });

  /** Active vacation should keep the end date intact (trimmed). */
  it('normalizeVacation preserves date when mode is on', () => {
    assert.deepEqual(
      petModel.normalizeVacation(true, ' 2026-12-31 '),
      { vacationMode: true, vacationUntil: '2026-12-31' }
    );
  });
});


/** Covers normalizeCategory and rowToService — the service-layer formatting pipeline. */
describe('serviceModel formatters', () => {
  /** Category normalization follows the same title-case pattern as species. */
  it('normalizeCategory title-cases', () => {
    assert.equal(serviceModel.normalizeCategory('entertainment'), 'Entertainment');
    assert.equal(serviceModel.normalizeCategory('  in-home visit '), 'In-home Visit');
  });

  /** The JOIN row should be decomposed into nested pet/provider objects with review stats cast to numbers. */
  it('rowToService nests pet + provider + casts review aggregates', () => {
    const row = {
      id: 5, pet_id: 3, title: 'Meet & Greet', category: 'Entertainment',
      description: 'desc', price: 50, duration: 30, removed: 0,
      pet_name: 'Kiwi', pet_species: 'Parrot', pet_description: 'desc',
      pet_vacation_mode: 1, pet_vacation_until: '2026-12-31',
      provider_id: 3, provider_name: 'Morgan',
      review_count: 1, avg_rating: 4
    };
    const out = serviceModel.rowToService(row);
    assert.equal(out.id, 5);
    assert.equal(out.removed, false);
    assert.deepEqual(out.pet, {
      id: 3, name: 'Kiwi', species: 'Parrot', description: 'desc',
      vacationMode: true, vacationUntil: '2026-12-31'
    });
    assert.deepEqual(out.provider, { id: 3, name: 'Morgan' });
    assert.equal(out.reviewCount, 1);
    assert.equal(out.avgRating, 4);
  });

  /** Soft-removed services may have pet_id=NULL (SET NULL FK) — nested objects should be null, not partial. */
  it('rowToService returns null pet when pet_id is missing', () => {
    const row = {
      id: 1, pet_id: null, title: 't', category: 'c', description: 'd',
      price: 1, duration: 1, removed: 0,
      provider_id: null, review_count: 0, avg_rating: null
    };
    const out = serviceModel.rowToService(row);
    assert.equal(out.pet, null);
    assert.equal(out.provider, null);
    assert.equal(out.avgRating, null);
  });
});


/** Verifies rowToSlot mapping and getDayOfWeek date-to-abbreviation helper. */
describe('availabilityModel formatters', () => {
  /** Column names should be camelCased in the output shape. */
  it('rowToSlot maps correctly', () => {
    const row = {
      id: 1, service_id: 2, day_of_week: 'Sat',
      start_time: '10:00', end_time: '17:00'
    };
    assert.deepEqual(availabilityModel.rowToSlot(row), {
      id: 1, serviceId: 2, dayOfWeek: 'Sat',
      startTime: '10:00', endTime: '17:00'
    });
  });

  /** Verifies known calendar dates produce the correct 3-letter abbreviation (Tue, Sat, etc.). */
  it('getDayOfWeek maps known dates', () => {
    // 2026-05-12 is a Tuesday
    assert.equal(availabilityModel.getDayOfWeek('2026-05-12'), 'Tue');
    // 2026-05-16 is a Saturday
    assert.equal(availabilityModel.getDayOfWeek('2026-05-16'), 'Sat');
  });

  /** Garbage input should return null rather than a misleading day name. */
  it('getDayOfWeek returns null for malformed input', () => {
    assert.equal(availabilityModel.getDayOfWeek('not-a-date'), null);
  });
});


/** Verifies rowToBooking decomposes the wide JOIN row into nested service/pet/customer objects. */
describe('bookingModel.rowToBooking', () => {
  /** A fully-populated JOIN row should produce the correct nested shape with all fields. */
  it('builds the nested service/pet/customer shape', () => {
    const row = {
      id: 1, service_id: 3, customer_id: 2, date: '2026-04-06',
      start_time: '10:00', end_time: '11:00', status: 'completed',
      created_at: '2026-04-01T08:00:00Z',
      service_title: 'Therapy', service_category: 'Comfort',
      service_price: 40, service_duration: 60,
      pet_id: 2, pet_name: 'Luna', pet_species: 'Dog',
      customer_name: 'Jamie'
    };
    const out = bookingModel.rowToBooking(row);
    assert.equal(out.status, 'completed');
    assert.deepEqual(out.service, {
      id: 3, title: 'Therapy', category: 'Comfort', price: 40, duration: 60
    });
    assert.deepEqual(out.pet, { id: 2, name: 'Luna', species: 'Dog' });
    assert.deepEqual(out.customer, { id: 2, name: 'Jamie' });
  });

  /** Cancelled bookings may outlive their service/pet — null FKs should produce null nested objects. */
  it('handles dangling refs (service or pet deleted)', () => {
    const row = {
      id: 1, service_id: null, customer_id: 2, date: '2026-04-06',
      start_time: '10:00', end_time: '11:00', status: 'cancelled',
      pet_id: null, customer_name: 'Jamie'
    };
    const out = bookingModel.rowToBooking(row);
    assert.equal(out.service, null);
    assert.equal(out.pet, null);
    assert.deepEqual(out.customer, { id: 2, name: 'Jamie' });
  });
});


/** Verifies rowToReview camelCases keys and normalizes null comment to empty string. */
describe('reviewModel.rowToReview', () => {
  /** A null comment column (allowed by schema) should become an empty string in the API shape. */
  it('coerces missing comment to empty string', () => {
    const row = {
      id: 1, booking_id: 1, rating: 5, comment: null,
      created_at: '2026-04-12T09:00:00Z'
    };
    assert.deepEqual(reviewModel.rowToReview(row), {
      id: 1, bookingId: 1, rating: 5, comment: '',
      createdAt: '2026-04-12T09:00:00Z'
    });
  });
});
