"use strict";

// =========================================================
// FurHire — File-backed logger
// ---------------------------------------------------------
// Ported from CS205 Lab 4 (lab-4-3as2/tools/log.js). Same
// shape/contract; only the file header was rewritten so it's
// not confusingly cross-referenced to the lab assignment in
// production code.
//
// Used by middleware/requestLogger.js to write one timestamped
// line per HTTP request to `requests.log` in the project root.
// The output file is gitignored (`*.log` rule) — never commit it.
// =========================================================

const fs = require("fs");
const path = require("path");


/**
 * Timestamped file logger with optional async writes and method
 * chaining.
 *
 * Format per entry:
 *   [YYYY-MM-DD HH:MM:SS] Message text
 */
class Log {
  /**
   * @param {string}  filename             — name of the log file (written in the project root)
   * @param {boolean} [asyncMode=false]    — when true, uses fs.appendFile (non-blocking).
   *                                         Otherwise appendFileSync.
   */
  constructor(filename, asyncMode = false) {
    this._filename = String(filename);
    this._asyncMode = Boolean(asyncMode);
    this._filepath = path.join(process.cwd(), this._filename);
  }

  /**
   * Append a timestamped log entry to the file. All filesystem
   * errors are caught and reported via console.error rather
   * than thrown — a logger that crashes the server it's
   * supposed to be observing is worse than no logger.
   *
   * Returns `this` to support chaining.
   *
   * @param {*} message — coerced via String() before write
   * @returns {Log}
   */
  write(message) {
    const entry = `${Log._timestamp()} ${String(message)}\n`;

    try {
      if (this._asyncMode) {
        fs.appendFile(this._filepath, entry, (err) => {
          if (err) console.error("Async logging error:", err.message);
        });
      } else {
        fs.appendFileSync(this._filepath, entry, "utf8");
      }
    } catch (err) {
      console.error("Logging error:", err.message);
    }

    return this;
  }

  /**
   * Build a `[YYYY-MM-DD HH:MM:SS]` timestamp in the host's
   * local time. Local time (rather than UTC) keeps the log
   * lines correlated with what the developer sees in their
   * terminal during dev.
   *
   * @returns {string}
   * @private
   */
  static _timestamp() {
    const d = new Date();
    const pad2 = (n) => String(n).padStart(2, "0");
    return `[${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(
      d.getHours()
    )}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}]`;
  }
}


module.exports = Log;
