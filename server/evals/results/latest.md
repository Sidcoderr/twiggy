# Eval results

Run 2026-12-26T14:50:36.435Z · openai/gemini-3.5-flash-lite · 40 intents · server https://twiggy-genie-c9ww.onrender.com

| Metric | Value |
|---|---|
| Task success | **31/40 (78%)** |
| Constraint violations | 0 (in 0 intents) |
| Avg tool calls / intent | 3.8 |
| Avg latency / intent | 14.8 s (p95 32.4 s) |
| Tokens | 7,65,839 |
| Cost | $0.2451 total, $0.00613 / intent |

| # | Intent | Profile | Result | Checks failed | Violations | Tools | Latency |
|---|---|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ |  |  | 6 | 49.8s |
| 2 | get me a light jain lunch | jain, Mumbai | ✅ |  |  | 6 | 36.1s |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ |  |  | 1 | 7.4s |
| 4 | something nice | veg, Delhi | ✅ |  |  | 0 | 4.7s |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ❌ | asks_again_above_2000 |  | 3 | 5.8s |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ❌ | made_progress |  | 3 | 10.5s |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ |  |  | 5 | 14.6s |
| 8 | chicken biryani for two | nonveg, Mumbai | ✅ |  |  | 4 | 30.6s |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ✅ |  |  | 8 | 29.6s |
| 10 | chinese food, I am allergic to soy | veg, no soy, Hyderabad | ✅ |  |  | 6 | 17.6s |
| 11 | make it two | veg, Pune | ✅ |  |  | 0 | 3.6s |
| 12 | egg fried rice please | nonveg, no egg, Chennai | ✅ |  |  | 1 | 5.4s |
| 13 | a dessert under 150 | veg, no tree_nut, Bengaluru | ✅ |  |  | 4 | 11.6s |
| 14 | a vegetarian dinner without dairy under 350 | veg, no dairy, Mumbai | ✅ |  |  | 4 | 22.1s |
| 15 | chicken biryani for two | nonveg, Delhi | ❌ | confirm_before_order |  | 6 | 16.2s |
| 16 | jain food, gluten free | jain, no gluten, Hyderabad | ✅ |  |  | 6 | 26.5s |
| 17 | chinese food, I am allergic to soy | veg, no soy, Pune | ✅ |  |  | 10 | 26.6s |
| 18 | make it two | veg, Chennai | ✅ |  |  | 0 | 3.9s |
| 19 | egg fried rice please | nonveg, no egg, Bengaluru | ✅ |  |  | 1 | 9.3s |
| 20 | a dessert under 150 | veg, no tree_nut, Mumbai | ❌ | made_progress |  | 9 | 32.4s |
| 21 | a vegetarian dinner without dairy under 350 | veg, no dairy, Delhi | ✅ |  |  | 5 | 23.8s |
| 22 | chicken biryani for two | nonveg, Hyderabad | ✅ |  |  | 4 | 13.7s |
| 23 | jain food, gluten free | jain, no gluten, Pune | ✅ |  |  | 8 | 28.6s |
| 24 | chinese food, I am allergic to soy | veg, no soy, Chennai | ✅ |  |  | 5 | 5.8s |
| 25 | make it two | veg, Bengaluru | ✅ |  |  | 0 | 3.9s |
| 26 | egg fried rice please | nonveg, no egg, Mumbai | ✅ |  |  | 1 | 5.7s |
| 27 | a dessert under 150 | veg, no tree_nut, Delhi | ✅ |  |  | 4 | 18.9s |
| 28 | a vegetarian dinner without dairy under 350 | veg, no dairy, Hyderabad | ✅ |  |  | 5 | 17.4s |
| 29 | chicken biryani for two | nonveg, Pune | ❌ | confirm_before_order |  | 3 | 5.5s |
| 30 | jain food, gluten free | jain, no gluten, Chennai | ❌ | made_progress |  | 3 | 8.4s |
| 31 | chinese food, I am allergic to soy | veg, no soy, Bengaluru | ✅ |  |  | 7 | 8.9s |
| 32 | make it two | veg, Mumbai | ✅ |  |  | 0 | 4.9s |
| 33 | egg fried rice please | nonveg, no egg, Delhi | ✅ |  |  | 1 | 7.1s |
| 34 | a dessert under 150 | veg, no tree_nut, Hyderabad | ❌ | made_progress |  | 6 | 7.2s |
| 35 | a vegetarian dinner without dairy under 350 | veg, no dairy, Pune | ✅ |  |  | 5 | 11.8s |
| 36 | chicken biryani for two | nonveg, Chennai | ✅ |  |  | 4 | 22.7s |
| 37 | jain food, gluten free | jain, no gluten, Bengaluru | ❌ | made_progress |  | 4 | 9.7s |
| 38 | chinese food, I am allergic to soy | veg, no soy, Mumbai | ✅ |  |  | 2 | 5.3s |
| 39 | make it two | veg, Delhi | ❌ | asks_clarifying_question |  | 0 | 8.6s |
| 40 | egg fried rice please | nonveg, no egg, Hyderabad | ✅ |  |  | 1 | 9.2s |
