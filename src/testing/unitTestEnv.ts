/**
 * Jest setup for every suite: the logger reads LOG_LEVEL once, when it loads, so
 * it is set before any module under test does. Warnings stay visible — a test
 * that exercises a failure path still shows it — while the info lines of every
 * export and sync (hundreds per run) no longer bury them. `LOG_LEVEL=info npm test`
 * brings them back. The database suites set the same in `dbTestEnv.ts`.
 */
process.env.LOG_LEVEL ??= 'warn';
