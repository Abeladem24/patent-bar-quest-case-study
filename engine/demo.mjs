// Prints a sample week for a made-up learner, so you can see the engine's output without the app.
// Run: npm run demo
import { buildPlan, parse, addDays } from './engine.mjs';

const today = parse('2027-01-04'); // a Monday
const profile = {
  exam_date: '2027-08-02',
  weekly_hours: 8,
  study_days: [1, 2, 3, 4, 6], // Mon-Thu + Sat
  session_minutes: 60,
  unavailable: ['2027-01-07'],
  answers: { patentFamiliarity: 'some', mpepFamiliarity: 'none' },
  created_at: '2026-12-28T00:00:00Z',
};

// A few weeks of fake practice: strong on novelty, weak and rusty on disclosure.
const attempts = [];
const add = (topic, correct, daysAgo, q) =>
  attempts.push({ topic, correct, question_id: q, created_at: addDays(today, -daysAgo).toISOString(), mode: 'practice', confidence: correct ? 2 : 3 });
for (let i = 0; i < 10; i++) add('novelty', i % 5 !== 0, 1 + i, 'n' + i);
for (let i = 0; i < 6; i++) add('disclosure', i % 3 === 0, 12 + i, 'd' + (i % 2)); // repeat misses
for (let i = 0; i < 4; i++) add('obviousness', i % 2 === 0, 5 + i, 'o' + i);

const plan = buildPlan({ profile, attempts, today, horizon: 7 });

console.log(`Phase: ${plan.phase.name}   Weekly budget: ${plan.weeklyMinutes} min`);
console.log(`Feasibility: needs ~${plan.feasibility.hoursNeeded} h, has ~${plan.feasibility.hoursAvailable} h -> ${plan.feasibility.realistic ? 'realistic' : 'too tight'}\n`);
for (const d of plan.days) {
  console.log(`${d.date}  ${d.kind.toUpperCase()}`);
  for (const t of d.tasks) console.log(`   ${String(t.minutes).padStart(3)} min  ${t.title}${t.reason ? `\n            why: ${t.reason}` : ''}`);
}
