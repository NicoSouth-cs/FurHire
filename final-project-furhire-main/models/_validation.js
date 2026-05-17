// =========================================================
// FurHire — Shared model validation helpers
// ---------------------------------------------------------
// Lightweight input checks used by every model's create/update
// methods. Returns an Error on failure (so the caller can pass
// it through their existing callback-style error path) or null
// on success. We don't throw because the rest of the model
// layer is callback-based and a thrown error inside a db
// callback would be an unhandled rejection nightmare.
//
// Length caps mirror what the frontend forms enforce (the
// HTML maxlength attributes). Anyone hitting the API directly
// with curl would otherwise be able to write a 1MB pet name.
// =========================================================


/**
 * Maximum allowed lengths for free-text fields, in characters.
 * These match the HTML `maxlength` attributes on the matching
 * forms in public/*.html so client and server stay in sync.
 *
 * @readonly
 */
const LIMITS = Object.freeze({
  USER_NAME: 80,
  USER_EMAIL: 255,
  PET_NAME: 80,
  PET_SPECIES: 40,
  PET_DESCRIPTION: 2000,
  SERVICE_TITLE: 80,
  SERVICE_CATEGORY: 50,
  SERVICE_DESCRIPTION: 2000,
  REVIEW_COMMENT: 1000
});


/**
 * Booking status values the validate_booking_status_update
 * trigger will accept. Pre-validating against this list at the
 * model layer turns a typo into a friendly "Invalid status:
 * declied" instead of a raw SQLite trigger ABORT.
 *
 * @readonly
 */
const BOOKING_STATUS_TRANSITIONS = Object.freeze([
  'accepted', 'declined', 'completed', 'cancelled'
]);


/**
 * Verify that a value is a non-empty string and its trimmed
 * length is within the allowed range. Returns an Error object
 * on failure (suitable for `return callback(err)`) or null on
 * success.
 *
 * @param {unknown} value      — input to validate
 * @param {string}  label      — field name for the error message
 * @param {number}  max        — maximum length in characters
 * @param {boolean} [required] — if true, reject empty strings (default true)
 * @returns {Error|null}
 */
function validateString(value, label, max, required = true) {
  const s = String(value == null ? '' : value).trim();
  if (required && s.length === 0) {
    return new Error(`${label} is required`);
  }
  if (s.length > max) {
    return new Error(`${label} must be ${max} characters or fewer`);
  }
  return null;
}


/**
 * Verify that a value is a finite number above zero. Used for
 * service price + duration. Returns an Error or null.
 *
 * @param {unknown} value — input to validate
 * @param {string}  label
 * @returns {Error|null}
 */
function validatePositiveNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    return new Error(`${label} must be a positive number`);
  }
  return null;
}


/**
 * Verify that a value is an integer in the inclusive range
 * [min, max]. Used for review ratings (1..5). Tolerates
 * numeric strings that round-trip cleanly via Number().
 *
 * @param {unknown} value
 * @param {string}  label
 * @param {number}  min
 * @param {number}  max
 * @returns {Error|null}
 */
function validateIntegerInRange(value, label, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    return new Error(`${label} must be an integer between ${min} and ${max}`);
  }
  return null;
}


/**
 * Verify that a value is a parseable ISO date in "YYYY-MM-DD"
 * form. Used for booking dates and the optional
 * vacation_until field on pets. Allows null / empty strings
 * by default (set `required = true` for fields that must have
 * a value).
 *
 * @param {unknown} value
 * @param {string}  label
 * @param {boolean} [required] — default false
 * @returns {Error|null}
 */
function validateIsoDate(value, label, required = false) {
  if (value == null || value === '') {
    return required ? new Error(`${label} is required`) : null;
  }
  const s = String(value).trim();
  // Strict YYYY-MM-DD format check + Date round-trip so e.g.
  // "2026-02-30" (which Date silently slides into March) is rejected.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return new Error(`${label} must be in YYYY-MM-DD format`);
  }
  const d = new Date(`${s}T00:00:00Z`);
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    return new Error(`${label} is not a real calendar date`);
  }
  return null;
}


/**
 * Same as validateIsoDate but also rejects dates strictly in
 * the past relative to today (UTC). Used for vacation-until
 * — a "vacation until 1999-01-01" is non-sensical and would
 * just leave the pet permanently flagged as on-vacation with
 * no banner showing.
 *
 * "Today" counts as valid (vacation ending today is fine).
 *
 * @param {unknown} value
 * @param {string}  label
 * @returns {Error|null}
 */
function validateFutureIsoDate(value, label) {
  const fmtErr = validateIsoDate(value, label, true);
  if (fmtErr) return fmtErr;
  const today = new Date().toISOString().slice(0, 10); // UTC YYYY-MM-DD
  if (String(value).trim() < today) {
    return new Error(`${label} must be today or later`);
  }
  return null;
}


/**
 * Basic email-shape sanity check — rejects strings that don't
 * match the broad pattern user@domain.tld. Not a full RFC 5322
 * parser (those are notoriously over-engineered); this catches
 * the obvious malformed inputs ("alex", "no email here") without
 * false-positive-ing on weird-but-legal addresses.
 *
 * Length is verified separately via validateString.
 *
 * @param {unknown} value
 * @param {string}  [label] — default "Email"
 * @returns {Error|null}
 */
function validateEmail(value, label = 'Email') {
  const s = String(value == null ? '' : value).trim();
  if (s.length === 0) return new Error(`${label} is required`);
  // Loose: 1+ non-whitespace, "@", 1+ non-whitespace, ".", 1+ non-whitespace
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    return new Error(`${label} must look like an email address`);
  }
  return null;
}


/**
 * Verify that a candidate booking status is one of the
 * transition values the schema trigger accepts. Doesn't check
 * that the transition is *legal* from the current state —
 * that's what the trigger handles, but it produces a better
 * error message. We only catch the easy "user typed a typo"
 * case here.
 *
 * @param {unknown} value
 * @returns {Error|null}
 */
function validateBookingStatus(value) {
  if (!BOOKING_STATUS_TRANSITIONS.includes(value)) {
    return new Error(
      `Invalid booking status "${value}". Must be one of: ` +
      BOOKING_STATUS_TRANSITIONS.join(', ')
    );
  }
  return null;
}


module.exports = {
  LIMITS,
  BOOKING_STATUS_TRANSITIONS,
  validateString,
  validatePositiveNumber,
  validateIntegerInRange,
  validateIsoDate,
  validateFutureIsoDate,
  validateBookingStatus,
  validateEmail
};
