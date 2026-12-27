// The AI only copies words out of the email. This code decides what to believe and what to do next.
const MAX_BODY = 8000;
const MAX_ITEMS = 20;
// Numbers in words, English, German and French. "ein" and "une" are left out: "une centaine" is not one clear amount.
const WORDS = [
  'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen',
  '(?!(ein|und)\\b)(ein|zwei|zwan|drei|vier|f(ü|ue)nf|sechs?|sieb(en)?|acht|neun|zehn|elf|zw(ö|oe)lf|und|zig|(ß|ss)ig|hundert|tausend)+|dutzend',
  'deux|trois|quatre|cinq|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|cents?|mille|douzaines?',
].join('|');
const NUMBER = new RegExp(`[1-9]|\\b(an?|single|one|pair|${WORDS})\\b`, 'i');
const VAGUE = /\b(or|maybe|between|some|few|several|couple|bunch|lots?|many|oder|ou|paar|einige|mehrere|quelques|plusieurs)\b|\d\s*(-|\/|to)\s*\d/i;
const WORD_RANGE = new RegExp(`\\b(${WORDS}) (to|bis|à) (${WORDS})\\b`, 'g');
// Range: two numbers joined by a dash without spaces, " to " or " bis ". Not a range when "from " stands before it.
const RANGE = /(?<!\bfrom )(?<![\d.,])\d+(?:[.,]\d+)*(?:(?:-| (?:to|bis) )\d+(?:[.,]\d+)*)+/g;
const TITLE = /^(mr|mrs|ms|miss|dr|prof|sir)\b\.?\s*/i;
const EARLIER_TEXT = /^[^\S\n]*>|^[^\w\n]*(from|sent):/im;
const ROBOT = /^(([^@]*[-_.+])?(no|do[-_.]?not)[-_.]?reply|(wordpress|mailer-daemon|postmaster|notifications?|(web[-_.]?)?forms?)@)/i;
const FORWARD = /^[^\w\n]*(begin )?forwarded (message|by)\b/im;
// The first line of the earlier email inside a forward, in most mail programs and languages.
const EARLIER_HEAD = /[-_]{5}|<[^<>\s]{1,100}@|forwarded message|^\W*(from|von|de) ?:/i;
const NO_DATE = /^(very )?(asap|a\.s\.a\.p|as soon as possible|soon|urgent(ly)?|quickly|now|tbd|tbc)( please)?[.!]*$/i;
const NO_PLACE = /^(to )?(here|there|us|me|you)$/i;
// What n8n makes of é or £ from some old mail programs. A fact with such letters is not used.
const BROKEN = /\u00ef\u00bf\u00bd|\ufffd/;

// One line of plain text: no ">" marks from quoted emails, plain quotes and dashes, single spaces.
const flat = (s) => String(s ?? '').replace(/^[>\s]+/gm, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/\s+/g, ' ').trim().normalize('NFC');

const pattern = (words) => flat(words).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Proof: the words must stand in the email as whole words, so "30" is not proof when the email says "300" or "1,30".
const whole = (words, flags = 'u') => new RegExp(`(?<![\\p{L}\\p{N}]|\\d[.,])(?:${words})(?![\\p{L}\\p{N}]|[.,]\\d)`, flags);
const isInEmail = (words, email) => whole(pattern(words)).test(email);
const wordsOf = (product) => flat(product).toLowerCase().match(/[\p{L}\p{N}]+([.,'-][\p{L}\p{N}]+)*/gu) ?? [];

// "200 or maybe 300": the writer has not decided yet, also when the AI picked one of the two.
function isOneOfTwo(quantity, email) {
  const q = pattern(quantity), or = '\\W{0,3}\\b(or|oder|ou) (maybe |perhaps |even )?', number = `(\\d|\\b(${WORDS})\\b)`;
  return new RegExp(`(?<![\\d.,])${q}${or}${number}|${number}${or}${q}(?!\\d)`).test(email);
}

// "100 red boxes and 400 blue bags", but the AI says 400 red boxes: every word is in the email, only the pairs are wrong.
// People name products and amounts in the same order, in a sentence as in a table. So for each two products: when each name and
// amount stands in the email once, the order decides. Otherwise the distance does: would the amounts be nearer the other way round?
const LATTER = /\bof the (first|former|latter|second)\b/;  // "400 of the latter": the order says nothing, a person reads it
const IN_ORDER = /\b(respectively|in that order|jeweils|respectivement)\b/;  // the distance says nothing
const QUANTITY = /^(quantity|qty|menge|anzahl|quantité|qté)[.:]?$/;  // the heading of a table
const FAR = 60, NEW_LINE = 25;  // the distance is what stands in between: a word or mark counts 1, a comma or stop 2, a new line 25, an empty line 50
function looksSwapped(items, { subject, body }, brokenLine) {
  const listed = items.map((i) => ({ amount: flat(i?.quantity).toLowerCase(), product: flat(i?.product).toLowerCase() }));
  // "boxes (30x20 cm)" is often only "boxes" the second time.
  const short = listed.map((i) => i.product.replace(/ ?\([^)]*\)/g, '').trim());
  listed.forEach((i, k) => { if (short[k] && short.filter((s) => s === short[k]).length === 1) i.product = short[k]; });
  // Read the smallest part that names everything: the new text, or that with the subject, or the whole text without the subject.
  const lines = body.split('\n'), older = lines.findIndex((line) => /^\s*>/.test(line) || EARLIER_HEAD.test(line));
  const newest = older < 0 ? body : lines.slice(0, older).join('\n');
  const part = [newest, `${subject}\n\n${newest}`, body].find((one) => {
    const words = flat(one).toLowerCase();
    return listed.every((i) => (!i.amount || isInEmail(i.amount, words)) && wordsOf(i.product).every((w) => isInEmail(w, words)));
  }) ?? `${subject}\n\n${body}`;
  // Old mail programs break long lines in the middle of a sentence. Such a place (¬) may also be a real new line (¶), so it is tried both ways.
  const text = flat(part.replace(/(?<![|.!?\s])[^\S\n]*\n[> \t]*(?=\||[\p{Ll}\d(][^|\n]*$)/gmu, ' ¬ ').replace(/\n([>\s]*)/g, (_, more) => (more.includes('\n') ? ' ¶ ¶ ' : ' ¶ '))).toLowerCase();
  const rows = text.replaceAll('¬ ', '').split('¶');
  // A table with one heading for amounts, and under it exactly these amounts in the lines of these products.
  const isUnderHeading = (pairs) => {
    const table = rows.map((row) => row.split('|').map((cell) => cell.trim())), heads = table.filter((row) => row.some((cell) => QUANTITY.test(cell)));
    return heads.length === 1 && heads[0].filter((cell) => QUANTITY.test(cell)).length === 1 && pairs.every((i) => {
      const own = table.filter((row) => row.includes(i.product));
      return own.length === 1 && own[0].length === heads[0].length && own[0][heads[0].findIndex((cell) => QUANTITY.test(cell))] === i.amount;
    });
  };
  const cost = [0];  // words and marks before each letter
  for (const [piece] of text.matchAll(/[\p{L}\p{N}]+|[^]/gu)) {
    cost.push(...Array(piece.length - 1).fill(cost.at(-1)), cost.at(-1) + (piece === '¶' ? NEW_LINE : piece === '¬' ? brokenLine : /[,;.]/.test(piece) ? 2 : /[\p{L}\p{N}:|]/u.test(piece) ? 1 : 0));
  }
  const find = (words) => [...text.matchAll(whole(words.map(pattern).join('|').replaceAll(' ', ' (?:[¶¬] )?'), 'gu'))]
    .map((m) => ({ from: m.index, to: m.index + m[0].length, words: m[0].replace(/[¶¬] /g, '') }));
  // The longest name first, so that "blue tape" is not also a place of the product "tape".
  const names = find([...new Set(listed.map((i) => i.product).filter(Boolean))].sort((a, b) => b.length - a.length));
  // When a name is not in one piece ("200 small and 300 large bags"), look for the words that only this product has: small.
  const nameOf = (x, y) => {
    const full = names.filter((n) => n.words === x.product), all = wordsOf(x.product), own = all.filter((w) => !wordsOf(y.product).includes(w));
    return full.length || !all.length ? full : find(own.length ? own : all);
  };
  const distance = (amounts, name) => {  // both lists go from the top of the email to the end
    let best = FAR, k = 0;
    for (const a of amounts) {
      while (k < name.length && name[k].to <= a.from) k += 1;
      const next = name.slice(k, k + 9).find((n) => n.from >= a.to);
      best = Math.min(best, k ? cost[a.from] - cost[name[k - 1].to] : FAR, next ? cost[next.from] - cost[a.to] : FAR);
    }
    return amounts.length ? best : FAR;
  };
  const amountAt = new Map(listed.map((i) => [i.amount, i.amount ? find([i.amount]) : []]));
  if (LATTER.test(text) && amountAt.size > 1) return true;
  return listed.some((x, i) => listed.slice(i + 1).some((y) => {
    if (x.amount === y.amount || x.product === y.product) return false;
    const [nameX, nameY] = [nameOf(x, y), nameOf(y, x)], both = x.amount && y.amount;
    if (!brokenLine && !both) return false;  // one amount alone says too little then
    const [atX, atY] = both ? [amountAt.get(x.amount), amountAt.get(y.amount)] : [[], []];
    if ([nameX, nameY, atX, atY].every((found) => found.length === 1)) return nameX[0].from < nameY[0].from !== atX[0].from < atY[0].from;
    if (both && IN_ORDER.test(text)) return true;
    // Both amounts stand in the line of each product, for example as a code: only a heading can tell which is which.
    if (both && [[x, y], [y, x]].every(([a, b]) => rows.some((row) => [a.product, x.amount, y.amount].every((w) => isInEmail(w, row)) && !isInEmail(b.product, row)))) return !isUnderHeading([x, y]);
    const [xx, xy] = x.amount ? [nameX, nameY].map((n) => distance(amountAt.get(x.amount), n)) : [0, 0];
    const [yy, yx] = y.amount ? [nameY, nameX].map((n) => distance(amountAt.get(y.amount), n)) : [0, 0];
    return (both || (xy <= xx && yx <= yy)) && xy + yx < xx + yy;
  }));
}

function decide(mail, ai) {
  const email = flat(`${mail.subject}\n${mail.body}`).toLowerCase();
  const withoutRanges = email.replace(RANGE, ' ').replace(WORD_RANGE, ' ');
  const unproven = [];
  const proven = (name, words) => {
    if (typeof words !== 'string' || !flat(words)) return null;
    if (flat(words).length <= 80 && !BROKEN.test(words) && isInEmail(words, email)) return flat(words);
    unproven.push(name);
    return null;
  };

  // People write "200 small and 300 large bags", so the words of a product may stand apart, but each one must be there.
  const eachWordIsIn = (words, text) => {
    const parts = wordsOf(words);
    return parts.length > 0 && parts.every((w) => isInEmail(w, text));
  };
  const provenProduct = (words) => {
    if (typeof words === 'string' && flat(words).length <= 120 && !BROKEN.test(words) && eachWordIsIn(words, email)) return flat(words);
    unproven.push('product');
    return null;
  };

  const known = ai && ['quote_request', 'not_sure', 'other'].includes(ai.kind);
  const isQuote = known && ai.kind === 'quote_request';
  const listed = isQuote && Array.isArray(ai.items) ? ai.items : [];
  const items = listed.slice(0, MAX_ITEMS).map((i) => {
    const quantity = proven('quantity', i?.quantity);
    return {
      product: provenProduct(i?.product),
      quantity: quantity && NUMBER.test(quantity) && !VAGUE.test(quantity) && !isOneOfTwo(quantity, email) && isInEmail(quantity, withoutRanges) ? quantity : null,
    };
  }).filter((i) => i.product);
  const words = isQuote ? proven('delivery place', ai.delivery_place) : null;
  const place = words && !NO_PLACE.test(words) ? words : null;
  const date = isQuote ? proven('date', ai.needed_by) : null;
  const neededBy = date && !NO_DATE.test(date) ? date : null;
  const name = known ? proven('name', ai.contact_name) : null;
  const company = known ? proven('company', ai.company) : null;

  // Forwarded, and the sender did not write a product with its amount: probably a colleague who passes on what a customer wrote.
  const isForward = /^\s*(fwd?|wg|tr)\s*:/i.test(mail.subject) || FORWARD.test(mail.body);
  const lines = mail.body.split('\n');
  const head = lines.findIndex((line) => EARLIER_HEAD.test(line));
  const onTop = flat(lines.slice(0, head < 0 ? undefined : head).join('\n')).toLowerCase();
  const isPassedOn = isForward && !items.some((i) => i.quantity && eachWordIsIn(`${i.quantity} ${i.product}`, onTop));

  const questions = [
    ...(items.length ? [] : ['Which products do you need, and how many of each?']),
    ...items.filter((i) => !i.quantity).map((i) => `How many do you need of this: ${i.product}?`),
    ...(place ? [] : ['Where should we deliver, or would you like to collect?']),
    ...(neededBy ? [] : ['What date do you need it by?']),
  ];

  let outcome = questions.length ? 'ask' : 'ready';
  let reason = questions.length ? 'Something is missing or not clear' : 'Everything needed for a price is in the email';
  if (!known) [outcome, reason] = ['failed', 'The AI could not read this email'];
  else if (mail.body.length > MAX_BODY) [outcome, reason] = ['person', 'The email is very long'];
  else if (ai.flag === 'orders_to_system') [outcome, reason] = ['person', 'Part of the email talks to the system, not to the sales team'];
  else if (ai.flag === 'details_in_attachment') [outcome, reason] = ['person', 'The details are in an attached file'];
  else if (listed.length > MAX_ITEMS) [outcome, reason] = ['person', 'The list of products is very long'];
  else if (unproven.includes('product')) [outcome, reason] = ['person', 'The AI named a product that is not in the email'];
  else if (looksSwapped(listed, mail, 0) || looksSwapped(listed, mail, NEW_LINE)) [outcome, reason] = ['person', 'An amount may stand next to the wrong product'];
  else if (isQuote && (!mail.from_email || ROBOT.test(mail.from_email))) [outcome, reason] = ['person', 'No address or a robot address, a reply would not reach the customer'];
  else if (isQuote && isPassedOn) [outcome, reason] = ['person', 'A forwarded request, check who the customer is'];
  else if (!flat(mail.body) && outcome === 'ask') [outcome, reason] = ['person', 'The email has no text, the details may be in a file'];
  else if (ai.kind === 'not_sure') [outcome, reason] = ['person', 'Not clear if somebody is asking for a price'];
  // A later email can be half of the story. It is only handled when it carries the earlier text and nothing is missing.
  else if (mail.later_email && (outcome === 'ask' || !EARLIER_TEXT.test(mail.body))) [outcome, reason] = ['person', 'A later email in a conversation, read it together with the earlier ones'];
  else if (!isQuote) [outcome, reason] = ['not_a_quote', 'Nobody is asking for a price'];

  const summary = [
    ...items.map((i) => `- ${i.product}: ${i.quantity ?? 'amount not clear yet'}`),
    ...(place ? [`- Delivery or pick-up: ${place}`] : []),
    ...(neededBy ? [`- Needed by: ${neededBy}`] : []),
  ].join('\n');
  const [first, ...rest] = (name ?? '').replace(TITLE, '').split(' ');
  const isLastOnly = TITLE.test(name ?? '') && !rest.length;  // Mrs Reed
  const reply = ['ask', 'ready'].includes(outcome) ? [
    `Hi ${!name ? 'there' : TITLE.test(name) ? name : first},`,
    'Thank you for your request.',
    ...(summary ? [`This is what we have noted:\n${summary}`] : []),
    outcome === 'ask'
      ? `To give you a price, we still need to know:\n${questions.map((q) => `- ${q}`).join('\n')}`
      : 'If this is right, we will send you the price shortly. If not, just reply and tell us.',
    'Kind regards',
  ].join('\n\n') : null;

  return {
    id: mail.id, from_email: mail.from_email, subject: mail.subject, outcome, reason, contact_name: name,
    first_name: (!isLastOnly && first) || null, last_name: (isLastOnly ? first : rest.join(' ')) || null, company, items,
    delivery_place: place, needed_by: neededBy, questions, unproven, summary, reply,
  };
}
