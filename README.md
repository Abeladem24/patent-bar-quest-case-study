# Patent Bar Quest: Case Study

**Live:** [patentbarquest.com](https://patentbarquest.com) · Created by Abel Adem

Patent Bar Quest is a free, adaptive study platform for the USPTO registration exam (the "patent bar"). Each user gets a day-by-day study plan built from their background, exam date and real weekly availability. The plan re-ranks topics after every practice session, so time goes to what the user is weakest at, forgetting fastest, or most likely to see on the exam.

This repository describes how the platform is designed. The application source is kept private.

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

The engine ships with automated tests covering, among other things: weekly hour caps across 50 generated profiles, unavailable dates, unrealistic exam dates, missed-work recovery, ranking of weak and stale topics, and recency weighting.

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
