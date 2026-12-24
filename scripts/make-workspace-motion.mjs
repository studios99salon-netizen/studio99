// Generate the compact feature icons and Pip's five transparent scenes.
import { writeFile } from 'node:fs/promises';
import { fixed, tween, group, part, curve, still } from './pip/ink.mjs';

const blue = ['a4c9ff', '5179ff', '2849de', '202e9d'];
const gold = ['fff1a8', 'ffbd52', 'ee8135'];
const ink = ['5464b2', '1f2959'];
const body = [
  part('Pin', 0, 0, 13, 13, gold),
  group('Minute', [part('Hand', 0, -15, 6, 34, ink, 0, 3)], 0, 0,
    tween([0, 40], [16, 33], [50, 90], [68, 72], [82, 79], [134, 40])),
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
      40 * side, -44, tween(...[[0, 39], [78, 39], [84, 48], [90, 32], [96, 44], [104, 39], [136, 39]].map(([t, a]) => [t, side * a]))),
    part('Clock stand', side * 35, 48, 13, 30, ink, -side * 35, 6),
  );
}
const shadow = group('Contact shadow', [1, 2, 3, 4, 5].map(i =>
  part('Penumbra', 0, 0, 56 + 10 * i, 4 + 2 * i, ink, 0, 0, 4)), 110, 188, 0, 100,
  tween([0, 100, 100], [108, 75, 72], [216, 100, 100]));
const animation = {
  v: '5.10.0', fr: 60, ip: 0, op: 216, w: 220, h: 202, assets: [],
  layers: [{ ty: 4, ind: 1, nm: 'Shift clock', ip: 0, op: 216, st: 0, sr: 1,
    ks: { p: fixed([0, 0]), a: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100) },
    shapes: [] }],
};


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

// Pip, a little salon apprentice. Local joints keep the ears, gaze, paws and props
// independent. Every take begins and ends on the same drawing as its still.
const fur = ['ffdf9c','ffb65f','f58a40'];
const cream = ['fffefa','fff7e7','ffdfbb'];
const stripe = ['f79a43','de6127'];
const coral = ['ff8c79','ffc5a0'];
const dark = ['45213a','27162a'];
const solid = c => [c,c];
const dot = (x,y,w,h,p,a=0) => part('Detail',x,y,w,h,p,a);
const scale = n => fixed([n,n]);
const sides = [-1,1];

const line=(start,segments,color,width)=>curve('Stroke',start,segments,[color],width);
function eye(side,wink) {
  const blink=wink && side===1 ? [100,100] : [100,4];
  return group('Blink',[
    dot(-2.2,-3.4,3.8,4.2,solid('ffffff')),dot(2.1,2.6,1.8,1.8,solid('ffc998')),
    dot(0,0,12,16,dark),
  ],[[0,side*22,3],[20,side*22,3],[30,side*22+2,5],[65,side*22+2,5],[78,side*22,3]],0,0,100,
    tween([0,100,100],[68,100,100],[72,...blink],[76,100,100]));
}
function ear(side) {
  return group('Ear',[
    curve('Inside',[-9,-9],[[-10,-32,-7,-35,1,-29],[10,-23,16,-11,17,-4],[4,0,-4,1,-9,-9]],coral),
    curve('Outer',[-17,1],[[-19,-24,-16,-48,-4,-44],[8,-41,27,-19,29,-5],[25,13,-16,18,-17,1]],fur),
  ],side*38,-12,tween([0,0],[56,0],[62,-10*side],[68,5*side],[79,0]),100,fixed([-side*100,100]));
}
const flower = group('Daisy clip',[
  dot(0,0,8,8,gold),
  ...Array.from({length:5},(_,j)=>group('Petal',[dot(0,-6,8,11,ivory)],0,0,j*72)),
  dot(0,1,20,21,stripe)
],35,-26,tween([0,12],[21,12],[42,1],[55,18],[74,10],[90,12]));
function face(wink) {
  return [
    flower, ...sides.map(s=>eye(s,wink)),
    line([-9,14],[[-8,19,-2,18,0,13],[2,18,8,19,9,14]],'662e2b',1.9),
    curve('Nose',[-4,10],[[-4,7,4,7,4,10],[4,12,1,14,0,14],[-1,14,-4,12,-4,10]],dark),
    ...sides.flatMap(s=>[
      dot(34*s,13,14,7,['ff9f86','ff846b'],-s*10),
      ...[0,1].map(n=>line([44*s,10+n*6],[[49*s,10+n*6,54*s,9+n*8,59*s,8+n*10]],'be542a',1.8)),
      dot(7*s,16,22,17,solid('fff6df')),
      dot(16*s,-28,7,13,stripe,s*15),
    ]),
    dot(0,-32,10,18,stripe),
    curve('Cream bib',[-51,14],[[-30,13,-21,21,-10,12],[-5,7,5,7,10,12],[21,21,30,13,51,14],[46,46,-44,46,-51,14]],cream),
    curve('Cheeks',[-55,5],[[-55,-26,-33,-41,0,-41],[33,-41,55,-26,55,5],[58,30,33,43,0,43],[-33,43,-58,30,-55,5]],fur),
    ...sides.map(ear),
  ];
}
// The elbow turns at the shoulder. The wrist follows a few frames later.
function waveArm(){
  const palm=group('Palm',[
    dot(0,2,10,8,coral),
    ...[-1,0,1].map(s=>dot(s*5,-5+Math.abs(s)*1.6,3.6,4,coral)),
    dot(0,0,24,24,cream)
  ],-24,-17,tween([0,-12],[17,-26],[36,12],[53,-20],[71,9],[90,-16],[115,-12]));
  const elbow=curve('Elbow',[-33,-14],[
    [-33,-23,-17,-24,-14,-16],[-12,-8,-7,-9,0,-10],
    [13,-11,14,9,1,11],[-19,14,-32,2,-33,-14]
  ],fur);
  return group('Wave',[palm,elbow],-27,43,
    tween([0,0],[14,-13],[32,15],[49,-10],[66,12],[85,-4],[110,0]));
}

// A curved mitten wraps over the edge. Mirror the same drawing for the other side.
function grip(name,x,y,side) {
  return group(name,[
    line([-7,-2],[[-5,-3,-3,-3,-1,-2]],'ebbb89',.85),
    line([-7,2],[[-5,1,-3,1,-1,2]],'ebbb89',.85),
    curve('Mitten',[-8,-4],[[-7,-11,5,-12,9,-5],[14,4,6,12,-3,9],
      [-8,8,-10,6,-8,3],[-11,1,-11,-2,-8,-4]],cream)
  ],x,y,side*12,100,fixed([side*100,100]));
}
const props = {...illustrations, 'shift-clock': body,
  profile:[part('Clasp',20,2,20,14,gold,0,7),dot(17,2,5,5,ink),
    part('Wallet',0,7,56,34,plum,0,7),part('Cash',-3,-9,43,23,mint,-10,4),
    part('Coin',4,-20,24,24,gold,0,12),part('Fold',0,0,56,40,ink,0,7)]};
function pip(name) {
  const wave=name==='scissors';
  const greeting=wave || name==='shift-clock';
  const pose={'shift-clock':-9, scissors:11, tasks:-6, calendar:7, profile:5}[name];
  const propScale= name==='profile'?100:42;
  const tail=group('Tail',[
    line([42,-24],[[43,-26,43,-29,43,-31]],'ffedcf',15),
    line([32,-16],[[36,-15,40,-12,44,-12]],'dc6927',3),
    line([0,0],[[29,9,43,-6,43,-31]],'ed8838',15),
  ],24,62,tween([0,0],[37,-10],[71,6],[102,-8],[143,0]));
  const head=group('Head',face(wave),[[0,0,-13],[12,0,-9],[31,2,-17],[56,2,-14],[87,-1,-16],[116,0,-12],[143,0,-13]],0,
    tween([0,-4],[15,-2],[42,pose],[65,pose*.7],[97,-5],[143,-4]));
  const right=wave ? -7 : greeting ? 21 : 25;
  const wrist=wave ? 16 : 9;
  const sleeve=group('Right arm',[
    curve('Bent arm',[-21,-8],[[-9,-12,7,-14,10,-4],[16,15,-5,17,-22,10],[-30,7,-30,-6,-21,-8]],fur)
  ],right,wrist,0,100,fixed([-62,100]));
  const accessory=group('Show and tell',[
    ...greeting ? [] : [grip('Hold',-25,9,-1)],
    grip('Grip',right,wrist,1),
    group(name,props[name],0,0,wave?42:-7,100,scale(propScale)),
    sleeve,
    ...greeting ? [] : [part('Left arm',-30,9,26,23,fur,-15)],
  ],greeting ? [[0,8,44],[18,7,47],[42,12,33],[64,11,38],[92,12,35],[122,8,44],[143,8,44]].map(([t,x,y])=>[t,wave?x+20:x,y])
    : [[0,0,46],[14,-1,49],[40,3,35],[63,2,40],[92,4,37],[137,0,46]],0,
    tween([0,0],[40,12],[61,-6],[79,5],[104,0]));
  return [
    ...greeting ? [waveArm()] : [], accessory,head,
    group('Torso',[
    part('Apron pocket',0,52,27,16,['477afe','2442b8'],0,6),
    ...sides.map(s=>dot(s*19,37,5,5,gold)),
    part('Apron',0,44,58,48,blue,0,15),part('Coat',0,41,74,61,fur),
    ],0,0,0,100,tween([0,100,100],[13,103,96],[32,98,103],[53,101,99],[73,100,100])),

    ...sides.map(s=>part('Foot',s*20,68,30,18,cream)),
    tail,
  ];
}
for(const name of Object.keys(props)) {
  const actor=group('Pip',pip(name),110,105,0,100,scale(108));
  const floor=group('Shadow',[1,2,3,4,5].map(i=>part('Soft edge',0,0,70+i*12,5+i*2,ink,0,0,4)),110,185);
  const glints=[[28,68],[189,42],[185,97]].map(([x,y],i)=>group('Glint',[
    part('Ray',0,0,3,15,gold,0,2),part('Ray',0,0,14,3,gold,0,2)
  ],x,y,tween([0,0],[143,90],[167,0]),100,tween([0,0,0],[12+i*14,0,0],[34+i*14,105,105],[58+i*14,0,0])));
  const scene=group('Studio 99',[...glints,actor,floor],-20,-10,0,100,scale(200));
  const layer={...animation.layers[0],nm:name,op:168,shapes:[scene]};
  const file='public/animations/pip-'+name;
  await writeFile(file+'.json',JSON.stringify({...animation,v:'5.12.2',w:400,h:400,op:168,layers:[layer]}));
  await writeFile(file+'.svg',still(scene));
}
