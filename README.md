# Patent Bar Quest: Case Study

**Live:** [patentbarquest.com](https://patentbarquest.com) · Created by Abel Adem

[![Engine tests](https://github.com/Abeladem24/patent-bar-quest-case-study/actions/workflows/engine-tests.yml/badge.svg)](https://github.com/Abeladem24/patent-bar-quest-case-study/actions/workflows/engine-tests.yml) · **Run the scheduling engine yourself:** [`engine/`](engine/) (no dependencies, `npm test`)

Patent Bar Quest is a free, adaptive study platform for the USPTO registration exam (the "patent bar"). Each user gets a day-by-day study plan built from their background, exam date and real weekly availability. The plan re-ranks topics after every practice session, so time goes to what the user is weakest at, forgetting fastest, or most likely to see on the exam.

This repository describes how the platform is designed and includes the full, runnable study-plan engine. The rest of the application source is kept private.

| Welcome and setup guide | Sample study schedule | Practice with confidence ratings |
|---|---|---|
| ![Welcome page](docs/screenshots/welcome.jpg) | ![Schedule](docs/screenshots/schedule.jpg) | ![Practice question](docs/screenshots/practice.jpg) |

---

## The problem

Most patent bar prep is a fixed syllabus: the same 80-hour course for an engineer with IP experience and a student who has never opened the MPEP. Three problems follow:

- **Time is wasted on what people already know**, while weak topics get the same attention as strong ones.
- **Plans ignore real schedules.** A plan that assumes 20 hours a week fails someone who has 6.
- **Question quality is hard to judge.** Many free question sets predate the America Invents Act, so their answers are wrong under current law, and nothing tells the user.

## What the platform does

| Area | What users get |
|---|---|
| Onboarding | Four short sections: background, exam goal, availability, learning preferences |
| Diagnostic | Optional 22–25 question placement set across topics, with confidence ratings; beginners can skip it |
| Adaptive plan | Daily missions with a written reason for each, a three-week schedule, buffer days for missed work |
| Feasibility check | Flags an unrealistic exam date and offers two concrete alternatives |
| Practice | Timed and untimed sets, per-question timing and confidence, an error log |
| Progress | Per-topic mastery, readiness metrics, streaks and XP |
| Question bank | Questions drafted from primary sources, each labeled with how it was reviewed |
| Support | In-app Comms Center with threaded replies and email notifications |
| Install | Progressive web app: installable from Chrome or Edge, opens offline |

## Architecture

```mermaid
flowchart LR
    U[User's browser<br/>study app + Next.js pages<br/>service worker] -->|HTTPS| V[Vercel<br/>Next.js server<br/>API routes]
    V -->|SQL over the Supabase API<br/>row-level security| S[(Supabase Postgres)]
    U -->|sign-in| A[Supabase Auth<br/>email + Google OAuth]
    A --> S
    V -->|transactional email| R[Resend]
    A -->|auth email via SMTP| R
    Q[Question pipeline<br/>drafting, review, critique] -->|reviewed questions| G[Review sheet<br/>Publish tab]
    C[Vercel Cron<br/>daily import] -->|reads| G
    C --> S
```

| Layer | Technology | Why |
|---|---|---|
| Frontend | Next.js 14 (React), plus a fast standalone study app | Server-rendered account and admin pages; a lightweight client for the daily study loop |
| Backend | Next.js API routes on Vercel | One codebase for pages and APIs; zero-ops hosting and instant rollbacks |
| Database | Supabase Postgres | Relational data (users, attempts, questions) with access rules enforced in the database itself |
| Auth | Supabase Auth with Google OAuth | Hashed passwords and session handling without custom crypto |
| Email | Resend on a verified domain (SPF, DKIM, DMARC) | Reliable delivery for sign-up, reset and support emails |
| Validation | Zod schemas on every write endpoint | Rejects malformed or oversized input before it reaches the database |
| Offline | Web app manifest and service worker | Installable app that still opens without a connection |

## How the adaptive plan works

The plan engine is a pure, unit-tested module. Given a user's profile and answer history, it returns the same plan every time, which makes it easy to test and to explain.

**1. Mastery per topic.** Each answer is weighted by recency with a 21-day half-life, then blended with a prior from the user's background:

```
weight(answer) = 0.5 ^ (age_in_days / 21)
mastery = (weighted_correct + 4 × prior) / (weighted_total + 4)
```

The prior keeps a single lucky or unlucky answer from swinging the estimate.

**2. Retention.** Knowledge decays with time since last practice, and stronger mastery decays more slowly:

```
retention = mastery × e^( −days_since_practice / (4 + 26 × mastery) )
```

**3. Priority.** Each of 19 exam topics gets a score:

| Factor | Weight |
|---|---|
| Knowledge gap (1 − retention) | 0.40 |
| Repeated errors on the same topic | 0.20 |
| Exam relevance of the topic | 0.15 |
| Urgency (time since last practice) | 0.15 |
| Overconfidence (wrong answers marked "Sure") | 0.10 |

**4. Scheduling.** Weekly hours are split across the user's chosen study days, skipping dates they marked unavailable. A topic that already got a main slot is penalized (×0.88 per slot), so the plan rotates across topics instead of fixating on one. Every 14 days there is a buffer day, moved earlier if work was missed. The plan moves through build, practice and exam phases as the date approaches.

**5. Honest readiness.** The plan reports measurable signals (recent accuracy, topics covered, hours logged) and never shows a made-up "chance of passing."

The engine ([source and tests](engine/)) ships with automated tests covering, among other things: weekly hour caps across 50 generated profiles, unavailable dates, unrealistic exam dates, missed-work recovery, ranking of weak and stale topics, and recency weighting.

## Question quality pipeline

```mermaid
flowchart TD
    D[Drafting<br/>from MPEP, 35 U.S.C., 37 CFR<br/>and USPTO-released exams] --> Q[Review queue]
    Q --> R[Reviewer<br/>derives the answer from the source<br/>before reading the key]
    R -->|reject| X[Rejected]
    R -->|approve| C[Independent critic<br/>scores out of 100]
    C -->|95+ and no open issues| P[Published]
    C -->|below 95| F[Sent back with notes]
    F --> R
    F -->|3 failed rounds| X
    P --> I[Daily import to the live site]
```

- **Primary sources only.** Questions come from the MPEP, the patent statutes and rules, and the USPTO's own released exams. Commercial prep material and recalled live-exam content are excluded.
- **Independent critique.** The critic re-derives every answer without seeing the reviewer's reasoning and scores against a written rubric: legal accuracy 40, single defensible answer 20, explanation 15, clarity 10, citation 10, exam style 5. A legal error caps the score at 50; a second defensible answer caps it at 70.
- **Rule-change watch.** The pipeline checks the USPTO's MPEP and exam pages for revisions and flags any affected question for recheck.
- **Transparent labels.** Every question shows how it was reviewed: *Unverified*, *AI-reviewed* or *Human-verified*. Every edit is logged in a public correction history.
- **Coverage target.** About 80 published questions per topic, roughly 1,500 total, then maintenance mode.

## Design decisions and trade-offs

**Privacy is enforced by the database, not the application.**
Every user-owned table has row-level security keyed to the signed-in user, and study-data routes call the database with the user's own session rather than an admin key. *Trade-off:* policies have to be written and tested carefully, and some admin queries need a separate privileged path. *Why:* an application bug can't leak another user's progress, because the database refuses the rows.

**A deterministic, explainable model instead of a black box.**
The plan comes from hand-tuned weights and closed-form formulas rather than a trained model. *Trade-off:* the weights are informed estimates, not fitted to outcome data yet. *Why:* there is no outcome data at launch, every recommendation can be explained in one sentence, and the behavior is fully unit-testable. The weights are isolated in one constant so they can be refit once real pass/fail data exists.

**No pass probability.**
Readiness is shown as accuracy, coverage and hours. *Trade-off:* less satisfying than "you have an 82% chance." *Why:* any probability shown now would be invented, and a false sense of readiness is the most expensive mistake a test-prep product can make.

**A hybrid frontend, kept on purpose for now.**
The daily study loop is a lightweight standalone client; accounts, onboarding and admin are Next.js pages; a small bridge connects them. *Trade-off:* two frontend styles to maintain, which is technical debt. *Why:* the study client already worked and is fast offline; rewriting it would have delayed launch. Migrating it into React components is on the roadmap.

**Managed services over self-hosting.**
Hosting, database, auth and email are rented (Vercel, Supabase, Resend). *Trade-off:* vendor lock-in and dependence on their uptime. *Why:* security patches, backups, TLS and email reputation are handled by specialists, which is the right call for a small team.

**Questions are labeled by how they were checked.**
Unverified, AI-reviewed and human-verified are separate states in the schema, and the import job can never downgrade a human-verified question. *Trade-off:* a visible "AI-reviewed" label is less impressive than calling everything verified. *Why:* in legal education, a wrong answer presented as authoritative does real harm, and transparent labels keep trust when errors surface.

**Server-side metadata, client-side scoring.**
When an answer is saved, its topic is looked up from the question bank on the server, so a client can't mislabel its history. Correctness is checked in the browser for instant feedback. *Trade-off:* a user could falsify their own practice record. *Why:* that only affects their own plan, with no effect on anyone else, so the speed of instant feedback wins.

## Under the hood: selected code

Short excerpts from the production codebase, lightly trimmed.

### 1. Recency-weighted mastery and a forgetting curve

Every answer is weighted by age with a 21-day half-life, blended with a background prior, then decayed by time since last practice. Stronger topics decay more slowly.

```js
// lib/engine.mjs
for (const a of attempts) {
  const s = acc[topicOf(a)];
  const age = Math.max(0, (t0 - toDay(new Date(a.created_at))) / DAY);
  const w = Math.pow(0.5, age / HALF_LIFE_DAYS);          // 21-day half-life
  s.wn += w; s.wc += a.correct ? w : 0;
  if (!a.correct) s.miss[a.question_id] = (s.miss[a.question_id] || 0) + 1;
  if (a.confidence) { s.conf.push(a.confidence / 3); s.confRight += a.correct ? 1 : 0; }
}
// ...per topic:
const mastery   = (s.wc + PRIOR_WEIGHT * prior) / (s.wn + PRIOR_WEIGHT);
const stab      = 4 + 26 * mastery;                          // days until retention falls to 1/e
const retention = mastery * Math.exp(-(lastDays ?? 14) / stab);
const overconfidence = Math.max(0, mean(s.conf) - s.confRight / s.conf.length);
```

### 2. A transparent, weighted priority score

The score keeps its parts, so every recommendation can explain itself with real numbers.

```js
export const WEIGHTS = { gap: 0.4, errors: 0.2, relevance: 0.15, urgency: 0.15, overconfidence: 0.1 };

export function priorities(stats, daysLeft) {
  const U = clamp(1 - daysLeft / 180, 0, 1);
  return TOPICS.map((t) => {
    const s = stats[t.key];
    const parts = { gap: 1 - s.retention, errors: s.errorRate, relevance: t.rel / 3,
                    urgency: U, overconfidence: s.overconfidence };
    const score = Object.entries(WEIGHTS).reduce((sum, [k, w]) => sum + w * parts[k], 0);
    return { key: t.key, name: t.name, score, parts, stats: s };
  }).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key)); // deterministic ties
}
```

Rendered for the user as, for example: *"Disclosure 112 (MPEP 2161–2174) is up today because your estimated mastery is 42% (from 12 answers), you've missed 2 questions more than once and you last practiced it 9 days ago."*

### 3. Rotation without starving topics

A topic that already received a main study slot in the planning window is discounted geometrically, which spreads coverage across all high-priority topics instead of repeating the top one.

```js
const order = ranked
  .map((r) => ({ r, s: r.score * Math.pow(0.88, used[r.key] || 0) }))
  .sort((a, b) => b.s - a.s || a.r.key.localeCompare(b.r.key))
  .map((x) => x.r);
```

### 4. Feasibility with concrete alternatives

```js
const needed    = Math.round((1 - avgMastery) / (1 - 0.35) * HOURS_TO_READY * 0.85 + HOURS_TO_READY * 0.15);
const available = /* minutes on the user's study days, minus unavailable dates */ mins / 60;
return {
  realistic: available / needed >= 0.8,
  alternatives: realistic ? [] : [
    { kind: 'more_hours', weeklyHours: Math.ceil(needed / weeksLeft) },
    { kind: 'later_date', examDate: iso(addDays(today, Math.ceil(needed / weeklyHours) * 7)) },
  ],
};
```

### 5. Property-style tests for the scheduler

A seeded random generator produces 50 profiles (random study days, 1–30 hours, up to 120 past answers, random exam dates). For every week of every plan, scheduled minutes must stay under the user's stated hours.

```js
test('never schedules more weekly minutes than stated, across 50 generated profiles', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 50; i++) {
    const days  = [0, 1, 2, 3, 4, 5, 6].filter(() => rnd() > 0.4); if (!days.length) days.push(3);
    const hours = 1 + Math.floor(rnd() * 30);
    const attempts = Array.from({ length: Math.floor(rnd() * 120) }, () =>
      att(TOPICS[Math.floor(rnd() * TOPICS.length)].key, rnd() > 0.45, Math.floor(rnd() * 60)));
    const plan = buildPlan({ profile: profile({ weekly_hours: hours, study_days: days, /* ... */ }),
                             attempts, today: TODAY, horizon: 28 });
    for (const [wk, m] of Object.entries(weekMinutes(plan)))
      assert.ok(m <= hours * 60, `profile ${i} week ${wk}: ${m} > ${hours * 60}`);
  }
});
```

Other tests cover chosen days and blackout dates, unrealistic exam dates, missed work moving to a buffer day, weak and stale topics ranking first, exam-day cutoff, non-probabilistic readiness, legacy topic mapping and recency weighting.

### 6. Database-enforced privacy

Access rules live in Postgres, so a bug in application code still cannot expose another user's records.

```sql
alter table public.attempts enable row level security;
create policy "attempts read own"   on public.attempts for select using (user_id = auth.uid());
create policy "attempts insert own" on public.attempts for insert with check (user_id = auth.uid());
create policy "study_profiles own"  on public.study_profiles
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
```

### 7. A write endpoint, end to end

Study-data routes use the signed-in user's own RLS-scoped session (never an elevated key), check the request origin, validate with a schema, and look up question metadata on the server.

```js
// lib/study.js
export async function studyUser(req, { write = false } = {}) {
  if (write && !sameOrigin(req)) return { error: fail('Forbidden', 403) };
  const { supabase, user } = await getSession();
  if (!user) return { error: fail('Please sign in', 401) };
  return { supabase, user };                 // RLS-scoped client
}

// lib/validate.js
export const attemptsSchema = z.object({
  mode: z.enum(['diagnostic', 'practice', 'timed', 'review']),
  items: z.array(z.object({
    question_id: z.string().trim().min(1).max(40),
    correct: z.boolean(),
    seconds: z.number().int().min(0).max(7200).nullable().optional(),
    confidence: z.number().int().min(1).max(3).nullable().optional(),
  })).max(120),
});

// app/api/attempts/route.js
export async function POST(req) {
  const { supabase, user, error } = await studyUser(req, { write: true }); if (error) return error;
  const parsed = attemptsSchema.safeParse(await readJson(req, 60000));
  if (!parsed.success) return fail('Invalid attempts');
  const ids = [...new Set(parsed.data.items.map((i) => i.question_id))];
  const { data: qs } = await supabase.from('questions').select('id,topic,cite').in('id', ids);
  // topic is derived from the question bank, not taken from the client
  ...
}
```

### 8. Secured scheduled import

The daily job that publishes reviewed questions refuses any caller without the secret, only reads from an allow-listed source, and never downgrades a human-verified question.

```js
export async function GET(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return fail('Unauthorized', 401);
  const url = process.env.PUBLISH_CSV_URL;
  if (!url || !/^https:\/\/docs\.google\.com\/spreadsheets\//.test(url)) return fail('Not configured', 500);
  // ...parse rows; publish only Status "Ready to publish", critic score 95-100, no open issues
  if (prev?.review_level === 'human') skipped.push({ id: q.id, reason: 'already human-verified' });
}
```

### By the numbers

| | |
|---|---|
| API routes | 19 |
| Database tables with row-level security | 12 |
| Exam topics modeled | 19 |
| Scheduler unit tests | 12 (including a 50-profile property test), run in CI on Node 18, 20 and 22 |
| Question review rubric | 6 weighted criteria, 100 points, 95 to publish |

## Data model

| Table | Holds |
|---|---|
| `profiles` | Display name, role (user or admin), notification settings |
| `study_profiles` | Background answers, exam date, weekly hours, study days, session length |
| `questions` | Prompt, choices, answer, explanation, citation, topic, difficulty, review level |
| `attempts` | One row per answer: question, correct or not, seconds, confidence, mode |
| `plan_completions` | Which daily missions a user checked off |
| `tickets`, `ticket_messages` | Support conversations |
| `question_revisions` | Before-and-after history of every question change |

Every user-owned row carries the user's ID, and row-level security policies in Postgres only return a user's own rows. Topic and question metadata for attempts are derived on the server from the questions table, never trusted from the client.

## Security

- HTTPS everywhere, with HSTS, `X-Frame-Options: DENY`, `nosniff` and a strict referrer policy
- Row-level security on every user table; study-data APIs run with the user's own database session, not an elevated key
- Admin actions re-check the user's role on the server before running
- Same-origin checks on state-changing requests, and rate limiting on message submission
- Schema validation and length limits on every input; a honeypot field on the contact form
- Secrets live in the host's environment settings, never in the codebase
- The scheduled import endpoint requires a secret bearer token
- Email domain authenticated with SPF, DKIM and DMARC

## Roadmap

- Full-length 100-question exam simulator with real timing
- Flashcards with spaced repetition
- MPEP navigator and glossary
- More human-verified questions
- An AI tutor with usage limits
