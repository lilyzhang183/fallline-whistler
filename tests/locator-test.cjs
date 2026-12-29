'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boot, readApp } = require('./browser.cjs');
const app = readApp(require('node:path').join(__dirname, '../index.html'));
const roundhouse = [50.069727951, -122.947061762];
const village = [50.112752315, -122.954526305];

function setup(options) {
  const h = boot(app,options);
  const requests=[], cleared=[];
  h.context.navigator.geolocation = {
    watchPosition(ok, bad, opts) { requests.push({ok,bad,opts}); return requests.length-1; },
    clearWatch(id) { cleared.push(id); }
  };
  function send([latitude,longitude]=roundhouse,accuracy=11,i=-1,time=h.clock.now) {
    requests.at(i).ok({coords:{latitude,longitude,accuracy,altitude:0},timestamp:time});
  }
  function locate(action='') { h.run("action('locate',"+JSON.stringify(action)+")"); }
  function tapDot() {
    h.run('canvas.setPointerCapture=()=>{}; canvas.onpointerdown({button:0,pointerId:7,clientX:view.w/2,clientY:view.h/2}); canvas.onpointerup({pointerId:7,offsetX:view.w/2,offsetY:view.h/2})');
  }
  return {...h,send,locate,tapDot,watches:requests,cleared};
}
test('Locate me uses foreground GPS on demand with no track, persistence, or network request',()=>{
  for(const hosted of [true,false]){
    const h=setup({hosted});
    assert.ok(!h.run('selfGPS.on'));
    const net=h.requests.length,cache=[...h.cache];
    h.locate();
    assert.deepEqual([h.watches[0].opts.enableHighAccuracy,h.watches[0].opts.maximumAge],[true,0]);
    h.send();
    assert.match(h.get('gpsStatus').textContent,/You .*±11 m/);
    assert.equal(h.get('gpsDo').dataset.v,'slopes');
    assert.deepEqual(h.expr('[Math.round(view.x),Math.round(view.y),Math.round(hereNow().ground.height),...pos(hereNow().xy)]'),[1910,-1159,1823,500,350]);
    assert.ok(!h.run('track||live'));
    assert.equal(h.requests.length,net);
    assert.deepEqual([...h.cache],cache);
    h.locate('stop');
    assert.equal(h.get('gpsBar').hidden,true);
    assert.deepEqual(h.cleared,[0]);
    h.send(village);
    assert.equal(h.run('selfGPS.fix'),null);
  }
});
test('tapping the dot retains the actual ground point even with overlapping mountain faces',()=>{
  const h=setup();
  h.locate();h.send([50.08161683,-122.86205932]);
  assert.ok(h.run('Math.abs(hereNow().ground.y-ground.visible(...hereNow().xy).y)>300'));
  h.tapDot();
  assert.equal(h.run('slopes.active()'),true);
  assert.equal(h.get('sAt').textContent,'Your GPS');
  assert.match(h.get('sCoords').textContent,/50.08162.*122.86206/);
  h.run("action('slopeFit','Both')");
  assert.notEqual(h.get('sAt').textContent,'Your GPS');
  assert.equal(h.get('gpsDo').dataset.v,'center');
  h.locate('center');
  assert.equal(h.get('sAt').textContent,'Your GPS');
  h.locate('stop');
  assert.notEqual(h.get('sAt').textContent,'Your GPS');
});
test('user pan releases follow, Recenter returns to the newest position',()=>{
  const h=setup();h.locate();h.send();
  h.run("canvas.onkeydown({key:'ArrowLeft',preventDefault(){}})");
  const camera=h.expr('[view.x,view.y]');
  h.clock.now+=1000;h.send(village);
  assert.deepEqual(h.expr('[view.x,view.y]'),camera);
  assert.equal(h.get('gpsDo').textContent,'Recenter');
  h.locate('center');
  assert.deepEqual(h.expr('[Math.round(view.x),Math.round(view.y)]'),[-534,3105]);
});
test('points beyond Explore are offered Slopes only where there is terrain data',()=>{
  const h=setup();h.locate();h.send([50.012480806,-122.846968141]);
  assert.equal(h.run('hereNow().xy'),null);
  assert.equal(h.get('gpsDo').dataset.v,'slopes');
  h.locate('slopes');
  assert.equal(h.get('sAt').textContent,'Your GPS');
  h.clock.now+=1000;h.send([49.28,-123.12]);
  assert.equal(h.get('gpsStatus').textContent,'Outside resort map');
  assert.notEqual(h.get('sAt').textContent,'Your GPS');
  h.locate('details');assert.match(h.get('modal').innerHTML,/outside its terrain grid/);
});
test('edge points remain centered and points outside the terrain are never snapped to it',()=>{
  const h=setup();h.locate();h.send(h.expr('worldPoint([8100,0])'));
  assert.deepEqual(h.expr('pos(hereNow().xy)'),[500,350]);
  h.clock.now+=1000;h.send(h.expr('worldPoint([8101,0])'));
  assert.equal(h.run('hereNow().ground'),null);
});
test('permission errors can be retried and old responses cannot resurrect a location',()=>{
  const h=setup();h.locate();h.watches[0].bad({code:1});
  assert.equal(h.get('gpsStatus').textContent,'Location blocked');
  h.locate('help');assert.match(h.get('modal').innerHTML,/Location Services/);
  h.locate('retry');h.send(village,5,0);
  assert.equal(h.run('hereNow()'),null);
  h.send();h.watches[0].bad({code:1});
  assert.ok(h.run('hereNow().xy'));
  h.watches[1].bad({code:1});
  assert.ok(!h.run('selfGPS.running||hereNow()'));
});
test('stale and invalid readings cannot replace a fresh fix or start a track',async()=>{
  const h=setup();h.locate();h.send(roundhouse,7,-1,h.clock.now-40000);
  h.send([NaN,-122]);h.send(village,-1);h.send(village,3000);
  assert.equal(h.run('hereNow()'),null);
  await h.advance(22001);
  assert.equal(h.run('selfGPS.issue'),'weak');
  h.locate('retry');h.send(roundhouse,105);
  assert.match(h.get('gpsStatus').textContent,/Approx/);
  h.send(village,5,-1,h.clock.now-500);
  assert.equal(h.run('hereNow().accuracy'),105);
  assert.ok(!h.run('track||live'));
});
test('stationary watch renews, drops stale pin after 30 seconds, then times out with help',async()=>{
  const h=setup();h.locate();h.send();
  await h.advance(22001);
  assert.equal(h.watches.length,2);
  assert.deepEqual(h.cleared,[0]);
  assert.ok(h.run('hereNow()'));
  await h.advance(8100);
  assert.equal(h.run('selfGPS.fix'),null);
  assert.equal(h.get('gpsStatus').textContent,'Finding you…');
  await h.advance(11000);
  assert.equal(h.get('gpsDo').dataset.v,'help');
  assert.equal(h.run('selfGPS.issue'),'timeout');
});
test('hidden pages release the watch, require fresh GPS on return, and respect Stop',()=>{
  const h=setup();h.locate();h.send();h.visibility(true);
  assert.deepEqual(h.cleared,[0]);assert.equal(h.run('selfGPS.fix'),null);
  h.visibility(false);assert.equal(h.watches.length,2);
  h.send(village,8,0);assert.equal(h.run('hereNow()'),null);
  h.send();assert.ok(h.run('hereNow()'));
  h.locate('stop');h.visibility(true);h.visibility(false);
  assert.deepEqual(h.cleared,[0,1]);assert.equal(h.watches.length,2);
});
test('Locate me and ski recording have separate watches and stop independently',()=>{
  const h=setup();h.run('startTracking()');h.locate();h.send();
  assert.equal(h.run('live.points.length'),0);
  h.locate('stop');assert.deepEqual(h.cleared,[1]);
  h.send(village,6,0);assert.equal(h.run('live.points.length'),1);
  h.locate();h.send();h.run('finishTracking()');assert.ok(h.run('hereNow()'));
  assert.deepEqual(h.cleared,[1,0]);
});
test('browser fallback, insecure contexts and missing location support',()=>{
  const h=setup();h.run('window.isSecureContext=false');h.locate();
  assert.equal(h.run('selfGPS.issue'),'insecure');
  h.run('window.isSecureContext=true;delete navigator.geolocation');h.locate();
  assert.equal(h.run('selfGPS.issue'),'unsupported');
  h.context.navigator.geolocation={getCurrentPosition:ok=>ok({coords:{latitude:village[0],longitude:village[1],accuracy:9},timestamp:h.clock.now})};
  h.locate();assert.ok(h.run('hereNow()?.ground'));
});

test('the GPS neighborhood stays tappable after selecting a distant lift, plan or bowls',()=>{
  for(const previous of ["openItem(4076)","changeTab('plan')","action('kind','bowl')"]){
    const h=setup();
    h.run(previous);
    h.locate();h.send(village);h.run('draw()');
    assert.equal(h.run('S.selected'),0);
    assert.ok(h.run('segments.length>0'),previous);
    h.locate('slopes');
    assert.equal(h.get('sContext').hidden,true);
    assert.equal(h.get('sAt').textContent,'Your GPS');
  }
});
test('selecting a route leg releases the camera until Recenter',()=>{
  const h=setup();
  h.run("changeTab('plan')");
  h.locate();h.send(village);
  h.run("action('fitLeg','0')");
  const focus=h.expr('[view.x,view.y,view.z]');
  assert.equal(h.run('selfGPS.following'),false);
  h.clock.now+=1000;h.send();
  assert.deepEqual(h.expr('[view.x,view.y,view.z]'),focus);
  h.locate('center');
  assert.deepEqual(h.expr('pos(hereNow().xy)'),[500,350]);
});
