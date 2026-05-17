-- =========================================================
-- FurHire — Schema (create_tables.sql)
-- ---------------------------------------------------------
-- Six tables + the indexes/triggers that enforce business rules
-- the application can't reliably enforce on its own (concurrent
-- writes, double-bookings, status transitions).
--
-- Loaded automatically by models/db.js on first boot when the
-- `users` table is missing. Every CREATE uses IF NOT EXISTS so
-- the file is idempotent — running it twice is a no-op.
--
-- Table order:
--   users, pets, service_offerings, availability_slots,
--   booking_requests, reviews
-- Each level depends on the one(s) above it via foreign key.
-- =========================================================

-- Foreign-key enforcement is OFF by default in SQLite for
-- backward-compat reasons. Without this, any of our ON DELETE
-- CASCADE / SET NULL clauses below would be silently ignored.
PRAGMA foreign_keys = ON;


-- ---------------------------------------------------------
-- users
-- ---------------------------------------------------------
-- One row per signed-in account. Google OAuth is the sole
-- auth path, so every row has a non-null google_id. Email is
-- also unique because we sometimes look up by it (e.g. when
-- a Google account's `sub` rotates).
--
-- `suspended` is set by admins to revoke access without
-- deleting the row (preserves audit trail of past bookings).
-- `is_admin` is a sticky flag toggled on first login when
-- the email matches an ADMIN_EMAILS env entry.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    google_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    suspended INTEGER NOT NULL DEFAULT 0 CHECK (suspended IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1))
);


-- ---------------------------------------------------------
-- pets
-- ---------------------------------------------------------
-- One row per pet a user has registered. A user can own many
-- pets; each pet hosts zero or more service_offerings.
--
-- vacation_mode + vacation_until let an owner pause new
-- bookings without un-listing their services. The booking
-- API rejects new bookings whose date <= vacation_until
-- while vacation_mode is on; existing accepted bookings are
-- unaffected.
--
-- ON DELETE CASCADE: deleting a user removes their pets.
-- (The chain continues: pet delete fires the
-- soft_remove_services_before_pet_delete trigger which
-- soft-removes their services first; FK cascade then nulls
-- service_offerings.pet_id, leaving the audit trail intact.)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS pets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    species TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    vacation_mode INTEGER NOT NULL DEFAULT 0 CHECK (vacation_mode IN (0, 1)),
    vacation_until TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);


-- ---------------------------------------------------------
-- service_offerings
-- ---------------------------------------------------------
-- A "thing this pet does for money." pet_id is nullable
-- because we use ON DELETE SET NULL (rather than CASCADE) so
-- that historic bookings + reviews still resolve back to a
-- service even after its pet is gone — the service row stays
-- with `removed = 1` and `pet_id = NULL` for the audit trail.
--
-- `removed` is the soft-delete flag. Public listings filter
-- to removed = 0; admin views show everything.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_offerings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pet_id INTEGER,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    price REAL NOT NULL CHECK (price >= 0),
    duration INTEGER NOT NULL CHECK (duration > 0),
    removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
    FOREIGN KEY (pet_id) REFERENCES pets(id) ON DELETE SET NULL
);


-- ---------------------------------------------------------
-- availability_slots
-- ---------------------------------------------------------
-- Weekly recurring time windows when a service is bookable.
-- One slot = one (day_of_week, start_time, end_time) for a
-- single service. The booking-insert trigger checks that any
-- new booking falls inside one of these windows.
--
-- day_of_week is a 3-letter abbreviation matching the
-- application's date helpers (utils.js#dayOfWeekFromDate).
-- start_time / end_time are zero-padded "HH:MM" strings so
-- string comparison == chronological comparison.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS availability_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER NOT NULL,
    day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    CHECK (end_time > start_time),
    FOREIGN KEY (service_id) REFERENCES service_offerings(id) ON DELETE CASCADE
);


-- ---------------------------------------------------------
-- booking_requests
-- ---------------------------------------------------------
-- One row per booking attempt. Always inserted with status
-- 'pending'; the validate_booking_status_update trigger
-- enforces the legal state-machine transitions after that.
--
-- created_at lets the provider sort incoming requests by
-- recency and gives the audit trail a stable timestamp for
-- when the request was placed (vs. when the booking happens).
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS booking_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'completed', 'cancelled')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    -- Cascade so deleting a service or user takes their bookings with
    -- them instead of orphaning rows that fail FK joins.
    FOREIGN KEY (service_id)  REFERENCES service_offerings(id) ON DELETE CASCADE,
    FOREIGN KEY (customer_id) REFERENCES users(id)             ON DELETE CASCADE
);

-- Prevents two ACTIVE (pending/accepted) bookings from claiming
-- the same time slot. Uses a partial unique index because
-- declined / cancelled / completed rows are allowed to stack on
-- the same slot — that's how the audit trail survives across
-- re-bookings of an abandoned slot.
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_booking_slot
ON booking_requests(service_id, date, start_time, end_time)
WHERE status IN ('pending', 'accepted');

-- Foreign-key indexes. Every JOIN in the model layer hits one
-- of these columns; without indexes SQLite full-scans the
-- child table on each lookup. Cheap to add, big win as data
-- grows. (reviews.booking_id is already covered by its UNIQUE
-- constraint, so it doesn't need an explicit idx_*.)
CREATE INDEX IF NOT EXISTS idx_pets_user_id            ON pets(user_id);
CREATE INDEX IF NOT EXISTS idx_services_pet_id         ON service_offerings(pet_id);
CREATE INDEX IF NOT EXISTS idx_availability_service_id ON availability_slots(service_id);
CREATE INDEX IF NOT EXISTS idx_bookings_service_id     ON booking_requests(service_id);
CREATE INDEX IF NOT EXISTS idx_bookings_customer_id    ON booking_requests(customer_id);


-- ---------------------------------------------------------
-- reviews
-- ---------------------------------------------------------
-- One review per booking, enforced by UNIQUE(booking_id) +
-- the validate_review_insert trigger (which additionally
-- requires the parent booking to be in 'completed' state).
--
-- ON DELETE CASCADE on booking_id means deleting a booking
-- (which cascades from user / service deletion) also wipes
-- its review.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER NOT NULL UNIQUE,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (booking_id) REFERENCES booking_requests(id) ON DELETE CASCADE
);


-- =========================================================
-- Triggers
-- ---------------------------------------------------------
-- Application code already enforces these rules at the API
-- layer, but we duplicate them at the DB level so a buggy
-- model method, a careless seed script, or a direct sqlite3
-- shell session can't put the data into a bad state.
-- =========================================================


-- Soft-remove services before deleting their pet so the
-- service rows stay visible to admin views (`removed = 1`)
-- instead of being hard-deleted via the parent CASCADE.
-- Combined with service_offerings.pet_id ON DELETE SET NULL,
-- this is what preserves the booking/review audit trail
-- after a pet (or its owner) is deleted.
CREATE TRIGGER IF NOT EXISTS soft_remove_services_before_pet_delete
BEFORE DELETE ON pets
FOR EACH ROW
BEGIN
    UPDATE service_offerings
    SET removed = 1
    WHERE pet_id = OLD.id;
END;


-- Validate every newly inserted booking:
--   1. Must start as 'pending' (the state machine begins
--      there; later transitions are gated by another trigger).
--   2. end_time must be after start_time.
--   3. The target service must exist and not be soft-removed.
--   4. The chosen date+time must fall inside one of the
--      service's availability_slots for that day-of-week.
--
-- The CASE ... strftime('%w', date) maps SQLite's numeric
-- day-of-week (0=Sun, 1=Mon, …, 6=Sat) onto the 3-letter
-- string we store in availability_slots.day_of_week.
CREATE TRIGGER IF NOT EXISTS validate_booking_request_insert
BEFORE INSERT ON booking_requests
FOR EACH ROW
BEGIN
    SELECT CASE
        WHEN NEW.status <> 'pending' THEN RAISE(ABORT, 'New bookings must start as pending')
        WHEN NEW.end_time <= NEW.start_time THEN RAISE(ABORT, 'End time must be after start time')
        WHEN NOT EXISTS (
            SELECT 1
            FROM service_offerings s
            WHERE s.id = NEW.service_id
              AND s.removed = 0
        ) THEN RAISE(ABORT, 'Service not found')
        WHEN NOT EXISTS (
            SELECT 1
            FROM availability_slots a
            WHERE a.service_id = NEW.service_id
              AND a.day_of_week = CASE strftime('%w', NEW.date)
                    WHEN '0' THEN 'Sun'
                    WHEN '1' THEN 'Mon'
                    WHEN '2' THEN 'Tue'
                    WHEN '3' THEN 'Wed'
                    WHEN '4' THEN 'Thu'
                    WHEN '5' THEN 'Fri'
                    WHEN '6' THEN 'Sat'
                END
              AND NEW.start_time >= a.start_time
              AND NEW.end_time <= a.end_time
        ) THEN RAISE(ABORT, 'Selected time is not within this service''s availability')
    END;
END;


-- Booking status state machine. Allowed transitions:
--
--   pending  -> accepted | declined | cancelled
--   accepted -> completed | cancelled
--   <anything else>  forbidden
--
-- A no-op update (NEW.status = OLD.status) is allowed so
-- that touching unrelated columns doesn't accidentally fail
-- the trigger.
CREATE TRIGGER IF NOT EXISTS validate_booking_status_update
BEFORE UPDATE OF status ON booking_requests
FOR EACH ROW
BEGIN
    SELECT CASE
        WHEN NEW.status = OLD.status THEN NULL
        WHEN OLD.status = 'pending' AND NEW.status IN ('accepted', 'declined', 'cancelled') THEN NULL
        WHEN OLD.status = 'accepted' AND NEW.status IN ('completed', 'cancelled') THEN NULL
        ELSE RAISE(ABORT, 'Invalid booking status transition')
    END;
END;


-- Reviews can only be inserted for bookings that have made
-- it all the way to 'completed'. The UNIQUE(booking_id)
-- column constraint already prevents duplicate reviews; this
-- trigger handles the status precondition.
CREATE TRIGGER IF NOT EXISTS validate_review_insert
BEFORE INSERT ON reviews
FOR EACH ROW
BEGIN
    SELECT CASE
        WHEN NOT EXISTS (
            SELECT 1
            FROM booking_requests b
            WHERE b.id = NEW.booking_id
              AND b.status = 'completed'
        ) THEN RAISE(ABORT, 'Reviews are only allowed for completed bookings')
    END;
END;
