'use strict';

// =========================================================
// Unit tests for models/_validation.js
// ---------------------------------------------------------
// Pure-function tests, no DB or HTTP — fastest tier of the
// suite. Every helper exercised with at least one valid and
// one invalid input.
// =========================================================

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  LIMITS,
  BOOKING_STATUS_TRANSITIONS,
  validateString,
  validatePositiveNumber,
  validateIntegerInRange,
  validateIsoDate,
  validateFutureIsoDate,
  validateBookingStatus,
  validateEmail
} = require('../../models/_validation');


/** Verifies the general-purpose string validator used by every model's create/update path. */
describe('validateString', () => {
  /** A value within the max length should pass with no error. */
  it('accepts a normal value', () => {
    assert.equal(validateString('Alex', 'Name', 80), null);
  });

  /** Required fields must reject empty strings with a user-facing error message. */
  it('rejects empty when required', () => {
    const err = validateString('', 'Name', 80);
    assert.ok(err);
    assert.match(err.message, /Name is required/);
  });

  /** Optional fields (e.g. pet description) should pass even when blank. */
  it('accepts empty when optional', () => {
    assert.equal(validateString('', 'Description', 80, false), null);
  });

  /** Values exceeding the column's max length should be caught before hitting the DB. */
  it('rejects values longer than max', () => {
    const err = validateString('x'.repeat(81), 'Name', 80);
    assert.match(err.message, /Name must be 80 characters or fewer/);
  });

  /** Whitespace-padded input should be trimmed first so users don't hit surprise length errors. */
  it('trims before length-checking', () => {
    // 80 chars + leading/trailing whitespace should pass
    const padded = '   ' + 'x'.repeat(80) + '   ';
    assert.equal(validateString(padded, 'Name', 80), null);
  });

  /** Null/undefined from missing form fields should be treated as empty (required → error). */
  it('handles null / undefined inputs', () => {
    assert.match(validateString(null, 'Name', 80).message, /required/);
    assert.match(validateString(undefined, 'Name', 80).message, /required/);
  });
});


/** Verifies the positive-number validator used for price and duration fields. */
describe('validatePositiveNumber', () => {
  /** Normal positive values should pass. */
  it('accepts a positive number', () => {
    assert.equal(validatePositiveNumber(25, 'Price'), null);
  });

  /** Form data arrives as strings — numeric strings should coerce and pass. */
  it('accepts a positive numeric string', () => {
    assert.equal(validatePositiveNumber('25.50', 'Price'), null);
  });

  /** Zero is not a valid price or duration. */
  it('rejects zero', () => {
    assert.match(validatePositiveNumber(0, 'Price').message, /positive/);
  });

  /** Negative values are always invalid for price/duration. */
  it('rejects negatives', () => {
    assert.match(validatePositiveNumber(-1, 'Price').message, /positive/);
  });

  /** Non-numeric strings like "abc" should be caught, not silently pass as NaN. */
  it('rejects NaN-coerced inputs', () => {
    assert.match(validatePositiveNumber('abc', 'Price').message, /positive/);
  });
});


/** Verifies the bounded-integer validator used for review ratings (1–5). */
describe('validateIntegerInRange', () => {
  /** A mid-range value should pass. */
  it('accepts an in-range integer', () => {
    assert.equal(validateIntegerInRange(3, 'Rating', 1, 5), null);
  });

  /** Both min and max boundaries (1 and 5) are inclusive. */
  it('accepts boundary values', () => {
    assert.equal(validateIntegerInRange(1, 'Rating', 1, 5), null);
    assert.equal(validateIntegerInRange(5, 'Rating', 1, 5), null);
  });

  /** Values below the minimum should produce a range-specific error message. */
  it('rejects below min', () => {
    assert.match(validateIntegerInRange(0, 'Rating', 1, 5).message, /between 1 and 5/);
  });

  /** Values above the maximum should be caught. */
  it('rejects above max', () => {
    assert.match(validateIntegerInRange(6, 'Rating', 1, 5).message, /between 1 and 5/);
  });

  /** Floats and non-numeric strings should be rejected — ratings must be whole numbers. */
  it('rejects non-integers', () => {
    assert.match(validateIntegerInRange(3.5, 'Rating', 1, 5).message, /integer/);
    assert.match(validateIntegerInRange('hi', 'Rating', 1, 5).message, /integer/);
  });
});


/** Verifies ISO date format validation — used for booking dates and vacation-until fields. */
describe('validateIsoDate', () => {
  /** A well-formed YYYY-MM-DD string for a real calendar date should pass. */
  it('accepts a real date', () => {
    assert.equal(validateIsoDate('2026-05-12', 'Date'), null);
  });

  /** Human-readable formats like "May 12 2026" must be rejected — only YYYY-MM-DD is valid. */
  it('rejects malformed input', () => {
    assert.match(validateIsoDate('May 12 2026', 'Date').message, /YYYY-MM-DD/);
  });

  /** Syntactically valid but impossible dates like Feb 30 must be caught. */
  it('rejects fake calendar dates', () => {
    assert.match(validateIsoDate('2026-02-30', 'Date').message, /real calendar date/);
  });

  /** Optional date fields (vacationUntil) should accept null or empty. */
  it('accepts empty when optional', () => {
    assert.equal(validateIsoDate(null, 'Date'), null);
    assert.equal(validateIsoDate('', 'Date'), null);
  });

  /** Required date fields (booking date) must reject empty values. */
  it('rejects empty when required', () => {
    assert.match(validateIsoDate('', 'Date', true).message, /required/);
  });
});


/** Verifies future-date validation — bookings can't be made in the past. */
describe('validateFutureIsoDate', () => {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  /** Today is valid — same-day bookings are allowed. */
  it('accepts today', () => {
    assert.equal(validateFutureIsoDate(today, 'Vacation'), null);
  });

  /** Future dates should always pass. */
  it('accepts tomorrow', () => {
    assert.equal(validateFutureIsoDate(tomorrow, 'Vacation'), null);
  });

  /** Past dates must be rejected to prevent backdating. */
  it('rejects yesterday', () => {
    assert.match(
      validateFutureIsoDate('1999-01-01', 'Vacation').message,
      /today or later/
    );
  });

  /** Format validation runs before the future check — garbage input fails on format. */
  it('rejects malformed input', () => {
    assert.match(
      validateFutureIsoDate('not-a-date', 'Vacation').message,
      /YYYY-MM-DD/
    );
  });
});


/** Verifies status validation against the allowed transition targets (accepted, declined, completed, cancelled). */
describe('validateBookingStatus', () => {
  /** All four legal transition targets should pass individually. */
  it('accepts each of the 4 valid transition targets', () => {
    for (const status of BOOKING_STATUS_TRANSITIONS) {
      assert.equal(validateBookingStatus(status), null, `expected ${status} valid`);
    }
  });

  /** "pending" is the initial state, not a valid transition target — reject it. */
  it('rejects "pending" — not a transition target', () => {
    assert.match(validateBookingStatus('pending').message, /Must be one of/);
  });

  /** Common typos like "declied" should produce a clear error listing the valid values. */
  it('rejects typos', () => {
    assert.match(validateBookingStatus('declied').message, /Must be one of/);
  });

  /** Missing or undefined status should be caught, not silently coerced. */
  it('rejects non-string input', () => {
    assert.match(validateBookingStatus(undefined).message, /Must be one of/);
  });
});


/** Verifies basic email format validation — not RFC 5322, just "has @ and a dot in the domain". */
describe('validateEmail', () => {
  /** A standard user@domain.tld email should pass. */
  it('accepts a normal email', () => {
    assert.equal(validateEmail('alex@lafayette.edu'), null);
  });

  /** Missing @ sign is the most basic format failure. */
  it('rejects strings with no @', () => {
    assert.match(validateEmail('alex').message, /email address/);
  });

  /** An @ without a dot in the domain part is not a deliverable address. */
  it('rejects strings with no domain dot', () => {
    assert.match(validateEmail('alex@localhost').message, /email address/);
  });

  /** Empty email should trigger the "required" error path. */
  it('rejects empty', () => {
    assert.match(validateEmail('').message, /required/);
  });

  /** A custom label (e.g. "Contact") should appear in the error message instead of the default. */
  it('uses custom label when provided', () => {
    const err = validateEmail('', 'Contact');
    assert.match(err.message, /Contact is required/);
  });
});


/** Verifies the shared LIMITS constant is immutable and contains all expected field limits. */
describe('LIMITS table', () => {
  /** Object.freeze prevents accidental mutation from one model leaking into another. */
  it('is frozen so callers can\'t mutate it', () => {
    assert.ok(Object.isFrozen(LIMITS));
  });

  /** Every model's validated field should have a corresponding numeric limit entry. */
  it('has every expected key', () => {
    const expected = [
      'USER_NAME', 'USER_EMAIL',
      'PET_NAME', 'PET_SPECIES', 'PET_DESCRIPTION',
      'SERVICE_TITLE', 'SERVICE_CATEGORY', 'SERVICE_DESCRIPTION',
      'REVIEW_COMMENT'
    ];
    for (const key of expected) {
      assert.ok(typeof LIMITS[key] === 'number', `missing LIMITS.${key}`);
    }
  });
});
