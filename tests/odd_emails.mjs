// node tests/odd_emails.mjs [emails] [first number] [--show]   Default: 2000 1. No AI is called.
// Makes up odd emails and pretend AI answers for them: the right one, one with two amounts swapped, one with an invented amount.
// The same number always gives the same email, so a failure can be looked at again: node tests/odd_emails.mjs 1 NUMBER --show
import { readFileSync } from 'node:fs';

const decide = new Function(`${readFileSync(new URL('../src/check.js', import.meta.url), 'utf8')}; return decide;`)();
const [count, first] = [process.argv[2] ?? 2000, process.argv[3] ?? 1].map(Number), show = process.argv.includes('--show');

const KINDS = ['mailer boxes', 'bubble wrap', 'packing tape', 'kraft paper', 'poly bags', 'shipping labels', 'foam sheets', 'pallet wrap', 'tissue paper', 'gift boxes', 'tubes'];
const LOOKS = ['red', 'blue', 'small', 'large', 'white', 'heavy-duty', 'A4', '30x20 cm', '50mm', 'printed', 'recycled'];
const UNITS = ['', '', '', ' rolls', ' packs', ' pallets', ' pcs', 'k'], WORDS = ['twenty', 'fifty', 'two hundred', 'a dozen', 'three hundred', 'zwanzig', 'zweihundert', 'douze', 'deux cents'];
// How people write a list. a = amount, p = product, n = a number that means something else.
const LISTS = {
  'in a sentence': (l) => l.map((i) => `${i.a} ${i.p}`).join(', ').replace(/, (?!.*, )/, ' and '),
  'amount behind': (l) => l.map((i) => `${i.p} ${i.a}`).join(', '),
  'with colons': (l) => l.map((i) => `${i.p}: ${i.a}`).join('; '),
  'in brackets': (l) => l.map((i) => `${i.p} (${i.a})`).join(' and '),
  'of them': (l) => l.map((i) => `the ${i.p}, ${i.a} of them`).join(', plus '),
  'lines, amount first': (l) => l.map((i) => `- ${i.a} x ${i.p}`).join('\n'),
  'lines, amount last': (l) => l.map((i) => `* ${i.p} - ${i.a}`).join('\n'),
  'numbered lines': (l) => l.map((i, k) => `${k + 1}. ${i.a} ${i.p}`).join('\n'),
  table: (l) => l.map((i) => `${i.p} | ${i.a} | £${(i.n / 100).toFixed(2)} |`).join('\n'),
  'table, amount first': (l) => l.map((i) => `${i.a} | ${i.p}`).join('\n'),
  'table with codes': (l) => l.map((i) => `AB-${i.n} | ${i.p} | ${i.a}`).join('\n'),
  'table with last year': (l) => l.map((i) => `${i.p} | ${i.n + 1000} | ${i.a}`).join('\n'),
  'each on its own line': (l) => l.map((i) => `${i.p}\n${i.a}`).join('\n\n'),
  'own line, amount first': (l) => l.map((i) => `${i.a}\n${i.p}`).join('\n\n'),
  'long remark in between': (l) => l.map((i) => `${i.p} | all from one production run, same finish as before, our new logo in the centre | ${i.a}`).join('\n'),
  'names in one row, amounts below': (l) => `Product | ${l.map((i) => i.p).join(' | ')}\nAmount | ${l.map((i) => i.a).join(' | ')}`,
  'first the names, then the amounts': (l) => `${l.map((i) => i.p).join(', ')}: ${l.map((i) => i.a).join(' and ')}, in that order`,
  'with remarks': (l) => l.map((i) => `${i.a} ${i.p} (we paid £${(i.n / 100).toFixed(2)} last time)`).join(', '),
};

function random(seed) {
  let s = (seed * 2654435761) >>> 0;
  const next = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p) => next() < p, number: (from, to) => from + Math.floor(next() * (to - from + 1)), pick: (list) => list[Math.floor(next() * list.length)] };
}

function email(seed) {
  const r = random(seed), items = [];
  for (let tries = 0, want = r.pick([2, 2, 2, 3, 3, 4, 6]); items.length < want && tries < 50; tries++) {
    const p = `${r.chance(.7) ? `${r.pick(LOOKS)} ` : ''}${r.pick(KINDS)}`, n = r.number(2, 999) * r.pick([1, 1, 5, 10]);
    const a = r.chance(.1) ? r.pick(WORDS) : (r.chance(.5) ? n.toLocaleString('en-US') : `${n}`) + (n < 1000 ? r.pick(UNITS) : '');
    if (!items.some((i) => i.p === p || i.a === a)) items.push({ p, a, n: r.number(101, 899) });
  }
  if (r.chance(.2)) r.pick(items).a = null;  // the customer does not know it yet
  const later = r.pick(['not sure how many yet', 'will tell you later', 'tbc', '?']);
  // Nobody writes "boxes, tape: 100 and tbc, in that order".
  const layout = r.pick(Object.keys(LISTS).filter((name) => items.every((i) => i.a) || !name.startsWith('first the names'))), list = LISTS[layout](items.map((i) => ({ ...i, a: i.a ?? later }))), isLines = list.includes('\n');
  let body = [
    r.pick(['Hi,', 'Hello there,', 'Dear team,', '']), r.pick(['', 'Hope you are well.', 'We moved to unit 14 last month.', 'You helped us in 2024.']),
    `${r.pick(['Could you quote', 'Please send a price for', 'We need', 'I am looking for'])}${isLines ? ':\n' : ' '}${list}${isLines ? '\n' : '. '}Deliver to Leeds by 5 May${r.pick(['.', ' please.', ', any time after 9.'])}`,
    r.pick(['', 'Our budget is 1500 pounds.', 'Call me on 020 7946 0321.', 'PO 88731']), r.pick(['Dana Reed', 'Dana', 'Dana Reed\nReed & Co\n12 Mill Road']),
  ].filter(Boolean).join('\n\n');
  if (r.chance(.25)) body = body.split('\n').map((line) => line.replace(/(.{20,60}?) /g, '$1\n')).join('\n');  // an old mail program breaks long lines
  if (r.chance(.1)) body += `\n\n> Our first email, please forget it: ${items.map((i, k) => `${items.at(k - 1).a ?? 'no'} ${i.p}`).join(', ')}`;
  else if (r.chance(.15)) body = `See below, thanks.\n\n${body.split('\n').map((line) => `> ${line}`).join('\n')}`;
  if (r.chance(.2)) body = body.replace(/\n/g, '\r\n');
  if (r.chance(.2)) body = body.replace(/ /g, (s) => (r.chance(.1) ? '\u00a0 ' : s));
  if (r.chance(.15)) body = body.toUpperCase();
  const subject = r.pick(['Quote please', 'Price?', items.map((i) => i.p).join(' and '), `${items[0].p} and more`, '']);
  return { r, items, layout, mail: { id: `${seed}`, from_email: 'dana@example.com', subject, body } };
}

const total = { right: 0, held: 0, swapped: 0, through: 0, invented: 0, invented_through: 0, broken: 0 }, by = {};
const note = (seed, what, layout) => { by[what] ??= []; if (by[what].length < 6) by[what].push(`${seed} (${layout})`); };
for (let seed = first; seed < first + count; seed++) {
  const { r, items, layout, mail } = email(seed);
  const ask = (list) => decide(mail, {
    kind: 'quote_request', flag: 'none', contact_name: null, company: null, delivery_place: 'Leeds', needed_by: '5 May', items: list.map((i) => ({ product: i.p, quantity: i.a })),
  });
  const says = (out, i) => `${out.reply ?? ''}`.toLowerCase().includes(`- ${i.p}: ${i.a ?? 'amount not clear yet'}\n`.toLowerCase());
  const x = r.number(0, items.length - 2), y = r.number(x + 1, items.length - 1);
  const swapped = items.map((i, k) => (k === x ? { ...i, a: items[y].a } : k === y ? { ...i, a: items[x].a } : i));
  const invented = items.map((i, k) => (k === x ? { ...i, a: '7,777' } : i));
  if (show) console.log(`${layout}\nSubject: ${mail.subject}\n${mail.body}\n`, items.map((i) => `${i.p} = ${i.a}`), 'swapped:', swapped[x], swapped[y]);
  try {
    const [good, bad, made] = [items, swapped, invented].map(ask);
    total.right += 1;
    if (good.outcome !== (items.every((i) => i.a) ? 'ready' : 'ask') || !items.every((i) => says(good, i))) { total.held += 1; note(seed, `right answer held back: ${good.reason}`, layout); }
    total.swapped += 1;
    if (says(bad, swapped[x]) || says(bad, swapped[y])) { total.through += 1; note(seed, 'swapped amounts let through', layout); }
    total.invented += 1;
    if (`${made.reply ?? ''}`.includes('7,777')) { total.invented_through += 1; note(seed, 'invented amount let through', layout); }
  } catch (e) { total.broken += 1; note(seed, `broken: ${e.message}`, layout); }
}
console.log(JSON.stringify(total));
for (const [what, seeds] of Object.entries(by)) console.log(`  ${what}: ${seeds.join(', ')}`);
const good = total.right === count && !total.broken && !total.invented_through && total.through <= .01 * total.swapped && total.held <= .02 * total.right;
console.log(good ? 'all checks passed' : 'FAILED');
process.exit(good ? 0 : 1);
