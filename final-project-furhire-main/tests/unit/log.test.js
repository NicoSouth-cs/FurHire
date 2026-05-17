'use strict';

// =========================================================
// Tests for tools/log.js
// ---------------------------------------------------------
// The Log class is a thin wrapper over fs.appendFile{,Sync}.
// We exercise both the sync (default) and async modes, the
// timestamped output format, and the error-containment path
// where a write to a bad path fails without throwing.
// =========================================================

const { describe, it, after, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const Log = require('../../tools/log');


// Each test gets its own log file inside a temp dir so the
// suites don't fight over shared state when run in parallel.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'furhire-log-test-'));
const origCwd = process.cwd();

before(() => process.chdir(tmpDir));
after(() => {
  process.chdir(origCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});


/** Exercises the default synchronous write path — timestamp format, append behavior, error containment. */
describe('Log (sync mode, default)', () => {
  /** Output should be a single bracketed-timestamp line matching the expected format. */
  it('writes a timestamped line to the named file', () => {
    const log = new Log('sync.log');
    log.write('hello world');
    const contents = fs.readFileSync(path.join(tmpDir, 'sync.log'), 'utf8');
    assert.match(contents, /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] hello world\n$/);
  });

  /** Multiple writes to the same log file should accumulate, not clobber previous entries. */
  it('appends rather than overwriting on subsequent writes', () => {
    const log = new Log('append.log');
    log.write('first');
    log.write('second');
    const lines = fs.readFileSync(path.join(tmpDir, 'append.log'), 'utf8')
      .trim().split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /first$/);
    assert.match(lines[1], /second$/);
  });

  /** Objects passed as messages should be stringified rather than causing a crash. */
  it('coerces non-string messages via String()', () => {
    const log = new Log('coerce.log');
    log.write({ method: 'GET', url: '/' });
    const contents = fs.readFileSync(path.join(tmpDir, 'coerce.log'), 'utf8');
    assert.match(contents, /\[object Object\]/);
  });

  /** Fluent API: write() returns the Log instance so calls can be chained. */
  it('returns `this` for chaining', () => {
    const log = new Log('chain.log');
    assert.equal(log.write('first').write('second'), log);
  });

  /** A bad file path should log to console.error, not crash the server. */
  it('swallows fs errors to console.error rather than throwing', (t) => {
    // Stub console.error and try to write to a path that can't
    // be opened. The Log class should catch internally.
    const origConsoleError = console.error;
    let captured = null;
    console.error = (...args) => { captured = args; };

    try {
      const log = new Log(path.join('definitely', 'does', 'not', 'exist.log'));
      // Should not throw
      log.write('hi');
      assert.ok(captured, 'console.error should have been called');
      assert.match(captured.join(' '), /Logging error/);
    } finally {
      console.error = origConsoleError;
    }
  });
});


/** Exercises the async write path — used when log writes shouldn't block the request. */
describe('Log (async mode)', () => {
  /** Async writes go through fs.appendFile; content should appear after a short flush delay. */
  it('writes via fs.appendFile when asyncMode = true', async () => {
    const log = new Log('async.log', true);
    log.write('async hello');
    // Wait a tick for the async append to flush
    await new Promise((resolve) => setTimeout(resolve, 80));
    const contents = fs.readFileSync(path.join(tmpDir, 'async.log'), 'utf8');
    assert.match(contents, /async hello/);
  });

  /** Async write to a nonexistent directory should surface via console.error, not an unhandled rejection. */
  it('reports async fs errors via console.error', async () => {
    const origConsoleError = console.error;
    let captured = null;
    console.error = (...args) => { captured = args; };

    try {
      const log = new Log(path.join('nonexistent', 'dir', 'x.log'), true);
      log.write('hi');
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.ok(captured, 'console.error should have been called');
      assert.match(captured.join(' '), /Async logging error/);
    } finally {
      console.error = origConsoleError;
    }
  });
});
