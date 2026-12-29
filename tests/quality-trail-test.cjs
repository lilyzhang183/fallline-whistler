'use strict';
// node --test tests/quality-trail-test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {boot,readApp} = require('./browser.cjs');
const {feed} = require('./fixtures.cjs');
const app = readApp(process.env.FALLLINE_HTML || path.join(__dirname,'../index.html'));
const at = (h,x,y,id=0)=>h.expr(`qualityTrail(ground.sample(${x},${y}),${id})`);
const trail = (id=0,groom=null,reason='',closed=false)=>({id,groom,reason,closed});
async function update(h,edits={}){
  const body=feed(app.snapshot,h.clock.now,edits);
  // Native refresh is manual via WebKit. Exercise the same report validator
  // directly there and use the browser harness's simulated fetch on the web.
  if(h.run('typeof resortReport')==='function'){
    h.context.trailFixture=body;
    h.run('acceptConditions(trailFixture)');
  }else{
    if(h.requests.at(-1)?.done)h.run('refreshConditions(true)');
    await h.settle();
    h.requests.at(-1).reply(body);
    await h.settle();
  }
  assert.equal(h.run('conditionState()'),'Live');
}
async function live(edits={}){
  const h=boot(app);
  await update(h,edits);
  return h;
}

test('ground distance uses segments, includes 12 m and ignores overhead lifts',async()=>{
  const h=await live();
  // Fantastic is vertical in grid space here, at x=77 from y=1333 to 1418.
  assert.deepEqual(at(h,89,1375.5),trail(4210,true));
  assert.deepEqual(at(h,89.01,1375.5),trail());
  assert.deepEqual(at(h,1908.35,244.3),trail(4098,true)); // Bear Cub under Big Red
  assert.deepEqual(at(h,1908.35,244.3,4055),trail(4055)); // explicit lift
  assert.deepEqual(at(h,1920,600),trail()); // lift only
  assert.deepEqual(at(h,0,0),trail());
  assert.deepEqual(h.expr('qualityTrail(null)'),trail());
});

test('planner connectors, bowl centerlines and area anchors never imply trail grooming',async()=>{
  const h=await live({5705:{IsGroomed:true}});
  assert.deepEqual(at(h,2089,444),trail()); // Pony Trail lower access, connector 19
  assert.deepEqual(at(h,-4207,-927),trail()); // Ruby Bowl, illustrative shape 4
  assert.deepEqual(at(h,2186.7,-4467.7),trail()); // North Flute Bowl
  assert.deepEqual(at(h,1379,-528),trail(6950,true)); // real trail across Ego Bowl
  assert.deepEqual(at(h,1379,-528,4175),trail(4175));
  assert.deepEqual(at(h,-2909,265,5705),trail(5705));
});

test('a closed bowl is distinct from a closed chair, even when the planner assumes open terrain',async()=>{
  const h=await live({5705:{IsOpen:false,IsGroomed:true},4055:{Status:'Closed'}});
  h.run('planMode(true)');
  assert.deepEqual(at(h,2186,-4467,5705),trail(5705,null,'Trail closed',true));
  assert.deepEqual(at(h,1920,600,4055),trail(4055));
});

test('a shared shape or crossing cannot identify the run even when both rows agree',async()=>{
  const h=await live();
  for(const [x,y] of [
    [-3062,-2334], // Cloud Nine Upper and Lower, different grooming
    [2182,-68], // Franz's Upper, Mid and Lower, different openings
    [-2639,-2481], // Panorama Lower, Mid and Upper, all groomed
    [-2758,543] // Buzz Cut meets Honeycomb Lower on a separate geometry
  ])assert.deepEqual(at(h,x,y),trail(0,null,'Overlapping trails'));
  assert.deepEqual(at(h,-3062,-2334,4089),trail(4089,true));
  assert.deepEqual(at(h,-3062,-2334,4094),trail(4094,false));
  const missing=await live({4094:null,4233:null});
  assert.deepEqual(at(missing,-3062,-2334),trail(0,null,'Overlapping trails'));
  assert.deepEqual(at(missing,-2909,265),trail(4233,null,'Trail status unknown'));
});

test('grooming distinguishes false from unknown and never overrides a closed trail',async()=>{
  const h=await live({4149:{IsOpen:false,IsGroomed:true}});
  assert.deepEqual(at(h,-2909,265),trail(4233,true));
  assert.deepEqual(at(h,1734,-2583),trail(5986,false));
  assert.deepEqual(at(h,-1704,-1880),trail(5755,null,'Grooming unreported'));
  h.run('planMode(true)');
  assert.equal(h.run('mapRows()[4149].open'),true);
  assert.deepEqual(at(h,3532,155),trail(4149,null,'Trail closed',true));
});

test('only a current verified report contributes status, even when geometry is cached',async()=>{
  const h=boot(app);
  const crosscut=()=>at(h,-2909,265);
  assert.deepEqual(crosscut(),trail(4233));
  assert.deepEqual(at(h,3532,155,4149),trail(4149));
  await update(h);
  assert.deepEqual(crosscut(),trail(4233,true));
  const saved=boot(app,{cache:new Map(h.cache),now:h.clock.now+1});
  assert.deepEqual(at(saved,-2909,265),trail(4233));
  h.clock.now+=15*60000+1;
  assert.equal(h.run('conditionState()'),'Stale');
  assert.deepEqual(crosscut(),trail(4233));
  await update(h,{4233:{IsGroomed:false}});
  assert.deepEqual(crosscut(),trail(4233,false));
  h.connectivity(false);
  assert.equal(h.run('conditionState()'),'Offline');
  assert.deepEqual(crosscut(),trail(4233));
});

test('a GPS selection needs a current fix at that location within the accuracy limit',async()=>{
  const h=await live();
  h.run(`const selectedGPS={...ground.sample(-2909,265),gpsSample:true};
    Object.assign(selfGPS,{on:true,running:true,fix:{ground:selectedGPS,accuracy:13,time:Date.now()}})`);
  const check=()=>h.expr('qualityTrail(selectedGPS)');
  assert.deepEqual(check(),trail());
  h.run('selfGPS.fix.accuracy=8');
  assert.deepEqual(check(),trail(4233,true));
  h.clock.now+=30001;
  assert.deepEqual(check(),trail());
});
