-- Runtime role: no superuser, no BYPASSRLS, so row-level security always applies.
CREATE ROLE rokkhok_app LOGIN PASSWORD 'rokkhok_app' NOSUPERUSER NOBYPASSRLS;
CREATE DATABASE rokkhok_test OWNER rokkhok;
