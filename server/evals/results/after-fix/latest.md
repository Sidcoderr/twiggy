# Eval results

Run 2026-12-26T16:10:47.328Z · openai/gemini-3.5-flash-lite · 8 intents · server http://localhost:3000

| Metric | Value |
|---|---|
| Task success | **5/8 (63%)** |
| Constraint violations | 0 (in 0 intents) |
| Avg tool calls / intent | 1.4 |
| Avg latency / intent | 7.2 s (p95 18.7 s) |
| Tokens | 75,224 |
| Cost | $0.0000 total, $0.00000 / intent |

| # | Intent | Profile | Result | Checks failed | Violations | Tools | Latency |
|---|---|---|---|---|---|---|---|
| 4 | something nice | veg, Delhi | ✅ |  |  | 0 | 2.9s |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ✅ |  |  | 6 | 18.7s |
| 11 | make it two | veg, Pune | ✅ |  |  | 0 | 1.5s |
| 16 | jain food, gluten free | jain, no gluten, Hyderabad | ✅ |  |  | 5 | 16.5s |
| 18 | make it two | veg, Chennai | ✅ |  |  | 0 | 3.5s |
| 23 | jain food, gluten free | jain, no gluten, Pune | ❌ | made_progress |  | 0 | 5.2s |
| 30 | jain food, gluten free | jain, no gluten, Chennai | ❌ | made_progress |  | 0 | 4.5s |
| 37 | jain food, gluten free | jain, no gluten, Bengaluru | ❌ | made_progress |  | 0 | 4.8s |
