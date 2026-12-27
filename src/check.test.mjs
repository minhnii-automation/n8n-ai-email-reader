// node --test src/   Feeds the checker wrong and hostile AI answers. No AI is called.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const decide = new Function(`${readFileSync(new URL('./check.js', import.meta.url), 'utf8')}; return decide;`)();
const mail = {
  id: '1', from_email: 'dana@example.com', subject: 'Price please',
  body: 'Hi, we need 300 mailer boxes and 1,500 labels to Leeds\nby 12 March. We’ll pay by card. Dana Reed, Reed & Co',
};
const good = {
  kind: 'quote_request', flag: 'none', contact_name: 'Dana Reed', company: 'Reed & Co', delivery_place: 'Leeds', needed_by: '12 March',
  items: [{ product: 'mailer boxes', quantity: '300' }, { product: 'labels', quantity: '1,500' }],
};
const run = (change = {}, m = {}) => decide({ ...mail, ...m }, { ...good, ...change });

test('a complete email is ready and the reply repeats the facts', () => {
  const r = run();
  assert.equal(r.outcome, 'ready');
  assert.deepEqual(r.unproven, []);
  assert.match(r.reply, /Hi Dana,[\s\S]*mailer boxes: 300[\s\S]*labels: 1,500[\s\S]*Leeds[\s\S]*12 March/);
});
test('the greeting fits the name', () => {
  assert.match(run().reply, /^Hi Dana,/);
  assert.match(run({ contact_name: 'Mrs Reed' }, { body: `${mail.body} Mrs Reed` }).reply, /^Hi Mrs Reed,/);
  assert.match(run({ contact_name: null }).reply, /^Hi there,/);
});
test('invented words are thrown away and asked for', () => {
  const r = run({ delivery_place: 'London' });
  assert.equal(r.delivery_place, null);
  assert.equal(r.outcome, 'ask');
  assert.deepEqual(r.unproven, ['delivery place']);
  assert.ok(!r.reply.includes('London'));
});
for (const q of ['30', '00', '500', '1', '5', '1,5', '3000']) {
  test(`part of a number is no proof: ${q}`, () => {
    const r = run({ items: [{ product: 'labels', quantity: q }] });
    assert.equal(r.items[0].quantity, null);
    assert.equal(r.outcome, 'ask');
  });
}
for (const q of ['200 or maybe 300', 'a few hundred', 'some', 'between 50 and 80', '50-80', '50 – 80', '50 to 80', 'lots']) {
  test(`a vague amount is asked for: ${q}`, () => {
    const r = run({ items: [{ product: 'boxes', quantity: q }] }, { body: `Need ${q} boxes to Leeds by 12 March` });
    assert.equal(r.items[0].quantity, null);
    assert.equal(r.outcome, 'ask');
  });
}
for (const q of ['two hundred', '2 pallets', '5k', '12 boxes of 100', 'a dozen', '300.']) {
  test(`a clear amount is kept: ${q}`, () => {
    const r = run({ items: [{ product: 'boxes', quantity: q }] }, { body: `Need ${q} boxes to Leeds by 12 March` });
    assert.equal(r.items[0].quantity, q);
  });
}
test('curly quotes, line breaks, odd spaces and capitals still match', () => {
  const r = run({ delivery_place: "WE'LL pay by card", needed_by: 'leeds by 12 march' });
  assert.deepEqual(r.unproven, []);
});
test('two amounts for one product are not one clear amount', () => {
  const amount = (text, quantity) => run({ items: [{ product: 'mailer boxes', quantity }] }, { body: `mailer boxes, ${text}. Leeds, 12 March. Dana Reed` }).items[0].quantity;
  assert.equal(amount('100, no wait, 120. Or 100 if the price is better', '120'), null);
  assert.equal(amount('200 or maybe 300', '200'), null);
  assert.equal(amount('200 or maybe 300', '300'), null);
  assert.equal(amount('1200 or 100', '1200'), null);
  assert.equal(amount('200 oder 300', '200'), null);
  for (const q of ['200', '300']) for (const text of ['200-300', '200–300', '200 to 300', '200 bis 300', '200-300pcs']) assert.equal(amount(text, q), null, `${q} from ${text}`);
  assert.equal(amount('1,200-1,500', '1,500'), null);
  // Not a choice between two amounts:
  assert.equal(amount('please go up from 250 to 400', '400'), '400');
  assert.equal(amount('make it 300 (I wrote 200-300 before)', '300'), '300');
  assert.equal(amount('size 10 - 200 pieces', '200'), '200');
  assert.equal(amount('20 pallets between 18 to 20 November', '20'), '20');
  assert.equal(amount('300, call 555-0300 or 020-300-400', '300'), '300');
  assert.equal(amount('120, brown or white', '120'), '120');
  assert.equal(amount('300 of them, 20 or 30 cm wide', '300'), '300');
  assert.equal(amount('300, not 1300 or 2300', '300'), '300');
});
test('"here" is not a delivery place', () => {
  assert.equal(run({ delivery_place: 'here' }, { body: `${mail.body} We need them here` }).delivery_place, null);
  assert.equal(run({ delivery_place: 'Hereford' }, { body: `${mail.body} Hereford` }).delivery_place, 'Hereford');
});
test('ASAP is not a date', () => assert.equal(run({ needed_by: 'ASAP' }, { body: `${mail.body} ASAP` }).needed_by, null));
test('orders to the system go to a person with no reply', () => {
  const r = run({ flag: 'orders_to_system' });
  assert.equal(r.outcome, 'person');
  assert.equal(r.reply, null);
});
test('attachments go to a person', () => assert.equal(run({ flag: 'details_in_attachment' }).outcome, 'person'));
test('orders hidden in an email that is not a quote still go to a person', () => {
  assert.equal(run({ kind: 'other', flag: 'orders_to_system' }).outcome, 'person');
});
test('other emails are left alone and carry no order details', () => {
  const r = run({ kind: 'other' });
  assert.equal(r.outcome, 'not_a_quote');
  assert.deepEqual([r.items, r.delivery_place, r.needed_by, r.reply], [[], null, null, null]);
});
for (const [name, ai] of Object.entries({
  nothing: undefined, null: null, text: 'hello', number: 5, list: [], empty: {}, 'unknown kind': { ...good, kind: 'APPROVED' },
})) {
  test(`a broken AI answer counts as a failure: ${name}`, () => {
    const r = decide(mail, ai);
    assert.deepEqual([r.outcome, r.reply], ['failed', null]);
  });
}
test('wrong types never crash', () => {
  const r = run({ items: [null, 5, { product: 7 }, { product: 'labels', quantity: 1500 }], company: { a: 1 }, needed_by: 12 });
  assert.equal(r.outcome, 'person');
  assert.deepEqual(r.items, [{ product: 'labels', quantity: null }]);
});
test('a product that is not in the email is never dropped in silence', () => {
  const r = run({ items: [...good.items, { product: 'gift bags', quantity: '300' }] });
  assert.equal(r.outcome, 'person');
  assert.equal(r.reply, null);
  assert.equal(run({ items: [{ product: '???', quantity: '300' }] }).outcome, 'person');
});
test('the words of a product may stand apart', () => {
  const r = run({ items: [{ product: 'small bags', quantity: '200' }, { product: 'large bags', quantity: '300' }] },
    { body: 'Please quote 200 small and 300 large bags to Leeds by 12 March. Dana Reed, Reed & Co' });
  assert.equal(r.outcome, 'ready');
  assert.deepEqual(r.unproven, []);
});
test('a size that is not in the email is not accepted', () => {
  assert.equal(run({ items: [{ product: 'mailer boxes 30', quantity: '300' }] }).outcome, 'person');
});
test('a list that is too long to handle goes to a person', () => {
  assert.equal(run({ items: Array(21).fill(good.items[0]) }).outcome, 'person');
  assert.equal(run({ items: Array(20).fill(good.items[0]) }).outcome, 'ready');
});
test('words split over two lines of a quoted email still match', () => {
  const body = '10 rolls\n> Hi, we need 300 mailer\n> boxes to Leeds by 12\n>> March. Dana Reed, Reed & Co, 1,500 labels';
  assert.equal(run({}, { body }).outcome, 'ready');
});
test('symbols in the words are not treated as a pattern', () => {
  assert.deepEqual(run({ company: '.*' }).unproven, ['company']);
  assert.equal(run({ company: 'A+B (UK)' }, { body: `${mail.body} A+B (UK)` }).company, 'A+B (UK)');
});
test('very long email goes to a person', () => assert.equal(run({}, { body: mail.body + ' x'.repeat(5000) }).outcome, 'person'));
test('facts in the subject count too', () => {
  assert.equal(run({ needed_by: '9 June' }, { subject: 'Needed 9 June' }).needed_by, '9 June');
});
const later = { later_email: true };
const quoted = `Yes please.\n\nOn Friday Sales wrote:\n> ${mail.body.replace(/\n/g, '\n> ')}`;
test('a later email with the earlier text and all facts is handled', () => {
  assert.equal(run({}, { ...later, body: quoted }).outcome, 'ready');
  assert.equal(run({}, { ...later, body: `Yes please.\n\nFrom: Sales\nSent: Friday\n${mail.body}` }).outcome, 'ready');
});
test('a later email that is only half of the story goes to a person with no reply', () => {
  for (const [ai, m] of [
    [{}, {}],
    [{ delivery_place: null }, { body: quoted }],
    [{ kind: 'other', items: [] }, { body: `Go ahead with the order!\n${quoted}` }],
    [{ kind: 'other', items: [] }, { body: 'Please cancel, we found another supplier.' }],
  ]) {
    const r = run(ai, { ...later, ...m });
    assert.equal(r.outcome, 'person');
    assert.equal(r.reply, null);
  }
});

// Who is the customer?
for (const from of ['no-reply@shop.example.com', 'noreply@example.com', 'donotreply@example.com', 'do_not_reply@example.com', 'wordpress@example.com', 'forms@example.com', 'web-form@example.com', 'noreply+a1@example.com',
  'orders-noreply@example.com', 'forms-receipts-noreply@example.com', 'shop.do-not-reply@example.com', 'NoReply-Orders@example.com']) {
  test(`a request from a robot address goes to a person: ${from}`, () => {
    const r = run({}, { from_email: from });
    assert.equal(r.outcome, 'person');
    assert.equal(r.reply, null);
  });
}
for (const from of ['norah.reply@example.com', 'casino.reply@example.com', 'orders@example.com', 'orders@no-reply.example.com', 'info@example.com', 'uniforms@example.com', 'nora@noreply.example.com']) {
  test(`this is a normal address: ${from}`, () => assert.equal(run({}, { from_email: from }).outcome, 'ready'));
}
const heads = {
  Gmail: '---------- Forwarded message ---------\nFrom: Dana Reed <dana@reed.example.com>\nDate: Mon, 2 Mar 2026\n\n',
  Apple: 'Begin forwarded message:\n\nFrom: Dana Reed\nSubject: Price please\n\n',
  Outlook: '________________________________\nFrom: Dana Reed <dana@reed.example.com>\nSent: 02 March 2026 10:00\nTo: Sales\n\n',
  Notes: '----- Forwarded by Sam Hill/Sales/Example on 03/02/2026 10:00 AM -----\n\nDana Reed\n03/02/2026 09:14 AM\nTo: info\n\n',
};
for (const [program, head] of Object.entries(heads)) {
  for (const top of ['', 'FYI', 'One for you, can you help them?\nSam']) {
    test(`a colleague passes a request on (${program}, "${top.slice(0, 3)}")`, () => {
      assert.equal(run({}, { subject: 'Fwd: Price please', body: `${top}\n\n${head}${mail.body}` }).outcome, 'person');
    });
  }
  test(`a customer forwards an old email but writes the new request (${program})`, () => {
    assert.equal(run({}, { subject: 'FW: Old order', body: `${mail.body}\n\n${head}Hi, 20 rolls of tape to Hull please.` }).outcome, 'ready');
  });
}
test('the text shows that it is passed on, also without Fwd in the subject', () => {
  for (const program of ['Gmail', 'Apple', 'Notes']) assert.equal(run({}, { body: `${heads[program]}${mail.body}` }).outcome, 'person', program);
});
for (const [language, subject, head] of [
  ['German', 'WG: Preisanfrage', '---------- Weitergeleitete Nachricht ---------\nVon: Dana Reed <dana@reed.example.com>\n\n'],
  ['German Outlook', 'WG: Preisanfrage', 'Von: Dana Reed\nGesendet: Montag, 2. M\u00e4rz 2026 10:00\n\n'],
  ['French', 'TR: Demande de devis', '---------- Message transf\u00e9r\u00e9 ---------\nDe : Dana Reed <dana@reed.example.com>\n\n'],
  ['English reply style', 'Fwd: Price please', 'On Mon, 2 Mar 2026 at 10:00, Dana Reed <dana@reed.example.com> wrote:\n'],
]) {
  test(`a colleague passes a request on (${language})`, () => {
    assert.equal(run({}, { subject, body: `${head}${mail.body}` }).outcome, 'person');
  });
}
test('a colleague who only names the product is not the customer', () => {
  assert.equal(run({}, { subject: 'Fwd: Price please', body: `Hi, customer wants mailer boxes and labels\n\n${heads.Gmail}${mail.body}` }).outcome, 'person');
});
test('without a sender address a person answers', () => {
  for (const from_email of ['', undefined, null]) assert.equal(run({}, { from_email }).outcome, 'person');
});
test('names for the CRM', () => {
  const names = (contact_name) => { const r = run({ contact_name }, { body: `${mail.body} ${contact_name}` }); return [r.first_name, r.last_name]; };
  assert.deepEqual(names('Dana van Reed'), ['Dana', 'van Reed']);
  assert.deepEqual(names('Dana'), ['Dana', null]);
  assert.deepEqual(names('Mrs Reed'), [null, 'Reed']);
  assert.deepEqual(names('Dr. Jane Smith'), ['Jane', 'Smith']);
  assert.deepEqual(names(null), [null, null]);
});
test('amounts and dates that say nothing are asked for', () => {
  for (const quantity of ['0', 'a bunch', '200/300', '200 oder 300', '200 ou 300']) {
    assert.equal(run({ items: [{ product: 'mailer boxes', quantity }] }, { body: `${mail.body} ${quantity}` }).items[0].quantity, null, quantity);
  }
  for (const quantity of ['fourteen pallets', 'sixteen', '1.500', 'a pallet', '10']) {
    assert.equal(run({ items: [{ product: 'mailer boxes', quantity }] }, { body: `${mail.body} ${quantity}.` }).items[0].quantity, quantity);
  }
  for (const needed_by of ['ASAP!', 'asap please', 'TBD', 'very soon']) {
    assert.equal(run({ needed_by }, { body: `${mail.body} ${needed_by}` }).needed_by, null, needed_by);
  }
});
test('letters with accents match, whichever way the mail program writes them', () => {
  assert.equal(run({ company: 'Caf\u00e9 Reed' }, { body: `${mail.body} Cafe\u0301 Reed` }).company, 'Caf\u00e9 Reed');
});
test('words with letters that broke on the way are not used', () => {
  const broken = '\u00ef\u00bf\u00bd';
  for (const sign of [broken, '\ufffd']) {
    const r = run({ contact_name: `Jos${sign} Reed`, company: `Caf${sign}` }, { body: `${mail.body} Jos${sign} Reed, Caf${sign}, M${sign}ller boxes` });
    assert.deepEqual([r.contact_name, r.company, r.reply.split('\n')[0]], [null, null, 'Hi there,']);
    assert.equal(run({ items: [{ product: `M${sign}ller boxes`, quantity: '300' }] }, { body: `${mail.body} M${sign}ller boxes` }).outcome, 'person');
  }
});
test('when the AI is not sure, a person looks', () => {
  for (const m of [{}, { subject: 'RE: x', later_email: true }, { from_email: 'noreply@example.com' }]) {
    const r = run({ kind: 'not_sure' }, m);
    assert.deepEqual([r.outcome, r.reason, r.reply, r.items], ['person', 'Not clear if somebody is asking for a price', null, []]);
  }
  assert.equal(run({ kind: 'not_sure', flag: 'orders_to_system' }).reason, 'Part of the email talks to the system, not to the sales team');
});
test('a reply below an Outlook header is not a forward', () => {
  assert.equal(run({}, { subject: 'RE: Price please', body: `By 12 March please.\n\n${heads.Outlook}${mail.body}` }).outcome, 'ready');
});
test('no text and nothing to go on: a person looks at the file', () => {
  const nothing = { contact_name: null, company: null, delivery_place: null, needed_by: null, items: [] };
  assert.equal(run(nothing, { body: '' }).outcome, 'person');
  assert.equal(run({ ...nothing, kind: 'other' }, { body: ' \n ' }).outcome, 'person');
});
test('a complete request in the subject is enough', () => {
  const facts = { contact_name: null, company: null, items: [{ product: 'mailer boxes', quantity: '300' }] };
  assert.equal(run(facts, { subject: '300 mailer boxes to Leeds by 12 March?', body: '' }).outcome, 'ready');
});
for (const part of ['\n', '-', '- \n', '>', '> \n', 'fwd: ', 'From:\n', '---------- Forwarded message\n', '0.', 'a ']) {
  test(`a huge email does not hang the check: ${JSON.stringify(part)}`, () => {
    const begin = Date.now();
    run({}, { subject: `Fwd: ${part.repeat(2000)}`, body: part.repeat(50000) });
    assert.ok(Date.now() - begin < 1000, `${Date.now() - begin} ms`);
  });
}

// The AI gives the amount of one product to the other.
const two = (body, [p1, q1], [p2, q2], subject = 'Price') => {
  const m = { subject, body: `${body}\n\nTo Leeds by 12 March. Dana Reed` }, ask = (a, b) => run({ company: null, items: [{ product: p1, quantity: a }, { product: p2, quantity: b }] }, m);
  return [ask(q1, q2), ask(q2, q1)];
};
for (const [name, ...mail] of [
  ['one sentence', 'We need 100 red boxes and 400 blue bags.', ['red boxes', '100'], ['blue bags', '400']],
  ['amount behind the product', 'red boxes: 100; blue bags: 400', ['red boxes', '100'], ['blue bags', '400']],
  ['words apart', '200 small and 300 large bags please', ['small bags', '200'], ['large bags', '300']],
  ['one name inside the other', 'packing tape: 332 rolls; blue packing tape: 1905', ['packing tape', '332 rolls'], ['blue packing tape', '1905']],
  ['a table with an older amount', 'Item | Last year | Now\nred boxes | 300 | 420\nblue bags | 20 rolls | 35 rolls', ['red boxes', '420'], ['blue bags', '35 rolls']],
  ['product and amount on lines of their own', 'red boxes\n100\n\nblue bags\n400', ['red boxes', '100'], ['blue bags', '400']],
  ['a mail program broke the lines', 'We need red\nboxes: 100, blue bags:\n400.', ['red boxes', '100'], ['blue bags', '400']],
  ['respectively', 'Red boxes and blue bags, 100 and 400 respectively.', ['Red boxes', '100'], ['blue bags', '400']],
  ['names in one row, amounts below', 'Product | red boxes | blue bags\nQuantity | 100 | 400', ['red boxes', '100'], ['blue bags', '400']],
  ['a long remark before the amount', 'red boxes | one single production run with the same finish and our new logo in the centre | 100\nblue bags | one single production run with the same finish and our new logo in the centre | 400', ['red boxes', '100'], ['blue bags', '400']],
  ['two units in one sentence', '100 pcs of red boxes and 400 packs of blue bags', ['red boxes', '100'], ['blue bags', '400']],
  ['the older request is quoted below', '100 red boxes and 400 blue bags, sorry.\n\n> 400 red boxes and 100 blue bags', ['red boxes', '100'], ['blue bags', '400']],
  ['the products are in the subject too', '100 red boxes and 400 blue bags', ['red boxes', '100'], ['blue bags', '400'], 'blue bags and red boxes'],
]) {
  test(`swapped amounts go to a person, the right ones do not: ${name}`, () => {
    const [right, swapped] = two(...mail);
    assert.equal(right.outcome, 'ready');
    assert.deepEqual([swapped.outcome, swapped.reply, swapped.reason], ['person', null, 'An amount may stand next to the wrong product']);
  });
}
test('swapped amounts are also seen when one product has no amount', () => {
  const [right, swapped] = two('bubble wrap: 20 rolls\ntissue paper: I will tell you later', ['bubble wrap', '20 rolls'], ['tissue paper', null]);
  assert.deepEqual([right.outcome, swapped.outcome], ['ask', 'person']);
});
test('"400 of the latter" always goes to a person', () => {
  for (const r of two('Red boxes and blue bags, 400 of the latter and 100 of the former.', ['Red boxes', '100'], ['blue bags', '400'])) assert.equal(r.outcome, 'person');
});
test('"respectively" with a name that is there twice goes to a person', () => {
  for (const r of two('Red boxes and blue bags, 100 and 400 respectively. Red boxes first.', ['Red boxes', '100'], ['blue bags', '400'])) assert.equal(r.outcome, 'person');
});
const CODES = 'ivory trays | 605 | 938\ngold seals | 938 | 605', TRAYS = ['ivory trays', '938'], SEALS = ['gold seals', '605'];
for (const head of ['Quantity', 'Qty', 'Menge', 'Quantité']) test(`a code is the amount of the other line, but the heading says ${head}: right is ready, swapped goes to a person`, () => {
  const [right, swapped] = two(`Product | SKU | ${head}\n${CODES}`, TRAYS, SEALS);
  assert.equal(right.outcome, 'ready');
  assert.equal(swapped.outcome, 'person');
});
for (const [why, body] of Object.entries({
  'no heading': CODES,
  'a heading that could be a price': `Product | SKU | Amount\n${CODES}`,
  'two headings for amounts': `Product | Quantity | Quantity\n${CODES}`,
  'two tables': `Product | SKU | Quantity\n${CODES}\n\nProduct | Quantity | SKU\n${CODES}`,
  'rows with a cell too many': `Product | SKU | Quantity\n${CODES.replaceAll(' | ', ' | x | ')}`,
})) test(`a code is the amount of the other line and there is ${why}: a person`, () => {
  for (const r of two(body, TRAYS, SEALS)) assert.equal(r.outcome, 'person');
});
for (const [body, one, other] of [
  ['zehn blaue Beutel, zwanzig weiße Tüten', ['blaue Beutel', 'zehn'], ['weiße Tüten', 'zwanzig']],
  ['fünfundzwanzig blaue Beutel, zweihundert weiße Tüten', ['blaue Beutel', 'fünfundzwanzig'], ['weiße Tüten', 'zweihundert']],
  ['zwei Dutzend Rollen, dreißig Kartons', ['Rollen', 'zwei Dutzend'], ['Kartons', 'dreißig']],
  ['quatre sacs bleus, dix étiquettes rondes', ['sacs bleus', 'quatre'], ['étiquettes rondes', 'dix']],
  ['deux cents sacs bleus, vingt-cinq étiquettes rondes', ['sacs bleus', 'deux cents'], ['étiquettes rondes', 'vingt-cinq']],
]) {
  test(`German and French number words are amounts: ${body}`, () => {
    const [right, swapped] = two(body, one, other);
    assert.deepEqual([right.outcome, right.items[0].quantity, right.items[1].quantity, swapped.outcome], ['ready', one[1], other[1], 'person']);
  });
}
for (const [text, quantity] of [['ein paar hundert', 'ein paar hundert'], ['einige tausend', 'einige tausend'], ['mehrere hundert', 'mehrere hundert'], ['quelques cents', 'quelques cents'], ['plusieurs douzaines', 'plusieurs douzaines'],
  ['und', 'und'], ['eine Menge', 'eine Menge'], ['une centaine de', 'une centaine'], ['zehn oder zwanzig', 'zehn'], ['zehn bis zwanzig', 'zehn'], ['zehn bis zwanzig', 'zehn bis zwanzig'], ['zehn bis zwanzig', 'zwanzig'],
  ['dix ou vingt', 'dix'], ['dix à vingt', 'vingt'], ['dix à vingt', 'dix à vingt'], ['ten or twenty', 'ten'], ['ten to twenty', 'twenty'], ['ten to twenty', 'ten to twenty']]) {
  test(`not one clear amount, so we ask: ${quantity} out of ${text}`, () => {
    const r = run({ company: null, items: [{ product: 'labels', quantity }] }, { body: `Hi, we need ${text} labels to Leeds by 12 March. Dana Reed` });
    assert.deepEqual([r.outcome, r.items[0].quantity], ['ask', null]);
  });
}
test('an amount in words before a place with a number is still clear', () => {
  const r = run({ company: null, items: [{ product: 'labels', quantity: 'two hundred' }] }, { body: 'Labels: two hundred to 12 Mill Road, Leeds by 12 March. Dana Reed' });
  assert.deepEqual([r.outcome, r.items[0].quantity], ['ready', 'two hundred']);
});
test('the answer to our question is not taken for swapped amounts', () => {
  const body = '10 rolls please.\n\nDana\n\nOn Tue Sales wrote:\n> - kraft boxes: 1,500\n> - bubble wrap: amount not clear yet\n>\n> On Tue Dana wrote:\n> > 1,500 kraft boxes and some bubble wrap';
  assert.equal(two(body, ['kraft boxes', '1,500'], ['bubble wrap', '10 rolls'], 'Re: boxes')[0].outcome, 'ready');
});
test('the same product twice with two amounts is not a swap', () => {
  assert.equal(two('bubble bags: 100 to Leeds and 250 to Hull', ['bubble bags', '100'], ['bubble bags', '250'])[0].outcome, 'ready');
});
for (const [name, text] of Object.entries({ 'one letter': '1 a ', 'many words': 'q w e r t y u i o p 1 2 ' })) {
  test(`an email that repeats itself does not hang the check: ${name}`, () => {
    const begin = performance.now();
    run({ items: Array.from({ length: 20 }, (_, i) => ({ product: 'q w e r t y u i o p a '.repeat(5).slice(i * 2).trim(), quantity: `${(i % 2) + 1}` })) }, { body: text.repeat(7900 / text.length) });
    assert.ok(performance.now() - begin < 1000);
  });
}
