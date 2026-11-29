// The label a moved action gets in the details More menu, taken from patches/details-more.patch
// itself and run against stand-in buttons: aria-label, tooltip, then text, then the icon's name.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const added = readFileSync(join(here, '..', 'patches', 'details-more.patch'), 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
const start = added.findIndex((l) => l.includes('const wiiuLabel'));
let failed = 0;
const check = (name, ok, detail) => {
    console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' ' + detail));
    failed += ok ? 0 : 1;
};

check('the patch defines wiiuLabel', start >= 0);
if (start >= 0) {
    let end = start;
    while (end < added.length && added[end] !== '        };') {
        end++;
    }
    const wiiuLabel = new Function('return (' + added.slice(start, end + 1).join('\n').replace(/^\s*const wiiuLabel = /, '').replace(/;\s*$/, '') + ')')();
    const button = (attrs, text, classes) => ({
        getAttribute: (n) => (n in attrs ? attrs[n] : null),
        textContent: text,
        classList: classes
    });
    const label = (attrs, text, classes) => wiiuLabel(button(attrs, text, classes));
    check('aria-label wins', label({ 'aria-label': 'Ghost Mode', 'data-tooltip': 'x' }, ' t ', ['btn']) === 'Ghost Mode');
    check('tooltip next', label({ 'data-tooltip': 'Reset' }, 't', ['btn']) === 'Reset');
    check('text next', label({}, '  Mark played ', ['btn', 'played-btn']) === 'Mark played');
    check('icon name from the class', label({}, '  \n ', ['btn', 'btn-icon', 'ghost-btn']) === 'Ghost');
    check('a two word icon name', label({}, '', ['btn', 'next-episode-btn']) === 'Next episode');
    check('never empty', label({}, '', ['btn']) !== '');
}
process.exit(failed ? 1 : 0);
