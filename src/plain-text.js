// Every email as plain text. Without this, n8n leaves some HTML emails empty (a logo in the signature is enough)
// and glues table cells together: "Box 10" and "200" became "Box 10200".
const SIGNS = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", pound: '\u00a3', euro: '\u20ac', ndash: '-', mdash: '-',
  lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"', hellip: '...', bull: '-', middot: '-', times: 'x', deg: '\u00b0', szlig: '\u00df' };
const ACCENTS = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a', cedil: '\u0327' };

// The text part is used as it is, unless the end of one table cell and the start of the next one stand in it as one word.
function plainText({ text, html }) {
  if (!html) return text ?? '';
  const fromHtml = readHtml(html);
  const seams = new Set(fromHtml.split('\n').flatMap((line) => line.split('|').map((cell, i, row) => {
    const end = i ? row[i - 1].trim().split(' ').pop() : '', start = cell.trim().split(' ')[0];
    return end && start && end + start;
  })));
  const isGlued = [...seams].slice(0, 500).some((seam) => seam && text?.includes(seam));  // 500 keeps a huge email quick
  return !text?.trim() || isGlued ? fromHtml : text;
}

function readHtml(html) {
  // The ends added here close anything left open, so that a broken email cannot keep the search going forever.
  return `${html}--></style></script></title>`
    .replace(/<!--[\s\S]*?-->|<(style|script|title)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/-->(<\/\w+>)*$/, '')
    .replace(/\s+/g, ' ')
    .replace(/<blockquote\b[^<>]*>/gi, '\n> ')
    // Some mail programs leave out the end of a cell or a row.
    .replace(/<t[dh]\b[^<>]*>(?:(?!<\/?(?:t[dhr]|table)\b)[\s\S])*(?=<(?:t[dhr]\b|\/tr|\/table))/gi, '$&</td>')
    .replace(/<\/tr\s*>\s*(?=<tr\b)/gi, '').replace(/<tr\b[^<>]*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<[bh]r\b[^<>]*>|<\/(p|div|tr|li|h\d|table|blockquote)\s*>/gi, '\n')
    .replace(/<[^<>]*>/g, '')
    .replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));/gi, (whole, hex, n) => { const c = hex ? parseInt(hex, 16) : +n; return c <= 0x10ffff ? String.fromCodePoint(c) : whole; })
    .replace(/&([a-z])(grave|acute|circ|tilde|uml|ring|cedil);/gi, (_, letter, accent) => (letter + ACCENTS[accent.toLowerCase()]).normalize('NFC'))
    .replace(/&(\w+);/g, (whole, name) => (Object.hasOwn(SIGNS, name) ? SIGNS[name] : whole))
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
