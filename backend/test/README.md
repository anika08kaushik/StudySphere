# Backend tests

## Database-backed Node tests

Database integration tests require `TEST_MONGO_URI`. The value must be a local
MongoDB URI using `localhost`, `127.0.0.1`, or `::1`, and its database path
must be exactly `studysphere_test`. For example:

```powershell
$env:TEST_MONGO_URI = "mongodb://127.0.0.1:27017/studysphere_test"
npm test
```

The shared helper in `test/helpers/connectTestDatabase.js` rejects other
protocols and hosts, ignores `MONGO_URI`, and connects each suite to a newly
generated database name based on `studysphere_test`. Teardown drops only that
suite's generated database. Do not configure this variable with Atlas, another
cloud MongoDB service, or the application's normal database.

`npm test` runs the existing Node test files through `test/run-node-tests.js`;
that runner excludes `*.jest.test.js` so Jest-only files are not evaluated by
Node's test runner.

Do not run database-backed tests unless a disposable local MongoDB instance is
available. Database-free Jest tests can be run without MongoDB:

```powershell
npm run test:jest -- --runInBand
```

To run only the mocked analytics Jest tests:

```powershell
npm run test:jest -- --runInBand test/analytics.jest.test.js
```

The legacy fixed-server suites (`member2-integration.test.js`,
`test-all-member2-features.js`, `test-chat-mentions-pipeline.js`, and
`test-final-checklist.js`) are intentionally skipped. They target seeded data
on a shared server and must be rewritten to use isolated fixtures before
re-enabling them.
