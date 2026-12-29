'use strict';
// Validate the live app logic with fixed, synthetic weather. Use FALLLINE_HTML
// to run the same checks against the native app's embedded page.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {boot,readApp}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const end=Date.parse('2026-12-29T02:00:00Z'),hr=3600000,now=end+10*60000;
const table={rendez:[-2447,-715,1860],round:[1910,-1108,1835],village:[-609,2998,640],nesters:[-1607,4481,662]};
const sample=(i,t)=>({at:end-(24-i)*hr,temp:t,wet:t-.5,rh:95,cloud:90,solar:4,rain:0,snow:0,wind:10,dir:0,gust:30});
const history=t=>Array.from({length:25},(_,i)=>sample(i,t));
function cell(id,temp=-4){
  const [x,y,elevation]=table[id];
  return {id,lat:50.088+(-.6*x+.8*y)/111230,lon:-122.935+(-.8*x-.6*y)/71565,elevation,hours:history(temp)};
}
function fixture(){
  return {resortId:19,fetchedAt:now,
    snow:{surface:'Packed Powder',updatedAt:end,h12:4,h24:8,base:155},
    stations:[['Whistler Peak',2180,-5],['Roundhouse',1835,-4],['Pig Alley',1650,-2],['Whistler Village',640,3]]
      .map(([name,elevation,temp])=>({name,elevation,temp,wind:8,updatedAt:end})),
    model:{source:'HRDPS-West',cells:[cell('rendez'),cell('round'),cell('village',2),cell('nesters',4)]},
    nesters:{source:'ECCC',elevation:662,hours:history(1),latest:{at:now-60000,temp:1,wet:.9,rh:99,rain:.5,depth:20}}};
}
function prep(h,d){
  h.context.wSource=d;
  h.run('globalThis.validReport={...wSource,...validateWeather(wSource,Date.now())}');
}
function at(h,id,d){
  prep(h,d);
  return h.expr(`pointWeather(ground.sample(${table[id][0]},${table[id][1]}),validReport)`);
}
function feel(h,id,d){
  prep(h,d);
  return h.expr(`snowFeel(ground.sample(${table[id][0]},${table[id][1]}),validReport,{},{
    anchors:{Roundhouse:[1910,-1108],'Whistler Peak':[3205,-1595],'Pig Alley':[1430,-581],'Whistler Village':[-609,2998]}})`);
}
test('degree-hour integrals split both crossing directions without cancellation and refuse gaps',()=>{
  const h=boot(app,{now});
  assert.equal(h.run('warmIntegral(3,-1)'),1.125);
  assert.equal(h.run('warmIntegral(-1,3)'),1.125);
  assert.equal(h.run('warmIntegral(1,3)'),2);
  h.context.hist=history(2);
  assert.equal(h.run('weatherHistory(hist).thaw'),48);
  assert.equal(h.run('weatherHistory(hist).cold'),0);
  h.context.hist[5].temp=null;
  assert.equal(h.run('weatherHistory(hist).thaw'),null);
  h.context.hist.splice(6,1);
  assert.equal(h.run('weatherHistory(hist).cold'),null);
});
test('valley comparison uses UTC matches only and reports signed bias separately from mean absolute error',()=>{
  const h=boot(app,{now}),d=fixture();
  assert.equal(at(h,'village',d).m,null);
  assert.deepEqual(h.expr('valleyComparison(validReport)'),{count:25,mae:3,bias:3});
  const model=d.model.cells[3].hours;
  model[0].temp=-2;
  d.nesters.hours.splice(8,1);
  d.nesters.hours.reverse();
  const comp=at(h,'village',d).comparison;
  assert.equal(comp.count,24);assert.equal(comp.mae,3);assert.equal(comp.bias,2.75);
  d.nesters.hours.length=5;
  assert.equal(at(h,'village',d).comparison,null);
});
test('Nesters rain reaches the village only and never substitutes snow depth on Blackcomb',()=>{
  const h=boot(app,{now}),d=fixture();
  assert.equal(at(h,'village',d).rain,'Nesters');
  assert.equal(feel(h,'village',d).brief,'Damp');
  assert.equal(at(h,'rendez',d).valley,null);
  assert.equal(at(h,'rendez',d).cell.id,'rendez');
  assert.equal(feel(h,'rendez',d).kind,'fresh');
  d.nesters.latest.rain=0;
  d.nesters.hours[24].rain=1;
  assert.equal(at(h,'village',d).rain,null);
  d.nesters.latest.rain=null;
  assert.equal(at(h,'village',d).rain,'Nesters');
});
test('a warm-then-cold sequence needs continuous history and independent cold air, wind is local',()=>{
  const h=boot(app,{now}),d=fixture();
  const r=d.model.cells[0];
  r.hours[24].wind=30;
  assert.equal(feel(h,'rendez',d).kind,'wind');
  assert.equal(feel(h,'round',d).kind,'fresh');
  r.hours[15]=sample(15,3);r.hours[16]=sample(16,2);
  assert.equal(feel(h,'rendez',d).brief,'Refreeze');
  r.hours[22].temp=0;
  assert.equal(at(h,'rendez',d).history.refreeze,false);
  r.hours[24].temp=3;
  assert.equal(feel(h,'rendez',d).kind,'unknown');
});
test('bad fields, incorrect sites, missing hours, stale and future series fail independently',()=>{
  const h=boot(app,{now}),d=fixture();
  d.nesters.latest.wet=24;
  const v=at(h,'village',d).v;
  assert.equal(v.wet,null);
  for(const change of [c=>c.lat=0,c=>c.id='abc',c=>c.hours[20].at++,c=>c.hours.pop(),c=>c.elevation=700,
    c=>c.hours.forEach(r=>r.at+=hr),c=>c.hours.forEach(r=>r.at-=2*hr)]){
    const copy=fixture();change(copy.model.cells[0]);
    assert.equal(at(h,'rendez',copy),null);
    assert.equal(at(h,'round',copy).m.temp,-4);
  }
  d.nesters.latest.at=now+1;
  assert.equal(at(h,'village',d).valley,null);
  d.fetchedAt-=601000;
  assert.equal(at(h,'village',d),null);
});
test('hour slider changes local model metrics without changing the live snow estimate or sending a request',()=>{
  const h=boot(app,{now,hash:'#quality'}),d=fixture();
  d.model.cells[0].hours[4]=sample(4,-9);
  h.context.wSource=d;
  h.run("snowMap.receive(wSource);action('wx','feel-rendez');draw()");
  const panel=()=>h.get('wxPanel').innerHTML;
  assert.match(panel(),/Model · 1 km grid/);assert.match(panel(),/Air -4.0°C/);
  assert.doesNotMatch(panel(),/Observed · Valley/);
  const before=panel(),count=h.requests.length;
  const slider=h.get('metHour');slider.value='4';
  h.document.dispatchEvent({type:'input',target:slider});
  assert.match(h.get('metReading').innerHTML,/Air -9.0°C/);
  assert.match(h.get('metMetrics').innerHTML,/-9.5°C/);
  assert.equal(before,panel());
  h.run("action('wx','feel-village')");
  assert.match(panel(),/Observed · Valley/);
  assert.match(panel(),/3.0°C mean absolute error/);assert.match(panel(),/Context only/);
  assert.equal(h.requests.length,count);
});
test('weather can survive a resort outage without fabricating a texture estimate',()=>{
  const h=boot(app,{now,hash:'#quality'}),d=fixture();
  h.context.wSource={...d,snow:null,stations:[]};
  h.run("snowMap.receive(wSource);action('wx','feel-rendez');draw()");
  const panel=h.get('wxPanel').innerHTML;
  assert.match(panel,/No estimate/);
  assert.match(panel,/Model · 1 km grid/);
  assert.doesNotMatch(panel,/Softer patches possible/);
});

test('missing hosted model uses one fixed, anonymous and cached request, independent of map selection',async()=>{
  const h=boot(app,{now,hash:'#quality'}),d=fixture();
  delete d.model;d.tryLocalModel=true;
  h.context.wSource=d;
  h.run("snowMap.receive(wSource);action('wx','feel-rendez');draw()");
  const requests=()=>h.requests.filter(r=>r.url.startsWith('https://api.open-meteo.com/'));
  assert.equal(requests().length,1);
  const request=requests()[0],params=new URL(request.url).searchParams;
  assert.equal(params.get('latitude').split(',').length,20);
  assert.equal(request.init.credentials,'omit');
  assert.equal(request.init.referrerPolicy,'no-referrer');
  assert.equal(request.init.redirect,'error');
  const raw=params.get('latitude').split(',').map((lat,i)=>({
    latitude:+lat,longitude:+params.get('longitude').split(',')[i],location_id:i,
    utc_offset_seconds:0,elevation:+params.get('elevation').split(',')[i],
    hourly_units:{time:'unixtime',temperature_2m:'°C'},
    hourly:{time:history(-4).map(r=>r.at/1000),temperature_2m:Array(25).fill(-4.5)}
  }));
  request.reply(raw);await h.settle();
  assert.match(h.get('wxPanel').innerHTML,/Model · 1 km grid/);
  h.run("action('wx','feel-peak');action('wx','refresh');snowMap.receive(wSource)");
  await h.settle();
  assert.equal(requests().length,1);
  assert.match(h.get('wxPanel').innerHTML,/Air -4.5°C/);
});
