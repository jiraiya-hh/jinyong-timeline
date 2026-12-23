// Tree layout: node tools/build-tree.mjs  (cd tools && npm i once)
// Reads the boxes and links from ../index.html, lays them out with ELK
// (layered, by era), and writes the boxes, era bands and arrows back.
import fs from 'node:fs';
import ELK from 'elkjs/lib/elk.bundled.js';

const file = new URL('../index.html', import.meta.url);
let html = fs.readFileSync(file, 'utf8');
const sizes = fs.existsSync(new URL('sizes.json', import.meta.url))
  ? JSON.parse(fs.readFileSync(new URL('sizes.json', import.meta.url), 'utf8')) : {};

const W = 168, HEAD = 46, R = 26, SLACK = 10;
const eras = JSON.parse(html.match(/const ERAS=(\[.*?\]);/)[1]);
const E = JSON.parse(html.match(/const E=(\[\[.*?\]\]);/)[1]);
const nodes = [...html.matchAll(/<button type="button" class="bx[^"]*" id="n-(\w+)"(?: data-aka="[^"]*")? data-era="(\d)"[^>]*?;(?:min-)?height:(\d+)px[^>]*>/g)]
  .map(m => ({ id: m[1], era: +m[2], h: (sizes[m[1]] || +m[3]) + SLACK }));

const elk = new ELK();
const g = await elk.layout({
  id: 'root',
  layoutOptions: {
    'elk.algorithm': 'layered', 'elk.direction': 'DOWN',
    'elk.edgeRouting': 'ORTHOGONAL', 'elk.partitioning.activate': 'true',
    'elk.spacing.nodeNode': '26', 'elk.layered.spacing.nodeNodeBetweenLayers': '40',
    'elk.layered.spacing.edgeNodeBetweenLayers': '16', 'elk.layered.spacing.edgeEdgeBetweenLayers': '9',
    'elk.spacing.edgeEdge': '9', 'elk.spacing.edgeNode': '14',
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    'elk.layered.crossingMinimization.thoroughness': '60',
    'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    'elk.padding': '[top=20,left=24,bottom=24,right=24]',
    'elk.spacing.nodeNode': '16', 'elk.spacing.edgeNode': '10', 'elk.spacing.edgeEdge': '6',
    'elk.layered.considerModelOrder.strategy': 'NONE', 'elk.layered.layering.strategy': 'COFFMAN_GRAHAM',
    'elk.layered.layering.coffmanGraham.layerBound': '5',
    ...JSON.parse(process.env.OPTS || '{}'),
  },
  children: nodes.map(n => ({ id: n.id, width: W, height: n.h, layoutOptions: { 'elk.partitioning.partition': String(n.era) } })),
  edges: E.map((e, i) => ({ id: 'e' + i, sources: [e[0]], targets: [e[1]] })),
});

// Era bands: make room for each era's label by pushing later eras down.
const pos = Object.fromEntries(g.children.map(c => [c.id, c]));
const top = [], bot = [];
for (const n of nodes) {
  const c = pos[n.id];
  top[n.era] = Math.min(top[n.era] ?? 1e9, c.y);
  bot[n.era] = Math.max(bot[n.era] ?? -1e9, c.y + c.height);
}
for (let k = 1; k < eras.length; k++) if (bot[k - 1] > top[k]) console.warn('era overlap', k);
const cut = eras.map((_, k) => k === 0 ? -1e9 : (bot[k - 1] + top[k]) / 2);
const shift = y => { let s = 0; cut.forEach((b, k) => { if (y >= b) s = HEAD * (k + 1); }); return s; };
const Y = y => y + shift(y);
const bands = eras.map((_, k) => {
  const a = k === 0 ? 0 : Y(cut[k]) - HEAD; // band starts at the gap's midpoint
  return a;
});
const height = Math.ceil(g.height + HEAD * eras.length);
const width = Math.ceil(g.width);

// Edges: rounded orthogonal paths.
const path = pts => {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1], [x, y] = pts[i], [nx, ny] = pts[i + 1];
    const r = Math.min(R, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    const ux = Math.sign(x - px), uy = Math.sign(y - py), vx = Math.sign(nx - x), vy = Math.sign(ny - y);
    d += `L${x - ux * r} ${y - uy * r}Q${x} ${y} ${x + vx * r} ${y + vy * r}`;
  }
  const l = pts[pts.length - 1];
  return d + `L${l[0]} ${l[1]}`;
};
const dashed = e => e[2] === 7 || (e[0] === 'mg' && e[1] === 'rm');
const fan = e => e[0] === 'wa' && e[1] === 'ba';
const col = j => j === 7 ? 'var(--soft)' : `var(--l${j})`;
const marks = [...Array(8)].map((_, j) => `<marker id="a${j}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10L3 5Z" fill="${col(j)}"/></marker>`).join('');
const paths = g.edges.map((ed, i) => {
  const s = ed.sections[0], e = E[i];
  const pts = [s.startPoint, ...(s.bendPoints || []), s.endPoint].map(p => [Math.round(p.x * 10) / 10, Math.round(Y(p.y) * 10) / 10]);
  return `<path class="e" data-i="${i}" d="${path(pts)}" fill="none" stroke="${col(e[2])}" stroke-width="2.5"${fan(e) ? ` stroke-dasharray="2 6" stroke-linecap="round"` : dashed(e) ? ` stroke-dasharray="7 5"` : ''} marker-end="url(#a${e[2]})"/>`;
}).join('');

const bandHtml = eras.map((t, k) => {
  const a = bands[k], b = k + 1 < eras.length ? bands[k + 1] : height;
  return `<div class="bd" style="top:${Math.round(a)}px;height:${Math.round(b - a)}px"><span>${t}</span></div>`;
}).join('');

// Rewrite each box's position, then the canvas around them.
html = html.replace(/(<button type="button" class="bx[^"]*" id="n-(\w+)"(?: data-aka="[^"]*")? data-era="\d" style="--c:var\(--[a-z0-9]+\));left:\d+px;top:\d+px;(?:min-)?height:\d+px/g,
  (_, pre, id) => { const c = pos[id]; return `${pre};left:${Math.round(c.x)}px;top:${Math.round(Y(c.y))}px;min-height:${Math.round(c.height)}px`; });
const boxes = html.match(/<button type="button" class="bx[\s\S]*?(?=<\/div><\/div><\/section>)/)[0];
html = html.replace(/<div class="cv" id="cv"[\s\S]*?(?=<\/div><\/div><\/section>)/,
  `<div class="cv" id="cv" style="width:${width}px;height:${height}px">${bandHtml}<svg aria-hidden="true"><defs>${marks}</defs>${paths}</svg>${boxes}`);
html = html.replace(/const CW=\d+/, `const CW=${width}`);
fs.writeFileSync(file, html);
console.log(`nodes ${nodes.length}, edges ${E.length}, canvas ${width}×${height}`);

// draw.io copy of the same diagram (file + "open in draw.io" link).
const HEX = ['#c22a1f', '#1d5fb0', '#6d3ea6', '#b35c00', '#38302e', '#007a74', '#b02c78', '#655a57'];
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const strip = t => t.replace(/<[^>]+>/g, '');
const cells = [];
eras.forEach((t, k) => {
  const a = bands[k], b = k + 1 < eras.length ? bands[k + 1] : height;
  cells.push(`<mxCell id="band${k}" value="${esc(t)}" style="rounded=0;whiteSpace=wrap;html=1;fillColor=${k % 2 ? '#fbefed' : '#ffffff'};strokeColor=#ddd3d0;align=left;verticalAlign=top;spacingLeft=10;fontStyle=1;fontColor=#b8241b;" vertex="1" parent="1"><mxGeometry x="0" y="${Math.round(a)}" width="${width}" height="${Math.round(b - a)}" as="geometry"/></mxCell>`);
});
for (const m of html.matchAll(/<button type="button" class="bx( hero)?" id="n-(\w+)"(?: data-aka="[^"]*")? data-era="\d" style="--c:var\(--(?:l(\d)|soft)\);left:(\d+)px;top:(\d+)px;(?:min-)?height:(\d+)px">[\s\S]*?<b>(.*?)<\/b><span class="zh"[^>]*>(.*?)<\/span>(?:<small>(.*?)<\/small>)?/g)) {
  const [, hero, id, l, x, y, h, b, zh, sm] = m, c = HEX[l ?? 7];
  const label = `<b>${b}</b><br>${zh}${sm ? `<br><font style="font-size:11px">${strip(sm)}</font>` : ''}`;
  cells.push(`<mxCell id="${id}" value="${esc(label)}" style="rounded=1;arcSize=12;whiteSpace=wrap;html=1;strokeWidth=2;strokeColor=${c};fillColor=${hero ? c : c + '1a'};fontColor=${hero ? '#ffffff' : '#1b1514'};" vertex="1" parent="1"><mxGeometry x="${x}" y="${y}" width="${W}" height="${h}" as="geometry"/></mxCell>`);
}
E.forEach((e, i) => cells.push(`<mxCell id="e${i}" style="edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;strokeWidth=2;strokeColor=${HEX[e[2]]};endArrow=block;endFill=1;${fan(e) ? 'dashed=1;dashPattern=1 4;' : dashed(e) ? 'dashed=1;' : ''}" edge="1" parent="1" source="${e[0]}" target="${e[1]}"><mxGeometry relative="1" as="geometry"/></mxCell>`));
const xml = `<mxfile host="app.diagrams.net"><diagram id="all" name="သိုင်းအမွေ Tree"><mxGraphModel grid="1" gridSize="10" page="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('')}</root></mxGraphModel></diagram></mxfile>`;
fs.writeFileSync(new URL('../jinyong-tree.drawio', import.meta.url), xml);
const RAW = 'https://raw.githubusercontent.com/jiraiya-hh/jinyong-timeline/main/jinyong-tree.drawio';
let page = fs.readFileSync(file, 'utf8');
page = page.replace(/href="https:\/\/app\.diagrams\.net\/[^"]*"( target="_blank" rel="noopener")?/, `href="https://app.diagrams.net/?splash=0#U${encodeURIComponent(RAW)}" target="_blank" rel="noopener"`);
fs.writeFileSync(file, page);
console.log('drawio cells', cells.length);
