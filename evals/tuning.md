# Weight tuning report

Run: 2026-12-29T13:47:16.730Z, 16 usable queries of 19 (3 skipped: not fully graded, or all grades equal)

Graded by: AI (Claude) (106 places)

| | Weights | NDCG@3 |
|---|---|---|
| Current | vibe: 0.3, rating: 0.3, travel: 0.25, liked: 0.15 | 0.757 |
| Best fit | vibe: 0.25, rating: 0.05, travel: 0.5, liked: 0.2 | 0.826 |
| Best fit, held out (leave one query out) | | 0.755 |

No gain on held-out queries, so keep the current weights. The best-fit number alone is overfitting.
