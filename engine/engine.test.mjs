import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, topicStats, priorities, feasibility, topicKey, TOPICS, iso, addDays, parse } from './engine.mjs';

const TODAY = parse('2027-01-04'); // a Monday
const profile = (o = {}) => ({ exam_date: '2027-06-30', weekly_hours: 8, study_days: [1, 2, 3, 4, 6], session_minutes: 60, unavailable: [], answers: {}, created_at: '2026-12-20T00:00:00Z', ...o });
const att = (topic, correct, daysAgo, extra = {}) => ({ topic, question_id: extra.q || topic + Math.random(), correct, created_at: addDays(TODAY, -daysAgo).toISOString(), mode: 'practice', ...extra });

const weekMinutes = (plan) => {
  const w = {};
  for (const d of plan.days) { const dt = parse(d.date), k = iso(addDays(dt, -((dt.getUTCDay() + 6) % 7))); w[k] = (w[k] || 0) + d.tasks.reduce((s, t) => s + t.minutes, 0); }
  return w;
};

test('never schedules more weekly minutes than stated, across 50 generated profiles', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 50; i++) {
    const days = [0, 1, 2, 3, 4, 5, 6].filter(() => rnd() > 0.4); if (!days.length) days.push(3);
    const hours = 1 + Math.floor(rnd() * 30);
    const attempts = Array.from({ length: Math.floor(rnd() * 120) }, () => att(TOPICS[Math.floor(rnd() * TOPICS.length)].key, rnd() > 0.45, Math.floor(rnd() * 60)));
    const completions = rnd() > 0.5 ? [] : [{ day: '2027-01-01', task_id: 'x', minutes: 30 }];
    const p = profile({ weekly_hours: hours, study_days: days, exam_date: iso(addDays(TODAY, 20 + Math.floor(rnd() * 300))) });
    const plan = buildPlan({ profile: p, attempts, completions, today: TODAY, horizon: 28 });
    for (const [wk, m] of Object.entries(weekMinutes(plan))) assert.ok(m <= hours * 60, `profile ${i} week ${wk}: ${m} > ${hours * 60}`);
  }
});

test('only schedules on chosen days and skips unavailable dates', () => {
  const plan = buildPlan({ profile: profile({ study_days: [2, 4], unavailable: ['2027-01-07'] }), today: TODAY });
  for (const d of plan.days) {
    const dow = parse(d.date).getUTCDay();
    if (d.tasks.length) assert.ok([2, 4].includes(dow), d.date);
    if (d.date === '2027-01-07') assert.equal(d.tasks.length, 0);
  }
});

test('an unrealistic exam date is flagged with two alternatives', () => {
  const f = feasibility(profile({ exam_date: '2027-02-01', weekly_hours: 3 }), topicStats([], TODAY), TODAY);
  assert.equal(f.realistic, false);
  assert.equal(f.alternatives.length, 2);
  assert.ok(f.alternatives[0].weeklyHours > 3);
  assert.ok(f.alternatives[1].examDate > '2027-02-01');
});

test('a generous timeline is realistic', () => {
  const f = feasibility(profile({ exam_date: '2027-12-31', weekly_hours: 12 }), topicStats([], TODAY), TODAY);
  assert.equal(f.realistic, true);
});

test('missed work goes to a buffer day, not stacked onto the next day', () => {
  const p = profile({ created_at: '2026-12-01T00:00:00Z' });
  const withMiss = buildPlan({ profile: p, today: TODAY, completions: [] });
  assert.ok(withMiss.missedMinutes > 0);
  const firstStudy = withMiss.days.find((d) => d.tasks.length);
  assert.equal(firstStudy.kind, 'buffer');
  assert.ok(firstStudy.tasks.some((t) => t.id === 'catchup'));
  const perDay = Math.floor(8 * 60 / 5);
  assert.ok(firstStudy.tasks.reduce((s, t) => s + t.minutes, 0) <= perDay);
});

test('weak, stale, repeatedly-missed topics rise to the top', () => {
  const attempts = [
    ...Array.from({ length: 10 }, () => att('obviousness', true, 1)),
    att('pct', false, 9, { q: 'p1' }), att('pct', false, 8, { q: 'p1' }), att('pct', false, 8, { q: 'p2' }), att('pct', true, 9),
  ];
  const ranked = priorities(topicStats(attempts, TODAY), 150);
  assert.ok(ranked.findIndex((r) => r.key === 'pct') < ranked.findIndex((r) => r.key === 'obviousness'));
});

test('every study task carries a reason with real numbers once there is data', () => {
  const attempts = Array.from({ length: 6 }, (_, i) => att('novelty', i % 3 === 0, 6));
  const plan = buildPlan({ profile: profile(), attempts, today: TODAY });
  const day = plan.days.find((d) => d.kind === 'study');
  const reason = day.tasks.map((t) => t.reason).find(Boolean);
  assert.match(reason, /because/);
  assert.ok(plan.topics.find((t) => t.key === 'novelty').reason.includes('%'));
});

test('exam day stops the plan', () => {
  const plan = buildPlan({ profile: profile({ exam_date: '2027-01-08' }), today: TODAY });
  assert.equal(plan.days.at(-1).kind, 'exam');
});

test('readiness is metrics, never a probability', () => {
  const plan = buildPlan({ profile: profile(), attempts: [att('novelty', true, 1)], today: TODAY });
  assert.equal(plan.readiness.recentAccuracy, 100);
  assert.match(plan.readiness.note, /Not a prediction/);
});

test('legacy topic labels map onto the topic list', () => {
  assert.equal(topicKey('Applications'), 'apps');
  assert.equal(topicKey('Patentability', 'MPEP 2106'), 'eligibility');
  assert.equal(topicKey('Novelty 102 (AIA)'), 'novelty');
  assert.equal(topicKey('Fees'), 'formalities');
});

test('recent attempts outweigh old ones', () => {
  const old = topicStats([...Array.from({ length: 8 }, () => att('term', false, 90)), ...Array.from({ length: 4 }, () => att('term', true, 1))], TODAY).term.mastery;
  const recentBad = topicStats([...Array.from({ length: 8 }, () => att('term', true, 90)), ...Array.from({ length: 4 }, () => att('term', false, 1))], TODAY).term.mastery;
  assert.ok(old > recentBad);
});

test('review reasons read naturally for topics with no practice yet', () => {
  const plan = buildPlan({ profile: profile(), today: TODAY, horizon: 14 });
  const reasons = plan.days.flatMap((d) => d.tasks).filter((t) => t.type === 'review').map((t) => t.reason);
  assert.ok(reasons.length > 0);
  for (const r of reasons) assert.ok(!/practiced never/.test(r), r);
});
