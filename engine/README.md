# Study plan engine

The scheduling core of [patentbarquest.com](https://patentbarquest.com): a pure, dependency-free JavaScript module that turns a learner's profile and answer history into a day-by-day study plan.

```bash
cd engine
npm test       # 12 tests, Node 18+
npm run demo   # prints a sample week with the reason for each task
```

No install step: it uses only Node's built-in test runner.

## What it does

| Step | Function | Idea |
|---|---|---|
| Mastery | `topicStats` | Recency-weighted accuracy (21-day half-life) blended with a background prior |
| Retention | `topicStats` | Exponential decay since last practice; stronger topics decay more slowly |
| Priority | `priorities` | Weighted sum of gap, repeat errors, exam relevance, urgency and overconfidence |
| Explanation | `reasonFor` | One sentence per recommendation, built from the actual numbers |
| Feasibility | `feasibility` | Hours needed vs. hours available, with two concrete alternatives if short |
| Schedule | `buildPlan` | Fits tasks into chosen days and session length, rotates topics, adds buffer days |
| Readiness | `readiness` | Measurable signals only, never a pass probability |

## Sample output

```
Phase: Building   Weekly budget: 480 min
Feasibility: needs ~257 h, has ~238 h -> realistic

2027-01-05  STUDY
    48 min  Read: Disclosure 112
            why: Disclosure 112 (MPEP 2161-2174) is up today because your estimated mastery
                 is 40% (from 6 answers), you've missed 2 questions more than once, you last
                 practiced it 12 days ago and your confidence has been running ahead of your accuracy.
    34 min  Practice: Disclosure 112
    14 min  Mixed review: Obviousness 103
            why: Spaced review: Obviousness 103 was last practiced 5 days ago.
2027-01-07  UNAVAILABLE
```

## Design properties

- **Deterministic.** Same inputs, same plan. Ties break by topic key, so tests are stable.
- **Pure.** No I/O, clock or randomness inside; `today` is passed in. That makes every rule testable.
- **Explainable.** Scores keep their component parts, so the UI can say why a topic was chosen.

## Tests

| Test | Checks |
|---|---|
| Weekly cap, 50 generated profiles | Scheduled minutes never exceed stated hours, for random days, hours, histories and dates |
| Chosen days and blackout dates | Tasks land only on selected weekdays and never on unavailable dates |
| Unrealistic date | Flagged, with exactly two alternatives |
| Generous date | Marked realistic |
| Missed work | Moves to a buffer day |
| Weak and stale topics | Rank first |
| Reasons | Include real numbers; read naturally for untouched topics |
| Exam day | Plan stops at the exam |
| Readiness | Never reports a probability |
| Legacy labels | Old topic names map to the current taxonomy |
| Recency | Recent answers outweigh old ones |
