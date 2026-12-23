// Starts a window: keeps its copy of the app's state up to date and draws it.
import { html, render } from './kit.js';
import { Lang } from '../core/lang.js';
import { MainView } from './main-view.js';
import { SettingsView } from './settings-view.js';
import { drawTaskbar } from './taskbar.js';

const settings = location.hash === '#settings';
const rows = new Map();
let st = null, order = [];

window.ytd.onState((d) => {
    if (d.order) order = d.order;
    for (const r of d.rows ?? []) rows.set(r.id, r);
    if (d.order) for (const id of rows.keys()) if (!order.includes(id)) rows.delete(id);
    delete d.rows;
    st = { ...st, ...d, jobs: order.map((id) => rows.get(id)).filter(Boolean) };
    Lang.hebrew = st.hebrew;
    document.documentElement.lang = st.hebrew ? 'he' : 'en';
    document.documentElement.dir = st.hebrew ? 'rtl' : 'ltr';
    render(html`<${settings ? SettingsView : MainView} st=${st}/>`, document.getElementById('root'));
});
if (!settings) {
    window.ytd.onPlay((u) => new Audio(u).play().catch(() => {}));
    window.ytd.onDraw((d) => window.ytd.drawn(drawTaskbar(d)));
}
// a file or link dropped outside the drop handler must not replace the page
for (const t of ['dragover', 'drop']) window.addEventListener(t, (e) => e.preventDefault());
await window.ytd.init();
