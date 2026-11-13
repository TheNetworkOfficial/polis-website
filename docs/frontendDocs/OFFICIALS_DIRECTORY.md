# Current Officials directory

The directory requests version 2 for federal views and preserves the existing
state/local request shape. Current and history views use server-authoritative
identity, outcome and service records. Candidate detail and follow routes accept
the returned entity ID without deriving it from a display name.

Outcome labels remain independent of source health. HTTPS source links identify
the source; `sourceHealth` reports the last successful check, freshness deadline
and delayed, unavailable or paused updates. A cached fresh label expires when
its deadline passes. Missing health never claims a current verification.

The visible directory refreshes every five minutes and checks again on browser
resume. A background failure preserves its prior rows and displays the request
error. Requests are fenced by filter scope so a late response cannot replace a
newer jurisdiction or history selection. Source health and attributed race calls
also appear on candidate and official detail pages.

Local checks: `node --test tests/candidate-directory-race-call.test.mjs
tests/candidate-directory-health.test.mjs`, ESLint on the shared page, and a
frontend development build. Production publication is a separate step.
