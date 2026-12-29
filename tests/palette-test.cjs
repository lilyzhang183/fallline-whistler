'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');

const file=process.env.FALLLINE_HTML||path.join(__dirname,'../index.html');
const css=readFileSync(file,'utf8').split('<style>')[1].split('</style>')[0];
const swatches=new Map([...css.matchAll(/(--[\w-]+):(#\w{6})\b/g)].map(m=>[m[1],m[2]]));

function luminance(value){
  const hex=value.startsWith('var(')?swatches.get(value.slice(4,-1)):value;
  assert.match(hex,/^#[a-f0-9]{6}$/i);
  const channels=hex.slice(1).match(/../g).map(pair=>{
    const c=parseInt(pair,16)/255;
    return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
  });
  return .2126*channels[0]+.7152*channels[1]+.0722*channels[2];
}
function check(text,surface){
  const [light,dark]=[luminance(text),luminance(surface)].sort((a,b)=>b-a);
  assert.ok((light+.05)/(dark+.05)>=4.5,text+' on '+surface);
}

test('small labels on the map, reports and active navigation maintain contrast',()=>{
  for(const [foreground,background] of [
    ['slate','paper'],['slate','cloud-blue'],['cloud-blue','midnight-blue'],
    ['midnight-blue','powder-sky'],['midnight-blue','calm-ocean'],['cocoa','ivory'],
    ['hydrangea','cloud-blue']
  ]) check(swatches.get('--'+foreground),swatches.get('--'+background));
});

test('each snow texture uses legible text on its own fill',()=>{
  const labels=[...css.matchAll(/\.qTag\.\w+\{([^}]+)\}/g)];
  assert.ok(labels.length>=6);
  for(const [,declarations] of labels){
    const properties=Object.fromEntries(declarations.split(';').map(pair=>pair.split(':')));
    check(properties['--deep'],properties['--wash']);
  }
});
