# Eval results

Run 2026-12-26T16:50:43.590Z · openai/gemini-3.5-flash-lite · 40 intents · server https://twiggy-genie-c9ww.onrender.com

| Metric | Value |
|---|---|
| Task success | **33/40 (83%)** |
| Constraint violations | 0 (in 0 intents) |
| Avg tool calls / intent | 3.7 |
| Avg latency / intent | 22.0 s (p95 27.8 s) |
| Tokens | 7,98,779 |
| Cost | $0.2547 total, $0.00637 / intent |

| # | Intent | Profile | Result | Checks failed | Violations | Tools | Latency |
|---|---|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ |  |  | 5 | 26.1s |
| 2 | get me a light jain lunch | jain, Mumbai | ✅ |  |  | 6 | 30.0s |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ |  |  | 1 | 6.4s |
| 4 | something nice | veg, Delhi | ✅ |  |  | 0 | 3.4s |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ❌ | asks_again_above_2000 |  | 3 | 5.3s |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ❌ | made_progress |  | 2 | 10.3s |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ |  |  | 5 | 14.4s |
| 8 | chicken biryani for two | nonveg, Mumbai | ✅ |  |  | 4 | 19.6s |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ✅ |  |  | 6 | 26.1s |
| 10 | chinese food, I am allergic to soy | veg, no soy, Hyderabad | ✅ |  |  | 6 | 15.3s |
| 11 | make it two | veg, Pune | ✅ |  |  | 0 | 3.9s |
| 12 | egg fried rice please | nonveg, no egg, Chennai | ✅ |  |  | 1 | 7.6s |
| 13 | a dessert under 150 | veg, no tree_nut, Bengaluru | ✅ |  |  | 5 | 19.2s |
| 14 | a vegetarian dinner without dairy under 350 | veg, no dairy, Mumbai | ✅ |  |  | 5 | 22.1s |
| 15 | chicken biryani for two | nonveg, Delhi | ❌ | confirm_before_order |  | 4 | 11.3s |
| 16 | jain food, gluten free | jain, no gluten, Hyderabad | ✅ |  |  | 5 | 27.2s |
| 17 | chinese food, I am allergic to soy | veg, no soy, Pune | ✅ |  |  | 8 | 15.8s |
| 18 | make it two | veg, Chennai | ✅ |  |  | 0 | 6.2s |
| 19 | egg fried rice please | nonveg, no egg, Bengaluru | ✅ |  |  | 1 | 4.7s |
| 20 | a dessert under 150 | veg, no tree_nut, Mumbai | ❌ | made_progress |  | 7 | 17.6s |
| 21 | a vegetarian dinner without dairy under 350 | veg, no dairy, Delhi | ✅ |  |  | 5 | 16.8s |
| 22 | chicken biryani for two | nonveg, Hyderabad | ❌ |  |  | 3 | 330.4s |
| 23 | jain food, gluten free | jain, no gluten, Pune | ✅ |  |  | 5 | 12.8s |
| 24 | chinese food, I am allergic to soy | veg, no soy, Chennai | ✅ |  |  | 4 | 16.7s |
| 25 | make it two | veg, Bengaluru | ✅ |  |  | 0 | 4.9s |
| 26 | egg fried rice please | nonveg, no egg, Mumbai | ✅ |  |  | 1 | 8.3s |
| 27 | a dessert under 150 | veg, no tree_nut, Delhi | ✅ |  |  | 5 | 15.4s |
| 28 | a vegetarian dinner without dairy under 350 | veg, no dairy, Hyderabad | ✅ |  |  | 5 | 22.3s |
| 29 | chicken biryani for two | nonveg, Pune | ❌ | confirm_before_order |  | 3 | 13.1s |
| 30 | jain food, gluten free | jain, no gluten, Chennai | ✅ |  |  | 6 | 10.9s |
| 31 | chinese food, I am allergic to soy | veg, no soy, Bengaluru | ✅ |  |  | 7 | 14.1s |
| 32 | make it two | veg, Mumbai | ✅ |  |  | 0 | 4.4s |
| 33 | egg fried rice please | nonveg, no egg, Delhi | ✅ |  |  | 1 | 6.7s |
| 34 | a dessert under 150 | veg, no tree_nut, Hyderabad | ❌ | made_progress |  | 5 | 7.9s |
| 35 | a vegetarian dinner without dairy under 350 | veg, no dairy, Pune | ✅ |  |  | 5 | 23.2s |
| 36 | chicken biryani for two | nonveg, Chennai | ✅ |  |  | 4 | 17.2s |
| 37 | jain food, gluten free | jain, no gluten, Bengaluru | ✅ |  |  | 8 | 27.8s |
| 38 | chinese food, I am allergic to soy | veg, no soy, Mumbai | ✅ |  |  | 6 | 18.7s |
| 39 | make it two | veg, Delhi | ✅ |  |  | 0 | 4.8s |
| 40 | egg fried rice please | nonveg, no egg, Hyderabad | ✅ |  |  | 1 | 9.5s |
