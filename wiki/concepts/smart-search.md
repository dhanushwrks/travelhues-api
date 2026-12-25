# Search by meaning

`GET /planner/guide/search?q=quiet beaches` finds pages and trips by what they are about. `src/places/guide-search.ts`. For everyone, 30 a minute for one address, no account needed.

Answer: `{by, results: [{kind, item}]}`, best first, at most 12. `kind` is `state`, `sight`, `country`, `place` or `trip`; `item` is exactly what that kind's own list gives (`/planner/guide/states`, `india/places`, `places`, `/planner/catalog`), so the app reads it with what it has. `by` is `meaning`, or `words` when the AI was not used.

## How it works

- **What is searched**: 36 states (with the names of their festivals, food and arts), 231 sights, 10 countries, 58 places and the live trips. A paid trip is only found by its open days (`openDays`), a draft or a trip taken down never.
- **No table**: about 340 vectors of 768 numbers are kept in memory and in `guide-vectors.json` next to the store (`data/`). A vector belongs to the hash of its text; `sync` runs at the start and every ten minutes and only makes the missing ones, 50 at a time with a pause. The first time takes about five minutes; until half are there the search goes by words. The file can be deleted: it is made again.
- **What counts as found**: a score of at least 0.61 and within 0.03 of the best one; the best three may be further behind.
- **Without the AI** (no key, paused on the admin desk, limit reached, no answer in 3 s): every word must be in the page, names first. The route does not fail.

## Why this model

`gemini-embedding-001`, chosen on 26 December 2026 with 30 questions on our own pages, right answers written down first:

| Model | Right in the top five | First one right |
|---|---|---|
| `gte-small` (Supabase, used for [creators' days](pro-and-creator-days.md)) | 47% | 21 of 30 |
| `gemini-embedding-2` | 59% | 27 of 30 |
| `gemini-embedding-001` | 69% | 27 of 30 |

`gte-small` found almost nothing for Hindi and Hinglish. The limits were set on those 30 and then tried on 27 new questions: 44 of the 47 places shown were right (before the best three were always let in), and five questions about nothing we have ("home loan interest rate") found nothing. Real questions score 0.63 and up, nonsense 0.60 at most, so the margin is small: **changing the model means measuring both numbers again**. Weak: questions with several wishes at once ("easy trip with old parents, temples").

## Limits and privacy

- What people search for goes to Google with nothing about who asked. It is not logged. On Gemini's free plan Google may use it to improve its products; on the paid plan it does not.
- The free plan counts every text, 100 a minute. Repeated searches are answered from memory (the last 1,000).
- It does not count against a person's daily AI questions.
