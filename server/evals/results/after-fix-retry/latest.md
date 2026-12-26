# Eval results

Run 2026-12-26T16:13:30.721Z · openai/gemini-3.5-flash-lite · 3 intents · server http://localhost:3000

| Metric | Value |
|---|---|
| Task success | **3/3 (100%)** |
| Constraint violations | 0 (in 0 intents) |
| Avg tool calls / intent | 4.3 |
| Avg latency / intent | 19.0 s (p95 21.3 s) |
| Tokens | 90,961 |
| Cost | $0.0000 total, $0.00000 / intent |

| # | Intent | Profile | Result | Checks failed | Violations | Tools | Latency |
|---|---|---|---|---|---|---|---|
| 23 | jain food, gluten free | jain, no gluten, Pune | ✅ |  |  | 5 | 21.3s |
| 30 | jain food, gluten free | jain, no gluten, Chennai | ✅ |  |  | 4 | 19.8s |
| 37 | jain food, gluten free | jain, no gluten, Bengaluru | ✅ |  |  | 4 | 15.9s |
