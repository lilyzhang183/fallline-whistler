'use strict';
// Offline mobile controls. Set FALLLINE_HTML to exercise the iPhone client.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {boot,readApp}=require('./browser.cjs');
const {feed}=require('./fixtures.cjs');
const file=process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html');
const app=readApp(file);
function mobile(){
  const h=boot(app);
  Object.assign(h.context,{innerWidth:390,innerHeight:844});
  h.run('explorePanel()');
  return h;
}
function select(h,id,value){
  const target=h.get(id);
  target.value=value;
  h.document.dispatchEvent({type:'change',target});
}
function disclosure(h,expanded,count){
  assert.equal(h.get('iceFilters')['aria-expanded'],String(expanded));
  assert.equal(h.get('iceCount').hidden,count===0);
  if(count)assert.equal(Number(h.get('iceCount').textContent),count);
}

test('mobile filter count follows changes, dismissal and reset',()=>{
  const h=mobile();
  assert.match(h.get('panel').innerHTML,/aria-controls="iceMore"/);
  disclosure(h,false,0);
  h.run("action('iceFilters')");
  disclosure(h,true,0);
  select(h,'status','open');
  disclosure(h,true,1);
  select(h,'sort','wait');
  disclosure(h,true,2);
  select(h,'sort','key');
  disclosure(h,true,1);
  h.document.dispatchEvent({type:'keydown',key:'Escape',target:h.get('iceFilters')});
  disclosure(h,false,1);
  assert.equal(h.get('clearFilters').hidden,false);
  h.run("action('iceFilters');action('resetFilters')");
  disclosure(h,false,0);
  assert.equal(h.get('clearFilters').hidden,true);
  assert.deepEqual(h.expr('[S.status,S.sort,S.grade,S.onlySaved]'),['all','key','all',false]);
});

test('reported waits stay filtered and sorted with the disclosure open across a refresh',()=>{
  const h=mobile();
  h.run("action('iceFilters')");
  select(h,'status','known');
  select(h,'sort','wait');
  const waits=()=>{
    disclosure(h,true,2);
    const rows=h.expr('filtered.map(i=>[i.id,i.wait])');
    assert.ok(rows.length&&rows.every(([,w],i)=>Number.isFinite(w)&&(!i||rows[i-1][1]<=w)));
    return new Map(rows);
  };
  assert.equal(waits().has(4080),false);
  h.context.updated=feed(app.snapshot,h.clock.now,{4080:{WaitTimeInMinutes:0},4055:{WaitTimeInMinutes:null}});
  h.run('acceptConditions(updated);flushConditions()');
  const after=waits();
  assert.equal(after.get(4080),0);
  assert.equal(after.has(4055),false);
});

test('changing lists closes filters and resets list-specific choices while keeping saved only',()=>{
  const h=mobile();
  h.run("S.saved=new Set([4080,4233,4149,5711]);action('saved');action('iceFilters')");
  select(h,'sort','wait');
  select(h,'status','known');
  h.run("action('kind','trail')");
  disclosure(h,false,0);
  assert.equal(h.get('saveFilter')['aria-pressed'],'true');
  h.run("action('iceFilters')");
  select(h,'grade','0');
  select(h,'status','groom');
  disclosure(h,true,2);
  assert.deepEqual(h.expr('filtered.map(i=>i.id)'),[4233]);
  h.run("action('kind','bowl')");
  disclosure(h,false,0);
  assert.deepEqual(h.expr('filtered.map(i=>i.id)'),[5711]);
  h.run("action('kind','lift')");
  assert.deepEqual(h.expr('filtered.map(i=>i.id)'),[4080]);
});

test('all five map buttons are present once and switch to their own layer',()=>{
  const h=mobile();
  const html=readFileSync(file,'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  const modes=[...html.matchAll(/<button\b[^>]*data-action="mapMode"[^>]*>/g)]
    .map(([tag])=>tag.match(/data-v="([^"]+)"/)?.[1]);
  assert.deepEqual(modes,['trails','feel','weather','cameras','slopes']);
  for(const layer of [...modes.slice(1),modes[0]]){
    h.run(`action('mapMode','${layer}')`);
    assert.equal(h.run('snowMap.currentLayer()'),layer);
  }
});
test('a sort change by itself has a clear action',()=>{
  const h=mobile();
  select(h,'sort','wait');
  disclosure(h,false,1);
  assert.equal(h.get('clearFilters').hidden,false);
  h.run("action('resetFilters')");
  assert.equal(h.run('S.sort'),'key');
});
test('following uses the foreground location, stops cleanly and never starts recording',()=>{
  const h=mobile();
  let watched=0;
  const html=()=>h.get('wxPanel').innerHTML;
  h.context.navigator.geolocation={watchPosition(){return ++watched},clearWatch(){}};
  h.run("action('mapMode','feel');action('mapMode','weather')");
  assert.equal(watched,0);
  h.run("action('locate')");
  const fix=(lat,lon,accuracy)=>{h.clock.now+=50;h.run(`locatorFix({lat:${lat},lon:${lon},accuracy:${accuracy},time:Date.now(),request:selfGPS.request})`)};
  fix(50.069727951,-122.947061762,11);
  assert.match(html(),/GPS · ±11 m/);
  const count=h.requests.length;
  for(const layer of ['feel','trails','weather','cameras','feel'])h.run(`action('mapMode','${layer}')`);
  assert.match(html(),/GPS · ±11 m/);
  assert.equal(h.requests.length,count);
  assert.equal(h.run('!!live||!!track'),false);
  fix(50.112752315,-122.954526305,120);
  assert.match(html(),/GPS · ±120 m/);
  assert.doesNotMatch(html(),/id="metHour"/);
  h.run("action('locate','stop');action('mapMode','trails');action('mapMode','weather')");
  assert.doesNotMatch(html(),/GPS · ±/);
  assert.equal(h.run('hereNow()'),null);
  h.run("action('locate')");
  fix(50.069727951,-122.947061762,14);
  assert.match(html(),/GPS · ±14 m/);
  h.run("failGPS('timeout')");
  assert.doesNotMatch(html(),/GPS · ±/);
});
