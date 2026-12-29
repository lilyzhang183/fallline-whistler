'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const suite=process.env.FALLLINE_TEST_DIR||__dirname;
const {readApp,boot}=require(path.resolve(suite,'browser.cjs'));
const app=readApp(process.env.FALLLINE_HTML||path.join(__dirname,'../index.html'));
function gps(wakeLock){
  const h=boot(app);
  h.context.navigator.wakeLock=wakeLock;
  h.context.navigator.geolocation={watchPosition(){return 1},clearWatch(){}};
  h.run('startTracking()');
  function fix(m,dt=0,accuracy=5){
    h.clock.now+=dt*1000;
    h.run('locationFix('+JSON.stringify({lat:50.06+m*180/Math.PI/6371000,lon:-122.94,alt:1800,accuracy,time:h.clock.now})+')');
  }
  return {...h,fix};
}
test('current, weighted moving average and sustained speed remain consistent through a stop and replay',()=>{
  const h=gps();
  h.fix(0);
  assert.deepEqual(h.expr('[currentTrackSpeed(),stats.avgSpeed,stats.topSpeed]'),[null,null,null]);
  h.fix(40,4);h.fix(41,5);
  assert.equal(h.run('currentTrackSpeed()'),0);
  h.fix(80,8);
  assert.deepEqual(h.expr('[currentTrackSpeed(),stats.avgSpeed,stats.topSpeed,stats.movingDistance,stats.movingSeconds].map(Math.round)'),[18,24,36,80,12]);
  const prior=h.expr('stats');
  h.run('finishTracking()');
  assert.deepEqual(h.expr('stats'),prior);
  h.run('scrub(1)');
  assert.equal(h.get('speedNow').textContent,'36.0');
  assert.equal(h.get('speedAvg').textContent,'36.0');
  h.run('scrub(2)');
  assert.equal(h.get('speedNow').textContent,'18.0');
  assert.equal(h.get('speedAvg').textContent,'24.0');
  assert.equal(h.get('speedTop').textContent,'36.0');
});
test('speed hides on stale fixes, pauses and GPS loss, with no estimated velocity across gaps',async()=>{
  const h=gps();
  h.fix(0);h.fix(40,4);
  await h.advance(11000);
  assert.equal(h.get('speedNow').textContent,'—');
  h.run('togglePause();togglePause()');h.fix(500,2);
  assert.equal(h.run('currentTrackSpeed()'),null);
  h.fix(540,4);
  assert.equal(h.get('speedNow').textContent,'36.0');
  h.fix(570,2,65);
  assert.equal(h.get('speedNow').textContent,'—');
  h.fix(700,3);
  assert.equal(h.run('currentTrackSpeed()'),null);
  assert.equal(h.run('Math.round(stats.movingDistance)'),80);
});
test('drift and impossible jumps do not create movement, and a 1-second spike cannot become top speed',()=>{
  const h=gps();
  h.fix(0);h.fix(5,1);h.fix(80,1.5);h.fix(4,3);
  assert.equal(h.run('stats.movingDistance'),0);
  assert.equal(h.run('stats.distance'),0);
  h.fix(8,2);h.fix(42,1);h.fix(17,1);
  assert.equal(h.run('stats.topSpeed.toFixed(1)'),'15.3'); // 17 m across 4 s
  assert.equal(h.run('Math.round(stats.movingDistance)'),17);
});
test('GPX timing gaps and missing times leave speed unknown',()=>{
  const h=boot(app);
  h.run('activityData({timed:false,source:"import",name:"Imported",points:[[50,-122,null,1000,true],[50.001,-122,null,null,false],[50.002,-122,null,12000,false],[50.003,-122,null,44000,false]]})');
  assert.deepEqual(h.expr('[stats.currentSpeed,stats.avgSpeed,stats.topSpeed,stats.movingSeconds]'),[null,null,null,0]);
});
function lock(){
  return {released:false,addEventListener(type,cb){this.notify=cb},async release(){this.released=true;this.notify?.()}};
}
test('wake lock is opt-in, released on pause, hide and finish, and reacquired only while foregrounded',async()=>{
  const locks=[],h=gps({async request(kind){assert.equal(kind,'screen');const l=lock();locks.push(l);return l}});
  assert.equal(locks.length,0);
  h.run("action('awake')");await h.settle();
  assert.equal(locks.length,1);
  h.run('togglePause()');assert.equal(locks[0].released,true);
  h.run('togglePause()');await h.settle();
  h.visibility(true);assert.equal(locks[1].released,true);
  h.visibility(false);await h.settle();
  h.run('finishTracking()');
  assert.equal(locks[2].released,true);
  assert.equal(h.run('awakeLock'),null);
});
test('late grants and browser denials never keep a finished session awake or interrupt GPS',async()=>{
  let grant;
  const h=gps({request(){return new Promise(resolve=>{grant=resolve})}});
  h.run("action('awake');finishTracking()");
  const l=lock();grant(l);await h.settle();
  assert.equal(l.released,true);
  const denied=gps({async request(){throw Error('denied')}});
  denied.run("action('awake')");await denied.settle();
  assert.deepEqual(denied.expr('[live.keepAwake,live.paused,awakePending]'),[false,false,false]);
  assert(!gps().get('panel').innerHTML.includes('id="screenAwake"'));
});
