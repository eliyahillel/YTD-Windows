// Two `reg export` files → the keys and values that are new or changed.
import { readFileSync } from 'node:fs';
const read = (f) => { const m = new Map(); let k = ''; for (const l of readFileSync(f, 'utf16le').replace(/\\\r?\n\s*/g, '').split(/\r?\n/)) { if (l.startsWith('[')) { k = l; m.set(k, ''); } else if (l) m.set(k + ' ' + l.split('=')[0], l); } return m; };
const [a, b] = process.argv.slice(2).map(read);
for (const [k, v] of b) if (a.get(k) !== v) console.log((a.has(k) ? 'changed ' : 'new     ') + k.slice(0, 260));
