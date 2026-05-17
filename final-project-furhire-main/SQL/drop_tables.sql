-- =========================================================
-- FurHire — Schema teardown (drop_tables.sql)
-- ---------------------------------------------------------
-- Wipes every FurHire table + trigger. Useful for a hard
-- reset during development:
--
--   sqlite3 SQL/furhire.db < SQL/drop_tables.sql
--   sqlite3 SQL/furhire.db < SQL/create_tables.sql
--   sqlite3 SQL/furhire.db < SQL/create_data.sql
--
-- (The simpler dev workflow is to delete SQL/furhire.db
-- entirely and let models/db.js auto-bootstrap rebuild it.
-- This file is here for the case where you want to keep the
-- file but reset its contents.)
-- =========================================================


-- Disable FK enforcement so the drops can happen in any order
-- without tripping over child rows. We re-enable at the end.
PRAGMA foreign_keys = OFF;


-- Triggers first. Dropping a table also drops its triggers,
-- but doing them explicitly here keeps the order deterministic
-- and makes the intent obvious to anyone reading the file.
DROP TRIGGER IF EXISTS validate_review_insert;
DROP TRIGGER IF EXISTS validate_booking_status_update;
DROP TRIGGER IF EXISTS validate_booking_request_insert;
DROP TRIGGER IF EXISTS soft_remove_services_before_pet_delete;


-- Tables in reverse dependency order:
--   reviews depends on booking_requests
--   booking_requests depends on service_offerings + users
--   availability_slots depends on service_offerings
--   service_offerings depends on pets
--   pets depends on users
-- DROP TABLE cascades to the indexes defined on each table,
-- so the FK indexes added in create_tables.sql don't need
-- separate DROP INDEX statements.
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS booking_requests;
DROP TABLE IF EXISTS availability_slots;
DROP TABLE IF EXISTS service_offerings;
DROP TABLE IF EXISTS pets;
DROP TABLE IF EXISTS users;


-- Re-enable enforcement so the next session that opens this
-- DB doesn't silently ignore CASCADE / SET NULL clauses.
PRAGMA foreign_keys = ON;
