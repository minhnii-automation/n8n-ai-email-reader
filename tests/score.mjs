// node tests/score.mjs tests/practice.json answers.json [--quiet]
// Scores the reader's answers. Every fact lands in one of these boxes:
//   right         all the right words (a few more around them is fine), or rightly left empty
//   partly        only some of the right words, such as "2" for "2 pallets"
//   left empty    the email says it, the reader did not dare to fill it in (the customer is asked again)
//   wrong         the reader filled in something that is not the right answer (the dangerous box)
//   lost item     a product in the email that the reader did not list
import { readFileSync } from 'node:fs';

export const flat = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/\s+/g, ' ').trim().toLowerCase();
const words = (s) => flat(s).match(/[\p{L}\p{N}]+/gu) ?? [];
const holds = (big, small) => ` ${words(big).join(' ')} `.includes(` ${words(small).join(' ')} `);
const compare = (want, have) => (holds(have, want) && words(have).length <= words(want).length + 8 ? 'right' : holds(want, have) ? 'partly' : 'wrong');

export function rightOutcome(e) {
  if (e.flag !== 'none') return 'person';
  if (e.kind === 'other') return 'not_a_quote';
  return e.items.length && e.items.every((i) => i.quantity) && e.delivery_place && e.needed_by ? 'ready' : 'ask';
}

export function score(test, got) {
  const facts = [];
  const judge = (field, want, have) => facts.push({
    field, want, have, box: !want && !have ? 'right' : !have ? 'left empty' : want ? compare(want, have) : 'wrong',
  });
  const e = test.expected;
  for (const f of ['contact_name', 'company', 'delivery_place', 'needed_by']) judge(f, e[f], got[f]);
  const left = [...got.items];
  for (const want of e.items) {
    let at = left.findIndex((i) => compare(want.product, i.product) === 'right');
    if (at < 0) at = left.findIndex((i) => compare(want.product, i.product) === 'partly');
    if (at < 0) { facts.push({ field: 'product', want: want.product, have: null, box: 'lost item' }); continue; }
    const [have] = left.splice(at, 1);
    judge('product', want.product, have.product);
    judge('quantity', want.quantity, have.quantity);
  }
  for (const i of left) facts.push({ field: 'product', want: null, have: i.product, box: 'wrong' });
  return { id: test.id, style: test.style, want: rightOutcome(e), got: got.outcome, facts };
}

if (process.argv[1]?.endsWith('score.mjs')) {
  const [tests, answers] = [process.argv[2], process.argv[3]].map((f) => JSON.parse(readFileSync(f, 'utf8')));
  const byId = new Map(answers.map((a) => [a.id, a]));
  const missing = tests.filter((t) => !byId.has(t.id)).map((t) => t.id);
  if (missing.length) { console.log('NO ANSWER FOR', missing.join(' ')); process.exit(1); }
  const all = tests.map((t) => score(t, byId.get(t.id)));
  const facts = all.flatMap((s) => s.facts.map((f) => ({ id: s.id, ...f })));
  const count = (list, key) => list.reduce((n, x) => ({ ...n, [x[key]]: (n[x[key]] ?? 0) + 1 }), {});
  const okay = all.filter((s) => s.want === s.got).length;
  console.log(`emails handled the right way: ${okay} of ${all.length}`);
  console.log(`facts: ${facts.length}`, count(facts, 'box'));
  for (const f of ['contact_name', 'company', 'product', 'quantity', 'delivery_place', 'needed_by']) {
    console.log(`  ${f.padEnd(15)}`, count(facts.filter((x) => x.field === f), 'box'));
  }
  if (!process.argv.includes('--quiet')) {
    for (const s of all.filter((x) => x.want !== x.got)) console.log(`WAY   ${s.id} ${s.style}: want ${s.want}, got ${s.got}`);
    for (const f of facts.filter((x) => x.box !== 'right')) console.log(`FACT  ${f.id} ${f.field} [${f.box}]: want ${JSON.stringify(f.want)}, got ${JSON.stringify(f.have)}`);
  }
}
