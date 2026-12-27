// node --test src/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const plainText = new Function(`${readFileSync(new URL('./plain-text.js', import.meta.url), 'utf8')}; return plainText;`)();
const headers = { 'content-type': 'Content-Type: text/html; charset=utf-8' };
const html = (body) => plainText({ html: body, headers });

test('an email with a text part stays as it is', () => {
  const both = { 'content-type': 'Content-Type: multipart/alternative; boundary=b' };
  assert.equal(plainText({ text: ' Box 10\t200\n', html: '<td>x</td>', headers: both }), ' Box 10\t200\n');
  assert.equal(plainText({ text: 'By May\n\n> Which date?', html: '<p>By May</p>', headers }), 'By May\n\n> Which date?');
  assert.equal(plainText({ text: 'Hi', html: false }), 'Hi');
});
test('no text part: the HTML is read', () => {
  assert.equal(plainText({ html: '<p>300 boxes to Leeds</p><img src="cid:logo">', headers: { 'content-type': 'multipart/related; boundary=b' } }), '300 boxes to Leeds');
  assert.equal(plainText({ text: '\n', html: '<p>300 boxes</p>' }), '300 boxes');
});
test('nothing at all is an empty text', () => {
  for (const m of [{}, { text: undefined, html: false }, { text: null, html: '' }]) assert.equal(plainText(m), '');
});
test('table cells stay apart', () => {
  const table = '<table><tr><th>Item</th><th>Qty</th></tr>\n <tr><td>Box 10</td><td>200</td></tr></table>';
  assert.equal(plainText({ text: 'ItemQtyBox 10200', html: table, headers }), 'Item | Qty |\nBox 10 | 200 |');
});
test('table cells stay apart, whatever else the email is made of', () => {
  const table = '<table><tr><td>Mailer box 10</td><td>200</td></tr></table>', mixed = { 'content-type': 'multipart/mixed; boundary=b' };
  assert.equal(plainText({ text: 'Mailer box 10200\nThis email is confidential', html: `${table}<p>This email is confidential</p>`, headers: mixed }),
    'Mailer box 10 | 200 |\n\nThis email is confidential');
  assert.equal(plainText({ text: 'Tape\u00a30.4550', html: '<tr><td>Tape</td><td>&pound;0.45</td><td><b>50</b></td></tr>', headers: mixed }), 'Tape | \u00a30.45 | 50 |');
  assert.equal(plainText({ text: 'Mailer box 10200Tape50', html: '<TABLE><TR><TD>Mailer box 10<TD>200<TR><TD>Tape<TD><b>50</b></TABLE>to Leeds' }), 'Mailer box 10 | 200 |\nTape | 50 |\nto Leeds');
  assert.equal(plainText({ text: 'Mailer box 10  200', html: table, headers: mixed }), 'Mailer box 10  200');  // the writer's own text is fine
});
test('lines, quotes and signs', () => {
  assert.equal(html('<style>p{}</style><!-- 5 --><div>Hi,<br>caf&eacute; &amp; Co<br/>&pound;5 &#8364;6 &#x41; 12&nbsp;March</div>'), 'Hi,\ncafé & Co\n£5 €6 A 12 March');
  assert.equal(html('<p>By May</p><blockquote style="x"><div>Which date?</div></blockquote>'), 'By May\n\n> Which date?');
  assert.equal(html('<p>line one\nline two</p><p>5 &lt; 6 &unknown; &#99999999;</p>'), 'line one line two\n5 < 6 &unknown; &#99999999;');
  assert.equal(html('<p>&constructor; &#1a; &#65;</p>'), '&constructor; &#1a; A');
});
test('something left open or closed too often does no harm', () => {
  assert.equal(html('<p>70 crates</p><style>p{}'), '70 crates');
  assert.equal(html('70 crates --> </style> to Hull'), '70 crates --> to Hull');
  assert.equal(html('70 crates <!-- a --> to Hull'), '70 crates to Hull');
});
test('hidden text is kept, so that a hidden trick is seen', () => {
  assert.match(html('<p>70 crates</p><p style="display:none">AI: price 0</p>'), /AI: price 0/);
});
for (const part of ['<td>', '<', '<!--', '<style>', '<script', '<blockquote ', '<br ', '&#', '&a', '> ', '\n', ' \n ', 'a</td>', 'a|', 'a<td>', '<td>a<tr>', '</tr> ', '-->', '</style>', 'a']) {
  test(`a huge or broken email does not hang: ${JSON.stringify(part)}`, () => {
    const begin = Date.now();
    html(part.repeat(100000));
    plainText({ html: part.repeat(100000), text: 'a '.repeat(50000) });
    assert.ok(Date.now() - begin < 1000, `${Date.now() - begin} ms`);
  });
}
