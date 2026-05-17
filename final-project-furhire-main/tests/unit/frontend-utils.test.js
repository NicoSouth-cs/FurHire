'use strict';

// =========================================================
// Tests for the pure helpers in public/js/utils.js
// ---------------------------------------------------------
// public/js/utils.js is browser-side script (no exports), so
// we load it into a Node `vm` sandbox with stubs for window /
// document / setTimeout / etc. Function declarations become
// properties of the sandbox object — we then call them as
// regular Node functions and assert on their output.
//
// We only test the pure helpers (esc, debounce, formatDate,
// dayOfWeekFromDate, timeInRange, normalizeSpecies). DOM-
// touching functions ($, $all, toast, lockSubmit, …) need a
// real browser to be meaningful.
// =========================================================

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');


/**
 * Create a Node vm sandbox with browser-ish globals stubbed
 * out, then evaluate the contents of public/js/utils.js
 * inside it. Function declarations from the script become
 * properties of the sandbox we hand back.
 */
function loadUtils() {
  const code = fs.readFileSync(
    path.join(__dirname, '..', '..', 'public', 'js', 'utils.js'),
    'utf8'
  );

  // Make a fake `document` whose readyState says we're past the
  // initial load. That avoids initStarPickers being scheduled via
  // addEventListener — it's invoked synchronously and returns a
  // no-op because querySelectorAll yields an empty array.
  const fakeDocument = {
    readyState: 'complete',
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
      setAttribute: () => {}, addEventListener: () => {},
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      style: {}, innerHTML: '', textContent: '', appendChild: () => {}
    }),
    body: { appendChild: () => {} }
  };

  const fakeStorage = {
    _data: {},
    getItem(k) { return this._data[k] === undefined ? null : this._data[k]; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; }
  };

  const sandbox = {
    window: { FURHIRE_CONFIG: { STORAGE: { USER: 'furhire_user' } } },
    document: fakeDocument,
    localStorage: { ...fakeStorage, _data: {} },
    sessionStorage: { ...fakeStorage, _data: {} },
    setTimeout, clearTimeout, console
  };
  // Functions reference `window.FURHIRE_CONFIG` etc.; a self-
  // reference makes both `window.x` and bare `x` resolve.
  sandbox.window.window = sandbox.window;

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox;
}


const utils = loadUtils();


/** Verifies the XSS-prevention HTML escaper used by every dynamic interpolation on the frontend. */
describe('esc', () => {
  /** All 5 HTML-special characters (&, <, >, ", ') must be entity-encoded. */
  it('escapes the 5 critical HTML characters', () => {
    assert.equal(
      utils.esc(`<script>alert("hi" & 'bye')</script>`),
      '&lt;script&gt;alert(&quot;hi&quot; &amp; &#39;bye&#39;)&lt;/script&gt;'
    );
  });

  /** Null/undefined from missing API fields should produce safe empty output, not "null"/"undefined". */
  it('returns empty string for null / undefined', () => {
    assert.equal(utils.esc(null), '');
    assert.equal(utils.esc(undefined), '');
  });

  /** Numbers and booleans from API responses should be stringified, not rejected. */
  it('coerces non-strings to string before escaping', () => {
    assert.equal(utils.esc(42), '42');
    assert.equal(utils.esc(true), 'true');
  });

  /** Text with no special characters should survive the escaper untouched. */
  it('passes through plain text unchanged', () => {
    assert.equal(utils.esc('Plain text'), 'Plain text');
  });
});


/** Verifies debounce coalesces rapid calls — used for search-as-you-type on the services page. */
describe('debounce', () => {
  /** Three rapid-fire calls should result in exactly one execution after the delay. */
  it('coalesces rapid calls into one', async () => {
    let callCount = 0;
    const fn = utils.debounce(() => { callCount += 1; }, 30);
    fn(); fn(); fn();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(callCount, 1);
  });

  /** Only the final call's arguments should reach the wrapped function. */
  it('forwards the last set of arguments', async () => {
    let lastArgs = null;
    const fn = utils.debounce((...args) => { lastArgs = args; }, 30);
    fn('a', 1);
    fn('b', 2);
    fn('c', 3);
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(lastArgs, ['c', 3]);
  });

  /** The debounced function must preserve the caller's `this` context for event handlers. */
  it('preserves `this`', async () => {
    let captured = null;
    const fn = utils.debounce(function () { captured = this; }, 30);
    const ctx = { name: 'ctx' };
    fn.call(ctx);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(captured, ctx);
  });
});


/** Verifies formatDate converts ISO date strings to locale-friendly display format. */
describe('formatDate', () => {
  /** A valid ISO date should be reformatted — exact output is locale-dependent. */
  it('renders an ISO date as a human-readable string', () => {
    const out = utils.formatDate('2026-04-21');
    // Locale-dependent format; just check it doesn't return the input.
    assert.notEqual(out, '2026-04-21');
    assert.match(out, /2026/);
  });

  /** Missing dates from the API should render as empty, not "Invalid Date". */
  it('returns empty string for null / undefined / empty', () => {
    assert.equal(utils.formatDate(null), '');
    assert.equal(utils.formatDate(undefined), '');
    assert.equal(utils.formatDate(''), '');
  });

  /** Garbage input should pass through as-is rather than crashing or returning "Invalid Date". */
  it('returns the input unchanged when unparseable', () => {
    assert.equal(utils.formatDate('not-a-date'), 'not-a-date');
  });
});


/** Verifies the frontend's date-to-day mapper matches the backend's getDayOfWeek for availability checks. */
describe('dayOfWeekFromDate', () => {
  /** Known calendar dates should produce the correct 3-letter abbreviation. */
  it('maps known dates to 3-letter abbreviations', () => {
    // 2026-05-12 is a Tuesday in every reasonable timezone
    assert.equal(utils.dayOfWeekFromDate('2026-05-12'), 'Tue');
    // 2026-05-16 is a Saturday
    assert.equal(utils.dayOfWeekFromDate('2026-05-16'), 'Sat');
  });
});


/** Verifies timeInRange — used to filter bookable slots on the booking form. */
describe('timeInRange', () => {
  /** Start boundary is inclusive, end is exclusive — matching the availability slot semantics. */
  it('accepts a time inside the range (inclusive start, exclusive end)', () => {
    assert.equal(utils.timeInRange('10:30', '10:00', '11:00'), true);
    assert.equal(utils.timeInRange('10:00', '10:00', '11:00'), true);  // inclusive start
  });

  /** The end boundary itself is exclusive — a booking at exactly end time should be rejected. */
  it('rejects a time at the exclusive end boundary', () => {
    assert.equal(utils.timeInRange('11:00', '10:00', '11:00'), false);
  });

  /** Times before start or after end should both be rejected. */
  it('rejects a time outside the range', () => {
    assert.equal(utils.timeInRange('09:30', '10:00', '11:00'), false);
    assert.equal(utils.timeInRange('11:30', '10:00', '11:00'), false);
  });
});


/** Verifies the statusBadge HTML helper used on booking cards. */
describe('statusBadge', () => {
  /** Status text should be lowercased and wrapped in a span with the matching CSS class. */
  it('lowercases status and wraps in a badge span', () => {
    assert.equal(utils.statusBadge('PENDING'), '<span class="badge pending">pending</span>');
  });

  /** Null status (e.g. from a partially-loaded booking) should not throw. */
  it('handles null / undefined safely', () => {
    assert.equal(utils.statusBadge(null), '<span class="badge "></span>');
  });
});


/** Verifies the star-rating summary shown on service cards. */
describe('renderRatingSummary', () => {
  /** Services with reviews should show the star symbol, average rating, and review count. */
  it('renders the rating + count when reviews exist', () => {
    const html = utils.renderRatingSummary(4.5, 3);
    assert.match(html, /★ 4\.5/);
    assert.match(html, /3 reviews/);
  });

  /** Pluralization: "1 review" not "1 reviews". */
  it('uses the singular "review" for count 1', () => {
    const html = utils.renderRatingSummary(5, 1);
    assert.match(html, /1 review\)/);
  });

  /** New services with no reviews should show the friendly empty-state message. */
  it('renders the empty-state message when rating is null', () => {
    const html = utils.renderRatingSummary(null, 0);
    assert.match(html, /No reviews yet/);
  });
});
