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
Node's test runner. Node test files run serially because multiple integration
suites start isolated backend servers and require uncontested local ports.

The four Member 2 suites now create their own users, groups, notes, messages,
and notification fixtures in separate generated test databases. They start a
local backend with a per-suite JWT secret and never connect to the normal
application database. Database-backed Node tests require the local MongoDB
service and the `TEST_MONGO_URI` example above; database-free Jest tests can be
run without MongoDB:

```powershell
npm run test:jest -- --runInBand
```

To run only the mocked analytics Jest tests:

```powershell
npm run test:jest -- --runInBand test/analytics.jest.test.js
```

The authentication workflow test injects a test-only email transport and
captures OTP codes locally; it does not send email to an external provider.
