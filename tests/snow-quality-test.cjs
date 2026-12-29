'use strict';
// Exercise the web or iPhone release directly with synthetic station observations.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readApp,boot}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const minute=60000,now=Date.parse('2026-12-29T02:00:00Z');
const anchors={'Roundhouse':[1910,-1108],'Pig Alley':[1430,-581],'Whistler Peak':[3205,-1595],'Whistler Village':[-609,2998]};
const point={x:1910,y:-1108,height:1750,gx:0,gy:0};
const station=(name,elevation,temp,wind=5)=>({name,elevation,temp,wind,updatedAt:now-minute});
function feed(){
  return {resortId:19,fetchedAt:now,
    snow:{updatedAt:now-minute,h12:5,h24:7,base:199,surface:'Packed powder'},
    stations:[station('Roundhouse',1850,-6),station('Pig Alley',1650,-2)],
    forecast:{updatedAt:now-minute,freezing:3000,day:80,night:30}};
}
function check(h,d=feed(),p={},trail={},options={}){
  Object.assign(h.context,{qDataset:d,qPosition:{...point,...p},qMatch:trail,qOptions:{anchors,now,...options}});
  return h.expr('snowFeel(qPosition,qDataset,qMatch,qOptions)');
}
test('interpolates from the actual elevations and preserves inversions without using the forecast as an observation',()=>{
  const h=boot(app,{now}),d=feed();
  const q=check(h,d);
  assert.equal(q.air,-4);
  assert.equal(q.kind,'fresh');
  assert.equal(q.confidence,'Moderate confidence');
  assert.equal(q.solar,'night');
  assert.equal(check(h,d,{height:1650}).pair.length,1);
  d.stations.reverse();
  d.forecast.freezing=300;
  assert.equal(check(h,d,{height:1800}).air,-5);
  d.stations[0].temp=-8;
  d.stations[1].temp=-4;
  const inverse=check(h,d);
  assert.equal(inverse.air,-6);
  assert(inverse.issues.includes('Temperature inversion'));
  assert.equal(inverse.confidence,'Low confidence');
});
test('a held-out sensor tests the local temperature relationship and can suppress an unreliable estimate',()=>{
  const h=boot(app,{now}),d=feed();
  d.stations.push(station('Whistler Peak',2050,-8));
  assert.deepEqual(check(h,d).checks,[{station:'Roundhouse',delta:1}]);
  d.stations[0].temp=-8;
  assert(check(h,d).issues.some(s=>s.includes('cross-check')));
  d.stations[0].temp=-12;
  assert.equal(check(h,d).kind,'unknown');
  d.stations[2].updatedAt=now-29*minute;
  assert.deepEqual(check(h,d).checks,[]);
});
test('no extrapolation or estimates for stale, failed, coarse, out-of-range or missing inputs',()=>{
  const h=boot(app,{now});
  for(const options of [{coarse:true},{outside:true},{failed:true},{anchors:{}},{now:now+10*minute+1}]){
    assert.equal(check(h,feed(),{},{},options).kind,'unknown');
  }
  for(const height of [1649,1851,NaN])assert.equal(check(h,feed(),{height}).kind,'unknown');
  for(const mutate of [d=>delete d.stations,d=>d.stations[0].temp=null,d=>d.stations[0].updatedAt=now-61*minute,
    d=>d.stations[0].elevation=2800,d=>d.snow.updatedAt=now-721*minute,d=>d.snow.base=0,
    d=>d.snow.surface='Bare grass',d=>delete d.snow,d=>d.fetchedAt=now+6*minute]){
    const d=feed();mutate(d);
    assert.equal(check(h,d).kind,'unknown',String(mutate));
  }
  assert.equal(check(h,feed(),{},{closed:true,groom:true}).label,'Closed terrain');
});
test('unverified times, remote stations and Blackcomb carry explicit uncertainty',()=>{
  const h=boot(app,{now}),d=feed();
  d.stations.forEach(s=>s.updatedAt=null);
  const q=check(h,d,{x:-2250},{},{blackcomb:true});
  assert.equal(q.confidence,'Low confidence');
  assert(q.issues.includes('Station times unavailable')&&q.issues.includes('Whistler stations only'));
  assert(!q.wind);
  const late=feed();late.stations[0].updatedAt=now-24*minute;
  assert(check(h,late).issues.some(s=>s.includes('different times')));
});
test('separates packed, new, wind-affected, conflicting wet and firm reports with conservative boundaries',()=>{
  const h=boot(app,{now}),d=feed();
  assert.equal(check(h,d,{},{groom:true}).kind,'packed');
  d.stations.forEach(s=>s.wind=25);
  assert.equal(check(h,d).kind,'wind');
  d.snow.h12=0;
  assert.equal(check(h,d).kind,'packed');
  d.snow.h12=null;
  assert.equal(check(h,d).kind,'wind');
  d.snow.h24=0;d.snow.surface='Wet granular';
  assert.equal(check(h,d).kind,'mixed');
  d.snow.surface='Hard frozen';
  assert.equal(check(h,d).kind,'firm');
  d.snow.surface='';
  assert.equal(check(h,d).kind,'unknown');
  for(const s of d.stations)s.temp=-2.15;
  assert.equal(check(h,d).kind,'mixed');
  for(const s of d.stations)s.temp=3;
  assert.equal(check(h,d).kind,'soft');
});
test('the sun model uses Pacific mountain coordinates, time, slope direction and terrain screening',()=>{
  const h=boot(app,{now});
  const light=(gx,gy,time='2026-03-20T20:20:00Z',height=2500)=>
    h.run(`terrainSun({...ground.sample(3205,-1595),height:${height},gx:${gx},gy:${gy}},Date.parse('${time}'))`);
  assert.equal(light(-.6,.8),'sun');
  assert.equal(light(.9,-1.2),'shade');
  assert.equal(light(-.6,.8,'2026-03-20T08:20:00Z'),'night');
  assert.equal(light(-.6,.8,undefined,1700),'shade');
});
const label=h=>h.get('wxPanel').innerHTML.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
function map(){
  const h=boot(app,{now,hash:'#quality'});
  const d=feed();
  d.stations[0].temp=-4;
  d.stations.push(station('Whistler Peak',2180,-5),station('Whistler Village',640,4));
  h.context.qMock=d;
  h.run('snowMap.receive(qMock);draw()');
  return h;
}
test('direct link shows seven estimates and a Blackcomb detail with evidence without transmitting a selection',()=>{
  const h=map();
  assert(h.run('snowMap.active()'));
  assert.match(label(h),/Estimated snow quality/);
  assert.equal((h.get('wxPins').innerHTML.match(/data-v="feel-/g)||[]).length,7);
  const count=h.requests.length;
  h.run("action('wx','feel-rendez');draw()");
  assert.match(label(h),/Rendezvous .*Low confidence/);
  assert.match(label(h),/Whistler stations only/);
  assert.match(label(h),/Air cross-check/);
  assert.match(label(h),/No verified grooming/);
  assert.equal(h.requests.length,count);
  h.run("action('wx','overview');action('wx','feel-glacier');draw()");
  assert.match(label(h),/Glacier Creek .*Snow estimate/);
  h.run("action('wx','refresh');snowMap.receive(null)");
  assert.match(label(h),/No estimate/);
});
test('run comparison switches terrain samples and never promotes demo report to verified status',()=>{
  const h=map();
  h.run("action('wx','close');openItem(4149);action('wx','item');draw()");
  assert.match(label(h),/Peak to Creek Lower .*Upper .*Middle .*Lower /);
  assert.match(label(h),/Current status unavailable/);
  assert.doesNotMatch(label(h),/Closed terrain|Grooming is confirmed/);
  const height=()=>Number(label(h).split('~')[1].split(' m')[0].replace(/,/g,''));
  const middle=height();
  h.run("action('wx','part-2');draw()");
  const lower=height();
  h.run("action('wx','part-0');draw()");
  assert(height()>middle&&middle>lower);
  assert.match(h.get('wxPanel').innerHTML,/part-0" aria-pressed="true"/);
});
