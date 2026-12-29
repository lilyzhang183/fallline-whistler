'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const folder=process.env.FALLLINE_TEST_DIR||__dirname;
const {boot,readApp}=require(path.resolve(folder,'browser.cjs'));
const app=readApp(process.env.FALLLINE_HTML||path.join(__dirname,'../index.html'));
function recorder(){
  const h=boot(app);
  let send;
  h.context.navigator.geolocation={watchPosition(fn){send=fn;return 11},clearWatch(){}};
  h.run('startTracking()');
  h.run(`
    const spyCircle=circle,spyLabel=label;
    let endpoint='';
    circle=(x,y,r,bg,...rest)=>{if(r===7.3&&bg==='#095af8')endpoint='dot';spyCircle(x,y,r,bg,...rest)};
    label=(t,...rest)=>{if(t==='Last fix')endpoint='stale';spyLabel(t,...rest)};
  `);
  function fix(latitude,accuracy=6){
    h.clock.now+=5000;
    send({coords:{latitude,longitude:-122.94,altitude:1400,accuracy},timestamp:h.clock.now});
  }
  function cursor(){return h.run("endpoint='';draw();endpoint")}
  return {...h,fix,cursor};
}
test('first stationary GPS fix beyond the map shows immediate coverage feedback',async()=>{
  const h=recorder();
  assert.equal(h.get('offMap').hidden,true);
  h.fix(49.4);
  assert.equal(h.get('offMap').hidden,false);
  assert.match(h.get('accuracy').textContent,/Outside this map .*±6 m/);
  assert.equal(h.cursor(),'');
  h.fix(49.400005,7);
  await h.advance(1000);
  assert.match(h.get('accuracy').textContent,/Outside this map .*±7 m/);
  assert.equal(h.get('offMap').hidden,false);
  assert.deepEqual(h.expr('[live.points.length,stats.distance,stats.vertical]'),[1,0,0]);
});
test('leaving and re-entering the chart evaluates the latest point, retaining prior segments',()=>{
  const h=recorder();
  h.fix(50.07);
  assert.equal(h.get('offMap').hidden,true);
  assert.equal(h.cursor(),'dot');
  h.run('togglePause();togglePause()');
  h.fix(49.4);
  assert.equal(h.get('offMap').hidden,false);
  assert.equal(h.cursor(),'');
  h.run('togglePause();togglePause()');
  h.fix(50.07);
  assert.equal(h.get('offMap').hidden,true);
  assert.equal(h.cursor(),'dot');
  assert.deepEqual(h.expr('activityXY.map(Boolean)'),[true,false,true]);
  assert.equal(h.run('stats.distance'),0);
});
test('lost signal changes the recorded endpoint and the next good fix restores it',async()=>{
  const h=recorder();
  h.fix(50.07);
  assert.equal(h.cursor(),'dot');
  await h.advance(31000);
  assert.equal(h.cursor(),'stale');
  assert.match(h.get('accuracy').textContent,/interrupted/);
  h.fix(50.071);
  assert.equal(h.cursor(),'dot');
  h.fix(50.072,41);
  assert.equal(h.cursor(),'stale');
  assert.equal(h.run('live.points.length'),2);
  h.run('finishTracking();scrub(0)');
  assert.equal(h.cursor(),'dot');
  h.run('scrub(1)');
  assert.equal(h.cursor(),'dot');
});
test('manual pause and resume do not present old coordinates as current while waiting for GPS',()=>{
  const h=recorder();h.fix(50.07);
  h.run('togglePause()');
  assert.equal(h.cursor(),'stale');
  h.run('togglePause()');
  assert.equal(h.cursor(),'stale');
  h.fix(50.071);
  assert.equal(h.cursor(),'dot');
});
