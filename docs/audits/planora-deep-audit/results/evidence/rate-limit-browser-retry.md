# Browser recovery from rate limiting

24 December 2026. Local base c2e30fd6. Gateway and services already set the
Retry-After header. Cross-origin browser clients could not read it. The allowed
origins, credentials policy, limits and partition keys remain unchanged.

## Gateway

- Before the change Chrome 159 on a different loopback port received 250 successful
  GETs on /health/live. On request 251 the JSON said 60 seconds and the header was
  unreadable. Six policy regression cases failed. The seventh service, Realtime,
  uses the gateway for browser access.
- After the change the same credentialed browser probe read 60 in both places.
  An unrelated origin received no Access-Control-Allow-Origin. A separate local
  Kestrel probe returned 72/72 successes in 38.02 s, allowed exactly 250, then
  returned 429 with 60 seconds. A second partition still received 200.
  These are anonymous requests to a local endpoint. They exercise the gateway
  independently of backend business operations and a deployed reverse proxy.
- 43 Release checks passed for policy registration, partitioning and Redis failure
  handling, 95 for error handling, two for Cloud.ru routes. Two invalid proxy
  configurations failed startup. The policy checks inspect registration order
  across the services. The browser check ran against the gateway only.

## Web client

- Before the change, with no readable header, categories retried in 619 ms when
  the body said three seconds. Session restore did not retry within nine seconds
  when the body said one. Both focused fallback tests failed.
- 97 tests passed across the auth clients, store and categories. TypeScript,
  ESLint and the isolated production build passed (807.15 KiB gzip).
- Local production build in Chrome 159, 390 and 1440 px, simulated HTTP and
  intercepted WebSockets. On /tasks and /dashboard all four open pickers
  recovered with one retry in 3008–3024 ms. Without the header, refresh
  retried in 1108–1110 ms for a one-second 429 and 5109–5114 ms for the
  pre-rotation outage. Six additional cases with explicit headers passed,
  including repeated refusals, protected reads and manual recovery.
- Six landing and task checks passed. Victoria kept Home and the viewer had no
  category before or after expansion. New Task used a single catalog read on
  each route. An option was visible 4–7 ms after the click completed. The
  success toast disappeared in 4386–4478 ms. These timings exclude network
  latency to a deployed service.
- Eight search checks restored focus and landed within 0.36 CSS px. The first
  frame took 17–27 ms. One immediate mobile run still showed a 133.5 ms frame
  gap. This check confirms the return position, not consistently smooth motion.

Rollback removes the additional exposed header and client fallback together.
Older clients remain compatible. The previous cross-origin delay mismatch
would recur for clients that cannot read the header.
