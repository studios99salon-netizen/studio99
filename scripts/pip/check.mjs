// npm ci --prefix scripts/pip && npm test --prefix scripts/pip
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import CanvasKit from 'canvaskit-wasm/full';

const kit=await CanvasKit();
const size=200;
const surface=kit.MakeSurface(size,size);
const canvas=surface.getCanvas();
const format={width:size,height:size,colorType:kit.ColorType.RGBA_8888,
  alphaType:kit.AlphaType.Unpremul,colorSpace:kit.ColorSpace.SRGB};

function render(clip,frame) {
  canvas.clear(kit.TRANSPARENT);
  clip.seekFrame(frame);
  clip.render(canvas,kit.LTRBRect(0,0,size,size));
  return canvas.readPixels(0,0,format);
}

// Isolate contact points so the face, tail and shadow can't conceal a gap.
function isolate(source,names) {
  function keep(node) {
    if(node.ty==='tr' || names.includes(node.nm)) return true;
    if(node.ty!=='gr') return false;
    node.it=node.it.filter(keep);
    return node.it.length>1;
  }
  const data=JSON.parse(source);
  assert(keep(data.layers[0].shapes[0]));
  return kit.MakeAnimation(JSON.stringify(data));
}
function overlap(a,b) {
  for(let i=3;i<a.length;i+=4) if(a[i]>100 && b[i]>100) return true;
  return false;
}
const poses=new Set();
for(const name of ['welcome','badge','cake','bloom','sunrise','camera','shift-clock','calendar','tasks','scissors','profile']) {
  const source=readFileSync(new URL('../../public/animations/pip-'+name+'.json',import.meta.url),'utf8');
  const {fr,w,h,ip,op,assets}=JSON.parse(source);
  assert.deepEqual([fr,w,h,ip,op,assets],[60,400,400,0,168,[]]);
  const clip=kit.MakeAnimation(source);
  const prop=isolate(source,[name]);
  const hand=isolate(source,['Grip']);
  const waving=['scissors','shift-clock'].includes(name);
  const arm=isolate(source,[waving?'Wave':'Hold']);
  const right=isolate(source,['Right arm']);
  const left=isolate(source,[waving?'Elbow':'Left arm']);
  const paw=isolate(source,[waving?'Palm':'Hold']);
  const body=isolate(source,['Coat']);
  const feet=isolate(source,['Foot']);
  const still=render(clip,0);
  const head=isolate(source,['Head']);
  const portrait=Buffer.from(render(head,0)).toString('base64');
  assert(!poses.has(portrait),name+' duplicates another character');
  poses.add(portrait);
  head.delete();
  const feetAtRest=render(feet,0);
  for(let frame=0;frame<op;frame++){
    const label=name+' frame '+frame;
    const pixels=render(clip,frame);
    for(let i=0;i<size;i++){
      for(const j of [i,size*i,size*i+size-1,size*(size-1)+i])
        assert(!pixels[4*j+3],label+' clipped');
    }
    const torso=render(body,frame), object=render(prop,frame), supporting=render(arm,frame);
    const sleeve=render(right,frame), elbow=render(left,frame);
    assert(overlap(render(paw,frame),elbow),label+' left wrist separated');
    assert(overlap(render(hand,frame),sleeve),label+' right wrist separated');
    assert(overlap(sleeve,torso),label+' right shoulder separated');
    assert(overlap(elbow,torso),label+' left shoulder separated');
    assert(overlap(render(hand,frame),object),label+' grip slipped');
    assert(overlap(supporting,waving?torso:object),label+' detached arm');
    assert(overlap(supporting,torso),label+' lost shoulder contact');
    assert(overlap(feetAtRest,torso),label+' lost foot contact');
    assert(Buffer.from(render(feet,frame)).equals(Buffer.from(feetAtRest)),label+' foot moved');
    if(frame===op-1) assert(Buffer.from(still).equals(Buffer.from(pixels)),label+' loop seam');
  }
  for(const a of [clip,prop,hand,arm,body,feet,right,left,paw]) a.delete();
  console.log(name,op,'frames passed');
}
surface.dispose();

const portraits = kit.MakeSurface(size,size);
const badges = new Set();
for (let variant=0; variant<6; variant++) {
  const source=readFileSync(new URL('../../public/animations/pip-saved-'+variant+'.json',import.meta.url),'utf8');
  const clip=kit.MakeAnimation(source);
  const ctx=portraits.getCanvas();
  let first;
  for(let f=0;f<168;f++) {
    ctx.clear(kit.TRANSPARENT);
    clip.seekFrame(f);
    clip.render(ctx,kit.LTRBRect(0,0,size,size));
    const pixels=Buffer.from(ctx.readPixels(0,0,format));
    if(!f) first=pixels;
    if(f===167) assert(first.equals(pixels),'badge seam');
    for(let i=0;i<size;i++)
      for(const j of [i,size*i,size*i+size-1,size*(size-1)+i])
        assert(!pixels[4*j+3],'badge clipped');
  }
  badges.add(first.toString('base64'));
  clip.delete();
}
assert.equal(badges.size,6);
portraits.dispose();
console.log('Six saved badges passed');
