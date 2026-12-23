// Original vector Lottie. The bells and hands pivot independently on the floating clock.
import { writeFile } from 'node:fs/promises';

const fixed = k => ({ a: 0, k });
const tween = (...frames) => ({ a: 1, k: frames.map(([t, ...s]) => ({
  t, s, i: { x: [0.6], y: [1] }, o: { x: [0.4], y: [0] },
})) });
const rgb = hex => hex.match(/../g).map(c => parseInt(c, 16) / 255);
const blue = ['a4c9ff', '5179ff', '2849de', '202e9d'];
const gold = ['fff1a8', 'ffbd52', 'ee8135'];
const ink = ['5464b2', '1f2959'];
const gradient = (colors, w, h) => ({
  ty: 'gf', t: 1, o: fixed(100), r: 1,
  s: fixed([-w * .25, -h * .46]), e: fixed([w * .25, h * .46]),
  g: { p: colors.length, k: fixed(colors.flatMap((c, i) => [i / (colors.length - 1), ...rgb(c)])) },
});
function group(name, items, x, y, angle = 0, opacity = 100, scale = fixed([100, 100])) {
  return { ty: 'gr', nm: name, it: [...items, {
    ty: 'tr', p: Array.isArray(x) ? tween(...x) : fixed([x, y]), a: fixed([0, 0]),
    r: typeof angle === 'number' ? fixed(angle) : angle, s: scale, o: fixed(opacity),
  }] };
}
function part(name, x, y, w, h, colors, angle = 0, radius, opacity = 100) {
  const shape = { ty: radius ? 'rc' : 'el', d: 1, p: fixed([0, 0]), s: fixed([w, h]), r: fixed(radius || 0) };
  return group(name, [shape, gradient(colors, w, h)], x, y, angle, opacity);
}
const body = [
  part('Pin', 0, 0, 13, 13, gold),
  group('Minute', [part('Hand', 0, -15, 6, 34, ink, 0, 3)], 0, 0,
    tween([0, 40], [54, 60], [108, 80], [162, 60], [216, 40])),
  part('Hour', -10, -8, 7, 29, ink, -51, 3.5),
  ...[0, 90, 180, 270].map(a => group('Index', [part('Tick', 0, -36, 4, 8, ['98a3ce', '7887b5'], 0, 2)], 0, 0, a)),
  part('Porcelain', -1, 0, 88, 88, ['c6d2f8', 'ffffff', 'f8f9ff', 'dfe6ff']),
  part('Inset', -1, -1, 95, 95, ['2437bb', '608aff', '91baff']),
  part('Case', 0, 0, 116, 116, blue),
  part('Depth', 3, 3, 117, 117, ['8296f4', '374ddb', '1b298e']),
];
for (const side of [-1, 1]) {
  body.push(
    group('Bell', [part('Cap', 0, -9, 44, 30, gold, 0, 15), part('Stem', 0, 6, 7, 19, ink, 0, 3)],
      40 * side, -44, tween(...[[0, 39], [78, 39], [84, 48], [90, 32], [96, 44], [104, 39], [216, 39]].map(([t, a]) => [t, side * a]))),
    part('Foot', side * 35, 48, 13, 30, ink, -side * 35, 6),
  );
}
const clock = group('Clock', body, [[0, 110, 111], [108, 110, 101], [216, 110, 111]], 0,
  tween([0, -7], [108, 5], [216, -7]));
const shadow = group('Contact shadow', [1, 2, 3, 4, 5].map(i =>
  part('Penumbra', 0, 0, 56 + 10 * i, 4 + 2 * i, ink, 0, 0, 4)), 110, 188, 0, 100,
  tween([0, 100, 100], [108, 75, 72], [216, 100, 100]));
const animation = {
  v: '5.10.0', fr: 60, ip: 0, op: 216, w: 220, h: 202, assets: [],
  layers: [{ ty: 4, ind: 1, nm: 'Shift clock', ip: 0, op: 216, st: 0, sr: 1,
    ks: { p: fixed([0, 0]), a: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100) },
    shapes: [clock, shadow] }],
};
await writeFile('public/animations/shift-clock.json', JSON.stringify(animation));

// The smaller illustrations return to their resting pose after a single gesture.
const ivory = ['ffffff', 'edf0ff', 'c8cef0'];
const plum = ['e0cbff', '9264f1', '5234aa'];
const rose = ['ffbdd3', 'f37397', 'b13363'];
const mint = ['9ff9de', '24bb99', '097361'];
const pop = t => tween([0,100,100], [t,100,100], [t+10,120,120], [t+22,100,100]);
const illustrations = {
  calendar: [
    ...[-31,31].map(x => part('Ring', x, -51, 11, 30, ink, 0, 6)),
    ...[-31,0,31].flatMap((x,i) => [-1,27].map((y,j) =>
      group('Day', [part('Date',0,0,17,16,i===1 && j ? rose : blue,0,5)],x,y,0,100,pop(6+i*9+j*4)))),
    part('Paper',0,9,121,93,ivory,0,16),
    part('Cover',0,2,128,119,rose,0,20),
  ],
  tasks: [
    part('Clip',0,-55,54,23,gold,0,9),
    ...[-25,5,35].flatMap((y,i) => [
      group('Check', [part('Dot',0,0,17,17,mint)],-29,y,0,100,pop(7+12*i)),
      part('Line',13,y,46,8,plum,0,4),
    ]),
    part('Paper',0,1,96,119,ivory,0,12),
    part('Board',0,2,112,135,plum,0,16),
  ],
  profile: [
    group('Gold badge', [part('Centre',0,0,25,25,gold),part('Badge',0,0,37,37,ivory)],42,33,0,100,pop(18)),
    part('Head',0,-20,47,47,ivory),
    part('Shoulders',0,26,80,36,ivory,0,18),
    part('Medallion',0,0,130,130,rose),
    part('Rim',2,4,132,132,plum),
  ],
  scissors: [
    part('Pin',0,0,14,14,gold),
    ...[-1,1].map(side=>group('Shear',[
      part('Opening',0,44,26,26,['f4f3ef','f4f3ef']),
      part('Handle',0,44,47,47,blue),
      part('Blade',0,-23,15,103,['abc2fa','6984d7','273886'],0,8),
    ],0,0,tween(...[[0,25],[16,8],[30,25],[43,8],[63,25]].map(([t,a])=>[t,side*a])))),
  ],
};
for (const [name,items] of Object.entries(illustrations)) {
  const art = group(name,items,[[0,110,104],[32,110,93],[72,110,104]],0,tween([0,-6],[32,6],[72,-6]));
  const layer = {...animation.layers[0],nm:name,op:72,shapes:[art,shadow]};
  await writeFile(`public/animations/${name}.json`,JSON.stringify({...animation,op:72,layers:[layer]}));
}

// A transparent portrait composition. The lower half stays clear for live, scalable text.
for (const [name, parts] of Object.entries({...illustrations, 'shift-clock': body})) {
  const isClock = name === 'shift-clock';
  const duration = isClock ? 216 : 108;
  const subject = isClock ? clock : group(name, parts, [[0,110,104],[38,110,95],[duration,110,104]],0,
    tween([0,-6],[38,5],[duration,-6]));
  const art = group('Portrait', [subject,shadow], 0, 42);
  const sparkles = [[26,93],[192,126],[23,187],[174,211]].map(([x,y],i) => {
    const color = i%2 ? blue : gold;
    return group('Glint', [part('Light',0,0,3,13,color,0,2),part('Light',0,0,13,3,color,0,2)],
      x,y,tween([0,0],[duration,90]),100,tween([0,0,0],[10+i*10,0,0],[26+i*10,100,100],[58+i*10,0,0]));
  });
  const layer = {...animation.layers[0],nm:name,op:duration,shapes:[...sparkles,art]};
  await writeFile(`public/animations/tour-${name}.json`,JSON.stringify({...animation,h:480,op:duration,layers:[layer]}));
}
