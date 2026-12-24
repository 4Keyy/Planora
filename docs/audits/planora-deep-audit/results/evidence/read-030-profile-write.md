# READ-030-F1 · concurrent profile changes

24 December 2026. Local base `af27a084`. The current profile page already read fresh
fields before saving. There was still a race between that GET and PUT.

The web form now sends `expectedProfile` from the last read. A conditional PUT locks
the account row, checks the first name, last name and exact photo URL (including null),
then writes through the existing unit of work. The response on a mismatch is HTTP 409
with `PROFILE_CHANGED`. The page re-reads the profile, preserves draft edits and waits
for a new decision. It does not automatically retry a removal.

## Evidence

- Before the change both PostgreSQL tests failed. A stale form could restore an old image
  or remove the new one. Two competing writes using the same snapshot both succeeded.
  Five selected UI cases failed on missing preconditions and conflict handling.
- Release build and the filtered profile/controller/avatar tests passed (82).
  The full Release suite used a disposable PostgreSQL 16 database on loopback.
  1854 passed, 7 broker tests skipped. This includes the additional legacy-write test.
  The two-client test requires one success, one conflict and the winning pair of fields.
  The stale-context test covers upload replacement, refused removal and a fresh removal.
  Legacy writes leave unrelated verification state and unchanged columns intact.
- Profile and contract checks passed (166). The full Vitest run passed 2847 tests in
  182 files. Coverage was 90.99% statements, 86.29% branches, 88.59% functions and
  93.33% lines. TypeScript and ESLint passed. The isolated Next.js production build
  and budget passed at 807.28 KiB gzip.
- Chrome 159 with simulated HTTP 409 on the first write, then success on explicit retry.
  Removal at 320 and 768 px, rename at 390 and 1440 px. In all four cases the draft
  survived, the latest last name was displayed, and the next request used the new snapshot.
  Realtime sockets were intercepted. This checks the client independently of the PostgreSQL
  and controller tests. No production service or actual user profile was touched.

## Compatibility

Deploy Auth before the web client. The field is optional. Old clients retain unconditional
replacement semantics and do not receive the cross-tab guarantee. No migrations or new
storage are required. Rolling back the pair restores the earlier race. The comparison
is value-based and does not detect a change that was subsequently reverted to exactly
the original values. It does not lock a profile while someone is typing.
