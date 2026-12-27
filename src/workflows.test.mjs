// node --test src/   Reads the workflow files. The n8n tests use pretend Gmail steps, so what the real ones do is checked here.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const load = (folder) => readdirSync(new URL(folder, import.meta.url)).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(read(folder + f)));
const [alert, reader, ...airtable] = load('../workflows/'), hubspot = load('../workflows/hubspot/');
const flows = [alert, reader, ...airtable, ...hubspot];
const step = (flow, name) => flow.nodes.find((n) => n.name === name) ?? assert.fail(`no step ${name}`);
const inboxes = [airtable[1], hubspot[1]];
const next = (flow, name) => (flow.connections[name]?.main ?? []).map((out) => (out ?? []).map((c) => c.node));

test('nothing can send an email: Gmail only searches, labels and writes drafts', () => {
  const allowed = ['draft create', 'label create', 'message addLabels', 'message getAll'];
  for (const n of flows.flatMap((f) => f.nodes)) {
    if (n.type.endsWith('.gmail')) assert.ok(allowed.includes(`${n.parameters.resource} ${n.parameters.operation}`), n.name);
    else assert.doesNotMatch(n.type, /mail(?!Trigger)|smtp|outlook/i, n.name);
    if (n.type.endsWith('.httpRequest')) assert.match(n.parameters.url, /^=?https:\/\/api\.(airtable\.com\/v0|hubapi\.com\/crm)\//, n.name);
  }
  for (const inbox of inboxes) assert.equal(step(inbox, 'Write a draft reply').parameters.resource, 'draft');
});
test('the workflows hold exactly the code that is tested here', () => {
  assert.ok(step(reader, 'Check and decide').parameters.jsCode.includes(read('./check.js').trim()));
  for (const inbox of inboxes) assert.ok(step(inbox, 'Make plain text').parameters.jsCode.includes(read('./plain-text.js').trim()));
});
test('emails are read whole, never the own ones, and only without a label', () => {
  for (const inbox of inboxes) {
    const { simple, limit, returnAll, filters } = step(inbox, 'Find emails not done yet').parameters;
    assert.deepEqual({ simple, limit, returnAll }, { simple: false, limit: 20, returnAll: false });
    assert.equal(filters.q, 'to:quotes@example.com -from:me newer_than:7d -label:quotes-draft-ready -label:quotes-needs-a-person -label:quotes-not-a-quote');
    assert.match(step(inbox, 'New email').parameters.filters.q, /-from:me/);
  }
  assert.match(step(alert, 'Is an email still waiting?').parameters.filters.q, /older_than:1d/);
});
test('every step is switched on and connected', () => {
  for (const f of flows) {
    const reached = new Set(Object.keys(f.connections).flatMap((name) => next(f, name).flat()));
    const extra = new Set(Object.entries(f.connections).filter(([, c]) => !c.main).map(([name]) => name));  // the AI model below its step
    for (const n of f.nodes) {
      assert.ok(!n.disabled, `${n.name} is switched off`);
      assert.ok(reached.has(n.name) || extra.has(n.name) || /trigger$/i.test(n.type), `nothing leads to ${n.name}`);
    }
  }
  for (const inbox of inboxes) assert.deepEqual([next(inbox, 'New email'), next(inbox, 'Every 3 hours')], [[['Find emails not done yet']], [['Find emails not done yet']]]);
});
test('a failed step is never silent', () => {
  for (const inbox of inboxes) {
    for (const n of inbox.nodes.filter((x) => x.onError === 'continueErrorOutput')) assert.ok(next(inbox, n.name)[1]?.length, `${n.name}: its errors go nowhere`);
    assert.equal(inbox.settings.executionTimeout, 280);
  }
  assert.ok(!step(reader, 'AI copies the details').retryOnFail, 'the step Claude repeats already, both together run out of time');
});
test('one run searches the mailbox once, every 3 hours, and tries again when a service is slow', () => {
  for (const inbox of inboxes) {
    assert.equal(step(inbox, 'Find emails not done yet').executeOnce, true);  // or 3 new emails at once get 3 drafts each
    assert.deepEqual(step(inbox, 'Every 3 hours').parameters.rule.interval.map((i) => [i.field, i.hoursInterval]), [['hours', 3]]);
    for (const n of inbox.nodes.filter((x) => /httpRequest$|\.gmail$/.test(x.type))) {
      assert.deepEqual([n.retryOnFail, n.maxTries, n.waitBetweenTries], [true, 3, 5000], n.name);
      if (n.type.endsWith('.httpRequest')) assert.ok(n.parameters.options.timeout <= 15000, `${n.name}: no time limit`);
    }
  }
  const alarm = step(alert, 'Send an alert');
  assert.deepEqual([alarm.retryOnFail, step(alert, 'Is an email still waiting?').retryOnFail], [true, true]);
  assert.match(alarm.parameters.content, /\$json\.execution\?\.url/);
});
test('the set-up makes the tables, columns and labels that the inbox uses', () => {
  const setUp = airtable[0], inbox = airtable[1];
  const customers = JSON.parse(step(setUp, 'Make the Customers table').parameters.jsonBody), requests = step(setUp, 'Make the Requests table').parameters.jsonBody;
  const type = Object.fromEntries(customers.fields.map((f) => [f.name, f.type]));
  assert.equal(customers.name, 'Customers');
  assert.deepEqual([type.Email, type.Name, type.Company], ['singleLineText', 'singleLineText', 'singleLineText']);  // Airtable cannot match on an email column
  assert.match(requests, /name: 'Requests'/);
  for (const column of ['Request', 'Status', 'Details', 'Customer', 'Conversation']) assert.ok(requests.includes(`{ name: '${column}', type:`), column);
  assert.match(requests, /name: 'Conversation', type: 'singleLineText'/);
  assert.ok(requests.includes("choices: [{ name: 'New' }"));
  assert.match(step(setUp, 'Make the Requests table').parameters.jsonBody, /linkedTableId: \$json\.id/);
  assert.deepEqual([next(setUp, 'Make the Customers table'), step(setUp, 'Make the Customers table').executeOnce], [[['Make the Requests table']], true]);
  const search = step(inbox, 'Find emails not done yet').parameters.filters.q;
  for (const s of [setUp, hubspot[0]]) {
    const labels = step(s, 'Three label names').parameters.jsCode.match(/'Quotes\/[^']+'/g).map((l) => l.slice(1, -1).toLowerCase().replace(/[\/ ]/g, '-'));
    assert.deepEqual(labels.map((l) => search.includes(`-label:${l}`)), [true, true, true]);
  }
});
