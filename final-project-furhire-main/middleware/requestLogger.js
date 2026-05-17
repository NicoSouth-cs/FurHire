"use strict";

// =========================================================
// FurHire — HTTP request logger middleware
// ---------------------------------------------------------
// Logs one line per HTTP request to `requests.log` in the
// project root. Format (set by tools/log.js):
//
//   [YYYY-MM-DD HH:MM:SS] METHOD /path → STATUS (Nms)
//
// Wired into server.js after the body parsers but before any
// route handlers, so every API + static-asset request is
// captured. The output file is gitignored (`*.log` rule).
//
// This is logging only — no auth, no rate limiting, no
// modification of req/res. Just an audit trail.
// =========================================================

const Log = require("../tools/log");


// One Log instance per process, shared across requests. The
// Log class handles timestamp format, sync/async toggle, and
// try/catch error containment — same contract as the CS205
// Lab 4 deliverable it was ported from.
const logger = new Log("requests.log");


/**
 * Express middleware: logs each request line to requests.log.
 * Captures method, URL, response status, and duration so the
 * log is useful for both audit and quick debugging.
 *
 * The actual write happens on the response 'finish' event, not
 * when the request comes in — that way we have a status code
 * and a duration to record.
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requestLogger(req, res, next) {
  const startedAt = Date.now();

  res.on("finish", () => {
    const ms = Date.now() - startedAt;
    logger.write(`${req.method} ${req.originalUrl} → ${res.statusCode} (${ms}ms)`);
  });

  next();
}


module.exports = requestLogger;
