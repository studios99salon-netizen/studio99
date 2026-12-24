const fixed = k => ({ a: 0, k });
const tween = (...frames) => ({ a: 1, k: frames.map(([t, ...s]) => ({
  t, s, i: { x: [0.26], y: [1] }, o: { x: [0.36], y: [0] },
})) });
const rgb = hex => hex.match(/../g).map(c => parseInt(c, 16) / 255);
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
// Cubic segments use absolute control points. Lottie stores handles relative to vertices.
function curve(name, start, segments, colors, width=0) {
  const v=[start], i=[[0,0]], o=[];
  for(const [a,b,c,d,x,y] of segments) {
    const [u,w]=v.at(-1);
    o.push([a-u,b-w]);
    i.push([c-x,d-y]);
    v.push([x,y]);
  }
  o.push([0,0]);
  const paint=width ? {ty:'st',w:fixed(width),lc:2,lj:2,o:fixed(100),c:fixed([...rgb(colors[0]),1])}
    : gradient(colors,90,88);
  return group(name,[{ty:'sh',ks:fixed({v,i,o,c:!width})},paint],0,0);
}

export { fixed, tween, group, part, curve, gradient };

// Translate the same shape tree at frame zero. Paint order in SVG is reversed.
export function still(scene) {
  const defs=[];
  const first=p=>p.a ? p.k[0].s : p.k;
  const color=values=>'#'+values.slice(0,3).map(n=>Math.round(255*n).toString(16).padStart(2,'0')).join('');
  function draw(node) {
    const tr=node.it.at(-1);
    const [x,y]=first(tr.p), [sx,sy]=first(tr.s);
    const transform=`translate(${x} ${y}) rotate(${first(tr.r)}) scale(${sx/100} ${sy/100})`;
    if(!sx || !sy) return '';
    const [shape,paint]=node.it;
    let content;
    if(shape.ty==='gr') content=node.it.slice(0,-1).reverse().map(draw).join('');
    else {
      let style;
      if(paint.ty==='st') style=`fill="none" stroke="${color(paint.c.k)}" stroke-width="${paint.w.k}"`;
      else {
        const id='g'+defs.length;
        const [x1,y1]=paint.s.k,[x2,y2]=paint.e.k;
        const stops=Array.from({length:paint.g.p},(_,i)=>{
          const [offset,...rgb]=paint.g.k.k.slice(i*4,i*4+4);
          return `<stop offset="${offset}" stop-color="${color(rgb)}"/>`;
        });
        defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops.join('')}</linearGradient>`);
        style=`fill="url(#${id})"`;
      }
      if(shape.ty==='sh'){
        const {v,i,o,c}=shape.ks.k;
        const add=(a,b)=>a.map((x,j)=>x+b[j]);
        const path=v.slice(1).map((end,j)=>`C${add(v[j],o[j])} ${add(end,i[j+1])} ${end}`).join('');
        content=`<path d="M${v[0]}${path}${c?'Z':''}" ${style}/>`;
      } else {
        const [w,h]=shape.s.k;
        content=shape.ty==='el' ? `<ellipse rx="${w/2}" ry="${h/2}" ${style}/>`
          : `<rect x="${-w/2}" y="${-h/2}" width="${w}" height="${h}" rx="${shape.r.k}" ${style}/>`;
      }
    }
    return `<g transform="${transform}" opacity="${first(tr.o)/100}">${content}</g>`;
  }
  const drawing=draw(scene);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400" stroke-linecap="round" stroke-linejoin="round"><defs>${defs.join('')}</defs>${drawing}</svg>\n`;
}
