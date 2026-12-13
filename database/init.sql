-- KTH Automation: Database Initialization Script
-- Automatically runs on the first boot of the Postgres Docker container

-- Enable UUID extension (Required by SQLAlchemy for UUIDs)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- NOTE: All CREATE TABLE statements have been deliberately removed from this script.
-- SQLAlchemy automatically generates the full schema (Base.metadata.create_all) in main.py.
-- Keeping hardcoded CREATE TABLE statements here causes column-mismatch errors because
-- SQLAlchemy skips table generation if it detects the table already exists.
