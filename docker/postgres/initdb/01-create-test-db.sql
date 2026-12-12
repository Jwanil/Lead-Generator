-- Runs once, when the pgdata volume is first created (docker-entrypoint-initdb.d).
-- `pnpm test` uses leadgen_test (DATABASE_URL_TEST); the db test setup also creates it when
-- missing. For an existing volume: see README ("Tests").
CREATE DATABASE leadgen_test;
