// The taskbar button while downloading: the app icon with its arrow filling from the top as the downloads advance
// (a band of light when the amount isn't known), and a small count. Same artwork as scripts/icons.mjs.
const S = 64;
function canvas(size) { const c = document.createElement('canvas'); c.width = c.height = size; return [c, c.getContext('2d')]; }

function arrow(x) {
    const p = new Path2D();
    p.roundRect(486, 331.5, 52, 140, 20);
    p.addPath(new Path2D('M426 456.5H598Q624 456.500 607.300 476.400L528.700 586.500Q512 606.500 495.300 586.500L416.700 476.400Q400 456.500 426 456.500Z'));
    x.fill(p);
}

export function drawTaskbar({ fill, phase, count }) {
    const [c, x] = canvas(S);
    x.scale(S / 840, S / 840);
    x.translate(-92, -92);
    x.fillStyle = '#fafafa'; x.beginPath(); x.roundRect(100, 100, 824, 824, 185); x.fill();
    const g = x.createLinearGradient(0, 244, 0, 694);
    g.addColorStop(0, '#ff3333'); g.addColorStop(1, '#cc000d');
    x.fillStyle = g; x.beginPath(); x.roundRect(190, 244, 644, 450, 130); x.fill();
    x.fillStyle = '#cc000d'; x.beginPath(); x.roundRect(330, 735, 364, 44, 22); x.fill();

    // the arrow twice: faint and whole, then white where it is filled; each on a layer of its own, so no seams show
    const layer = (paint) => {
        const [l, y] = canvas(S);
        y.setTransform(x.getTransform());
        y.fillStyle = '#fff';
        arrow(y);
        y.globalCompositeOperation = 'source-in';
        paint(y);
        return l;
    };
    const put = (l) => { x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(l, 0, 0); x.restore(); };
    put(layer((y) => { y.fillStyle = 'rgba(255,255,255,.32)'; y.fillRect(92, 92, 840, 840); }));
    const top = 331.5, h = 275;
    put(layer((y) => {
        if (fill != null) { y.fillStyle = '#fff'; y.fillRect(380, top - 2, 264, h * Math.min(1, Math.max(0, fill)) + 2); return; }
        const at = top - 120 + (h + 240) * phase, b = y.createLinearGradient(0, at - 60, 0, at + 60);
        b.addColorStop(0, 'rgba(255,255,255,0)'); b.addColorStop(0.5, '#fff'); b.addColorStop(1, 'rgba(255,255,255,0)');
        y.fillStyle = b; y.fillRect(92, 92, 840, 840);
    }));

    const [k, z] = canvas(32), t = count > 99 ? '99+' : String(count);
    z.fillStyle = '#d3202a'; z.beginPath(); z.arc(16, 16, 16, 0, 7); z.fill();
    z.fillStyle = '#fff'; z.textAlign = 'center'; z.textBaseline = 'middle';
    z.font = `600 ${t.length === 1 ? 23 : t.length === 2 ? 19 : 14}px "Segoe UI", sans-serif`;
    z.fillText(t, 16, 17);
    return { icon: c.toDataURL(), badge: k.toDataURL(), count };
}
