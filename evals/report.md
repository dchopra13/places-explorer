# Eval report

Run on 2026-12-28 and 2026-12-29 against http://localhost:3000

| Metric | Result |
|---|---|
| Queries passing every check | 18/20 (90.0%) |
| Factual claims that match tool results | 161/161 (100.0%) |
| Replies with no ungrounded claim | 20/20 (100.0%) |
| Request errors | 0 |
| Median latency | 7.0 s |
| p90 latency | 10.7 s |

## Failures
- q17 "Sunrise spot within 40 minutes of Indiranagar": expected at least 1 pick(s), got 0
- q20 "Somewhere nice within 10 minutes walk of MG Road metro": expected at least 1 pick(s), got 0

## Ungrounded claims
None.
