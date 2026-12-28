// Patent Bar Quest plan engine.
// Pure functions: profile + attempts + completions in, schedule out. No I/O, no clock reads
// (callers pass `today`), so every rule here is unit-tested in engine.test.mjs.
// The formulas are documented on /about#algorithm and in the roadmap doc.

export const ENGINE_VERSION = '1.0';

// Topic map. `rel` is an INTERNAL relevance estimate (1-3) from how much of the tested source
// material each area covers. It is not an official USPTO weighting; the UI labels it as ours.
export const TOPICS = [
  { key: 'eligibility', name: 'Patentability 101', mpep: '2106', rel: 3 },
  { key: 'novelty', name: 'Novelty 102 (AIA)', mpep: '2150-2155', rel: 3 },
  { key: 'obviousness', name: 'Obviousness 103', mpep: '2141-2145', rel: 3 },
  { key: 'disclosure', name: 'Disclosure 112', mpep: '2161-2174', rel: 3 },
  { key: 'apps', name: 'Application types and filing', mpep: '201, 601', rel: 3 },
  { key: 'priority', name: 'Priority and benefit claims', mpep: '211-216', rel: 3 },
  { key: 'formalities', name: 'Formalities, fees and entity status', mpep: '509, 608', rel: 2 },
  { key: 'examination', name: 'Examination, office actions and replies', mpep: '700', rel: 3 },
  { key: 'restriction', name: 'Restriction', mpep: '800', rel: 2 },
  { key: 'ids', name: 'Duty of disclosure and IDS', mpep: '2001-2016, 609', rel: 2 },
  { key: 'appeals', name: 'Appeals and PTAB', mpep: '1200', rel: 2 },
  { key: 'postgrant', name: 'Post-grant: reissue, reexam, corrections', mpep: '1400, 2200, 2800', rel: 2 },
  { key: 'term', name: 'Patent term, PTA and PTE', mpep: '2700', rel: 2 },
  { key: 'maintenance', name: 'Maintenance fees', mpep: '2500', rel: 1 },
  { key: 'pct', name: 'PCT and international', mpep: '1800', rel: 2 },
  { key: 'design', name: 'Design and plant patents', mpep: '1500, 1600', rel: 1 },
  { key: 'ownership', name: 'Ownership and assignment', mpep: '300', rel: 1 },
  { key: 'ethics', name: 'Representation and ethics', mpep: '400; 37 CFR Part 11', rel: 2 },
  { key: 'deadlines', name: 'Deadlines and time computation', mpep: '710; 37 CFR 1.7, 1.136', rel: 2 },
];
const BY_KEY = Object.fromEntries(TOPICS.map((t) => [t.key, t]));
const BY_NAME = Object.fromEntries(TOPICS.map((t) => [t.name.toLowerCase(), t.key]));

// Maps any stored topic label (old starter-bank labels, review-sheet names) to a topic key.
export function topicKey(label = '', cite = '') {
  const l = String(label).trim().toLowerCase();
  if (BY_KEY[l]) return l;
  if (BY_NAME[l]) return BY_NAME[l];
  const c = String(cite);
  if (l === 'patentability' || l === 'patentability 101/102/103') {
    if (/\b101\b|2106/.test(c)) return 'eligibility';
    if (/\b103\b|214\d/.test(c)) return 'obviousness';
    return 'novelty';
  }
  const legacy = { applications: 'apps', appeals: 'appeals', corrections: 'postgrant', disclosure: 'disclosure', ethics: 'ethics', examination: 'examination', fees: 'formalities', international: 'pct', priority: 'priority', term: 'term' };
  if (legacy[l]) return legacy[l];
  const hit = TOPICS.find((t) => l && t.name.toLowerCase().includes(l));
  return hit ? hit.key : 'examination';
}
export const topicName = (k) => BY_KEY[k]?.name || k;

// ---------- dates (UTC calendar days, ISO yyyy-mm-dd) ----------
const DAY = 864e5;
export const toDay = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const iso = (d) => d.toISOString().slice(0, 10);
export const parse = (s) => new Date(s + 'T00:00:00Z');
export const addDays = (d, n) => new Date(d.getTime() + n * DAY);
export const daysBetween = (a, b) => Math.round((b - a) / DAY);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round = (x, p = 2) => Math.round(x * 10 ** p) / 10 ** p;

// ---------- mastery model ----------
export const HALF_LIFE_DAYS = 21; // older attempts count half as much every 21 days
export const PRIOR_WEIGHT = 4;    // pseudo-attempts shrinking small samples toward the prior

// Prior mean before any attempts, from the onboarding self-assessment.
export function priorFor(profile) {
  const f = profile?.answers?.patentFamiliarity;
  return f === 'none' ? 0.35 : f === 'some' ? 0.45 : f === 'solid' ? 0.6 : 0.5;
}

/**
 * Per-topic stats. attempts: [{topic, question_id, correct, confidence?, created_at}].
 * Returns { [key]: { n, c, mastery, lastDays, retention, errorRate, overconfidence, accuracy } }.
 */
export function topicStats(attempts, today, prior = 0.5) {
  const t0 = toDay(today);
  const acc = {};
  for (const k of Object.keys(BY_KEY)) acc[k] = { wn: 0, wc: 0, n: 0, c: 0, last: null, miss: {}, conf: [], confRight: 0 };
  for (const a of attempts) {
    const k = BY_KEY[a.topic] ? a.topic : topicKey(a.topic);
    const s = acc[k];
    const when = new Date(a.created_at);
    const age = Math.max(0, (t0 - toDay(when)) / DAY);
    const w = Math.pow(0.5, age / HALF_LIFE_DAYS);
    s.wn += w; s.wc += a.correct ? w : 0; s.n++; s.c += a.correct ? 1 : 0;
    if (!s.last || when > s.last) s.last = when;
    if (!a.correct) s.miss[a.question_id] = (s.miss[a.question_id] || 0) + 1;
    if (a.confidence) { s.conf.push(a.confidence / 3); s.confRight += a.correct ? 1 : 0; }
  }
  const out = {};
  for (const [k, s] of Object.entries(acc)) {
    const mastery = (s.wc + PRIOR_WEIGHT * prior) / (s.wn + PRIOR_WEIGHT);
    const lastDays = s.last ? Math.max(0, daysBetween(toDay(s.last), t0)) : null;
    const stab = 4 + 26 * mastery; // days for retention to fall to 1/e of mastery
    const retention = mastery * Math.exp(-(lastDays ?? 14) / stab);
    const missed = Object.values(s.miss);
    const errorRate = missed.length ? missed.filter((x) => x >= 2).length / missed.length : 0;
    const overconfidence = s.conf.length ? Math.max(0, s.conf.reduce((a, b) => a + b, 0) / s.conf.length - s.confRight / s.conf.length) : 0;
    out[k] = { n: s.n, c: s.c, accuracy: s.n ? s.c / s.n : null, mastery: round(mastery, 3), lastDays, retention: round(retention, 3), errorRate: round(errorRate, 3), overconfidence: round(overconfidence, 3), repeatMisses: missed.filter((x) => x >= 2).length };
  }
  return out;
}

export const WEIGHTS = { gap: 0.4, errors: 0.2, relevance: 0.15, urgency: 0.15, overconfidence: 0.1 };

/** Priority score P per topic, highest first, with the parts kept for the "why" text. */
export function priorities(stats, daysLeft) {
  const U = clamp(1 - daysLeft / 180, 0, 1);
  return TOPICS.map((t) => {
    const s = stats[t.key];
    const parts = { gap: 1 - s.retention, errors: s.errorRate, relevance: t.rel / 3, urgency: U, overconfidence: s.overconfidence };
    const score = Object.entries(WEIGHTS).reduce((sum, [k, w]) => sum + w * parts[k], 0);
    return { key: t.key, name: t.name, mpep: t.mpep, score: round(score, 4), parts, stats: s };
  }).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

/** One sentence explaining a recommendation, using the real numbers. */
export function reasonFor(p) {
  const s = p.stats, bits = [];
  if (s.n === 0) bits.push("you haven't practiced it yet");
  else bits.push(`your estimated mastery is ${Math.round(s.mastery * 100)}% (from ${s.n} answer${s.n === 1 ? '' : 's'})`);
  if (s.repeatMisses) bits.push(`you've missed ${s.repeatMisses} question${s.repeatMisses === 1 ? '' : 's'} more than once`);
  if (s.lastDays != null && s.lastDays >= 3) bits.push(`you last practiced it ${s.lastDays} days ago`);
  if (s.overconfidence >= 0.2) bits.push('your confidence has been running ahead of your accuracy');
  if (s.n === 0 && p.parts.relevance >= 1) bits.push('it covers a large share of the tested material (our estimate)');
  const list = bits.length > 1 ? bits.slice(0, -1).join(', ') + ' and ' + bits.at(-1) : bits[0];
  return `${p.name} (MPEP ${p.mpep}) is up today because ${list}.`;
}

// ---------- capacity ----------
export const HOURS_TO_READY = 300; // rough total prep hours for a beginner; tuned with real data later

export function resolveExamDate(profile, today) {
  if (profile?.exam_date) return parse(String(profile.exam_date).slice(0, 10));
  const weeks = clamp(Number(profile?.answers?.prepWeeks) || 16, 4, 104);
  return addDays(toDay(today), weeks * 7);
}

function studyDayMinutes(profile) {
  const days = (profile?.study_days?.length ? profile.study_days : [1, 2, 3, 4, 6]).map(Number);
  const weekly = clamp(Number(profile?.weekly_hours) || 8, 1, 60) * 60;
  // Even split of the stated weekly time across the chosen days; never more than stated.
  return { days: new Set(days), perDay: Math.floor(weekly / days.length), weekly };
}

/** Is the goal realistic? Returns hours needed vs available and alternatives. */
export function feasibility(profile, stats, today) {
  const exam = resolveExamDate(profile, today);
  const t0 = toDay(today);
  const daysLeft = Math.max(0, daysBetween(t0, exam));
  const avg = TOPICS.reduce((s, t) => s + stats[t.key].mastery, 0) / TOPICS.length;
  const needed = Math.round((1 - avg) / (1 - 0.35) * HOURS_TO_READY * 0.85 + HOURS_TO_READY * 0.15);
  const { days, perDay } = studyDayMinutes(profile);
  const off = new Set(profile?.unavailable || []);
  let mins = 0;
  for (let i = 0; i < daysLeft; i++) { const d = addDays(t0, i); if (days.has(d.getUTCDay()) && !off.has(iso(d))) mins += perDay; }
  const available = Math.round(mins / 60);
  const coverage = needed ? available / needed : 1;
  const weeksLeft = Math.max(1, daysLeft / 7);
  return {
    examDate: iso(exam), daysLeft, hoursNeeded: needed, hoursAvailable: available, coverage: round(coverage, 2),
    realistic: coverage >= 0.8,
    alternatives: coverage >= 0.8 ? [] : [
      { kind: 'more_hours', text: `Study about ${Math.ceil(needed / weeksLeft)} hours a week to be ready by ${iso(exam)}.` , weeklyHours: Math.ceil(needed / weeksLeft) },
      { kind: 'later_date', text: `Keep ${profile?.weekly_hours ?? 8} hours a week and aim for ${iso(addDays(t0, Math.ceil(needed / Math.max(1, Number(profile?.weekly_hours) || 8)) * 7))}.`, examDate: iso(addDays(t0, Math.ceil(needed / Math.max(1, Number(profile?.weekly_hours) || 8)) * 7)) },
    ],
  };
}

// ---------- schedule ----------
export function phaseFor(daysLeft, avgMastery) {
  if (daysLeft <= 28) return { key: 'exam', name: 'Exam mode', read: 0.1, practice: 0.7, review: 0.2 };
  if (daysLeft >= 56 && avgMastery < 0.6) return { key: 'build', name: 'Building', read: 0.5, practice: 0.35, review: 0.15 };
  return { key: 'practice', name: 'Practice', read: 0.25, practice: 0.55, review: 0.2 };
}

const MPEP_URL = 'https://www.uspto.gov/web/offices/pac/mpep/index.html';

/**
 * Builds the next `horizon` days of tasks.
 * completions: [{day:'yyyy-mm-dd', task_id, minutes}] — used to find missed work in the last 7 days.
 */
export function buildPlan({ profile, attempts = [], completions = [], today, horizon = 14 }) {
  const t0 = toDay(today);
  const stats = topicStats(attempts, t0, priorFor(profile));
  const feas = feasibility(profile, stats, t0);
  const exam = parse(feas.examDate);
  const avg = TOPICS.reduce((s, t) => s + stats[t.key].mastery, 0) / TOPICS.length;
  const ranked = priorities(stats, feas.daysLeft);
  const { days: studyDays, perDay, weekly } = studyDayMinutes(profile);
  const off = new Set(profile?.unavailable || []);
  const done = new Set(completions.map((c) => c.day + ':' + c.task_id));

  // Missed work from the last 7 days: rebuild those days' plans and see what wasn't finished.
  let missedMinutes = 0;
  if (profile?.created_at) {
    const start = toDay(new Date(profile.created_at));
    for (let i = 1; i <= 7; i++) {
      const d = addDays(t0, -i);
      if (d < start || !studyDays.has(d.getUTCDay()) || off.has(iso(d))) continue;
      for (const task of dayTasks(d, i, perDay, ranked, phaseFor(daysBetween(d, exam), avg), false)) {
        if (!done.has(iso(d) + ':' + task.id)) missedMinutes += task.minutes;
      }
    }
  }

  const days = [];
  let studyIndex = 0, buffersPlaced = 0, carried = missedMinutes;
  const used = {};
  const weekMinutes = {};
  for (let i = 0; i < horizon; i++) {
    const d = addDays(t0, i);
    const key = iso(d);
    if (d > exam) break;
    if (key === iso(exam)) { days.push({ date: key, kind: 'exam', tasks: [{ id: 'exam', type: 'exam', minutes: 0, title: 'Exam day', detail: 'Bring your ID, arrive early, two passes through every question, never leave one blank.' }] }); break; }
    if (!studyDays.has(d.getUTCDay()) || off.has(key)) { days.push({ date: key, kind: off.has(key) ? 'unavailable' : 'rest', tasks: [] }); continue; }
    const daysLeft = daysBetween(d, exam);
    const phase = phaseFor(daysLeft, avg);
    // Buffer: the last study day in each 14-day block (from plan start), or the first study day when work was missed.
    const blockEnd = isLastStudyDayOfBlock(d, t0, studyDays, off);
    const isBuffer = (carried > 0 && buffersPlaced === 0) || blockEnd;
    let tasks;
    if (isBuffer) {
      buffersPlaced++;
      const catchUp = Math.min(perDay, carried);
      tasks = [];
      if (catchUp > 0) tasks.push({ id: 'catchup', type: 'review', minutes: catchUp, title: 'Catch-up: work you missed this week', detail: `${catchUp} minutes of last week's plan, now reprioritized instead of piled onto one day.`, act: { type: 'quiz', n: Math.max(5, Math.round(catchUp / 2)), mode: 'p' } });
      const rest = perDay - catchUp;
      if (rest >= 10) tasks.push({ id: 'buffer-review', type: 'review', minutes: rest, title: 'Buffer day: error log and a mixed set', detail: 'Re-answer open misses without looking, then a short mixed set.', act: { type: 'page', page: 'errors' } });
      carried -= catchUp;
    } else {
      // Topics already given a main slot in this window step back (x0.88 per slot), so the plan spreads
      // across high-priority areas instead of cycling the same four before practice data arrives.
      const order = ranked.map((r) => ({ r, s: r.score * Math.pow(0.88, used[r.key] || 0) })).sort((a, b) => b.s - a.s || a.r.key.localeCompare(b.r.key)).map((x) => x.r);
      tasks = dayTasks(d, 0, perDay, order, phase, true, studyIndex, ranked);
      const main = tasks.find((t) => t.type === 'read' || t.type === 'practice');
      if (main) used[main.topic] = (used[main.topic] || 0) + 1;
    }
    studyIndex++;
    const wk = iso(addDays(d, -((d.getUTCDay() + 6) % 7)));
    weekMinutes[wk] = (weekMinutes[wk] || 0) + tasks.reduce((s, t) => s + t.minutes, 0);
    days.push({ date: key, kind: isBuffer ? 'buffer' : 'study', phase: phase.key, tasks: tasks.map((t) => ({ ...t, done: done.has(key + ':' + t.id) })) });
  }

  // Never more than the stated weekly hours: scale a week down if a buffer pushed it over.
  for (const day of days) {
    const d = parse(day.date), wk = iso(addDays(d, -((d.getUTCDay() + 6) % 7)));
    if (weekMinutes[wk] > weekly) {
      const f = weekly / weekMinutes[wk];
      day.tasks.forEach((t) => { t.minutes = Math.max(5, Math.floor(t.minutes * f)); });
    }
  }

  return {
    version: ENGINE_VERSION,
    generatedFor: iso(t0),
    feasibility: feas,
    phase: phaseFor(feas.daysLeft, avg),
    weeklyMinutes: weekly,
    missedMinutes,
    topics: ranked.map((p) => ({ key: p.key, name: p.name, mpep: p.mpep, score: p.score, mastery: p.stats.mastery, accuracy: p.stats.accuracy, n: p.stats.n, lastDays: p.stats.lastDays, reason: reasonFor(p) })),
    readiness: readiness(attempts, stats, t0),
    days,
  };
}

function isLastStudyDayOfBlock(d, t0, studyDays, off) {
  const idx = daysBetween(t0, d);
  const blockEnd = addDays(t0, Math.floor(idx / 14) * 14 + 13);
  for (let x = addDays(d, 1); x <= blockEnd; x = addDays(x, 1)) if (studyDays.has(x.getUTCDay()) && !off.has(iso(x))) return false;
  return true;
}

function dayTasks(d, studyIndex, perDay, ranked, phase, withReason, reviewIndex = studyIndex, base = ranked) {
  // Interleave: main topic from the top of the (rotated) ranking, review topic cycling through the rest.
  const top = ranked.slice(0, 4), main = top[studyIndex % top.length];
  const rest = base.filter((r) => r.key !== main.key).slice(3);
  const review = rest[reviewIndex % Math.max(1, rest.length)] || base.at(-1);
  const readMin = Math.round(perDay * phase.read), revMin = Math.round(perDay * phase.review), pracMin = perDay - readMin - revMin;
  const tasks = [];
  const why = withReason ? reasonFor(main) : '';
  if (phase.key === 'exam' && perDay >= 120 && [2, 6].includes(d.getUTCDay())) {
    return [{ id: 'sim', type: 'simulation', minutes: perDay, title: 'Timed mixed set under exam conditions', detail: `${Math.round(perDay / 3.6)} questions at exam pace (3.6 minutes each), MPEP only.`, act: { type: 'quiz', n: Math.round(perDay / 3.6), mode: 't' }, reason: 'Final four weeks: full timed sets twice a week build pacing.' }];
  }
  if (readMin >= 10) tasks.push({ id: 'read-' + main.key, type: 'read', topic: main.key, minutes: readMin, title: `Read: ${main.name}`, detail: `MPEP ${main.mpep}. Write five bullet points in your own words.`, act: { type: 'link', url: MPEP_URL, label: 'Open the MPEP' }, reason: why });
  if (pracMin >= 5) tasks.push({ id: 'practice-' + main.key, type: 'practice', topic: main.key, minutes: pracMin, title: `Practice: ${main.name}`, detail: `${Math.max(3, Math.round(pracMin / 2.5))} questions, untimed, read every explanation.`, act: { type: 'quiz', n: Math.max(3, Math.round(pracMin / 2.5)), mode: 'p', topic: main.key }, reason: readMin >= 10 ? '' : why });
  if (revMin >= 5) tasks.push({ id: 'review-' + review.key, type: 'review', topic: review.key, minutes: revMin, title: `Mixed review: ${review.name}`, detail: 'A few questions from an older topic, so it doesn\'t fade.', act: { type: 'quiz', n: Math.max(2, Math.round(revMin / 2.5)), mode: 'p', topic: review.key }, reason: withReason ? (review.stats.lastDays == null ? `Spaced review: you haven't practiced ${review.name} yet, so this is a first look.` : `Spaced review: ${review.name} was last practiced ${review.stats.lastDays} day${review.stats.lastDays === 1 ? '' : 's'} ago.`) : '' });
  return tasks;
}

/** Transparent readiness metrics. Never a pass probability. */
export function readiness(attempts, stats, today) {
  const scored = attempts.filter((a) => a.mode !== 'diagnostic').sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const last = scored.slice(0, 50), prev = scored.slice(50, 100);
  const pct = (xs) => (xs.length ? Math.round(xs.filter((a) => a.correct).length / xs.length * 100) : null);
  const timed = scored.filter((a) => a.mode === 'timed').slice(0, 50);
  const covered = TOPICS.filter((t) => stats[t.key].n >= 5).length;
  return {
    recentAccuracy: pct(last), recentCount: last.length,
    previousAccuracy: pct(prev),
    timedAccuracy: pct(timed), timedCount: timed.length,
    topicsCovered: covered, topicsTotal: TOPICS.length,
    passLine: 70, // 63 of 90 scored questions
    note: 'Metrics from your own answers. Not a prediction of your exam result.',
  };
}
