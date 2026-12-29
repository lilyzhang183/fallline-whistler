'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {readApp, boot} = require('./browser.cjs');
const app = readApp(process.env.FALLLINE_HTML || path.join(__dirname, '..', 'index.html'));

function recording() {
  const h = boot(app);
  const watchers = [];
  h.context.navigator.geolocation = {
    watchPosition(success, error) {
      watchers.push({success, error});
      return watchers.length - 1;
    },
    clearWatch(id) { watchers[id].cleared = true; }
  };
  function fix(lat, altitude, dt = 0, {accuracy = 5, age = 0, watcher = watchers.at(-1)} = {}) {
    h.clock.now += dt;
    watcher.success({
      coords: {latitude: lat, longitude: -122.94, altitude, accuracy},
      timestamp: h.clock.now - age
    });
  }
  h.run('startTracking()');
  return {...h, watchers, fix};
}

test('cancelling after Replace track preserves the recorded GPX, replay and export', () => {
  const h = recording();
  h.fix(50.06, 1920);
  h.fix(50.0605, 1860, 5000);
  h.run('finishTracking();saveText=(name,data)=>window.exported=data');
  const original = h.run('writeGPX(track)');
  h.run("action('record')");
  assert.match(h.get('modal').innerHTML, /Replace track/);
  h.run("action('recordAgain')");
  assert.match(h.get('modal').innerHTML, /Start tracking/);
  h.run("action('close');action('export')");
  assert.equal(h.run('window.exported'), original);
  assert.deepEqual(h.expr('[stats.runs, replayIndex, track.points.length]'), [1, 1, 2]);
  h.run("action('record');action('recordAgain');action('begin')");
  h.watchers.at(-1).error({code: 1});
  assert.equal(h.run('live.paused'), true);
  h.run("action('finish');window.exported=null;action('export')");
  assert.equal(h.run('window.exported'), original);
});

test('a hidden tab splits GPS and cannot invent distance, vertical, runs or time', () => {
  const h = recording();
  h.fix(50.06, 1920);
  h.visibility(true);
  assert.equal(h.watchers[0].cleared, true);
  h.clock.now += 90000;
  h.visibility(false);
  assert.match(h.get('record').innerHTML, /GPS gap/);
  assert.match(h.get('accuracy').textContent, /interrupted/);
  h.fix(50.069, 1790, 0, {age: 20000});
  h.fix(50.069, 1790, 0, {watcher: h.watchers[0]});
  assert.equal(h.run('live.points.length'), 1);
  h.fix(50.07, 1780);
  assert.deepEqual(h.expr('[stats.distance,stats.vertical,stats.runs,stats.seconds]'), [0, 0, 0, 0]);
  assert.deepEqual(h.expr('activityXY.map(Boolean)'), [true, true]);
  assert.match(h.get('record').innerHTML, /Recording/);
  h.fix(50.0705, 1740, 5000);
  assert.deepEqual(h.expr('[Math.round(stats.distance),stats.vertical,stats.runs,stats.seconds]'), [56, 40, 1, 5]);
  assert.equal(h.run('writeGPX(track).split("<trkseg>").length-1'), 2);
  h.run("finishTracking();scrub(1);window.parts=[];const origLine=line;line=(a,c,...rest)=>{if(c==='#115cf5')window.parts.push(a.map(Boolean));origLine(a,c,...rest)};draw()");
  assert.deepEqual(h.expr('window.parts.at(-1)'), [true, false, true]);
});

test('manual pause rejects cached locations and queued errors after Resume', () => {
  const h = recording();
  h.fix(50.06, 1920);
  h.run('togglePause()');
  h.clock.now += 30000;
  h.run('togglePause()');
  h.watchers[0].error({code: 1});
  h.fix(50.061, 1890, 0, {age: 25000});
  assert.deepEqual(h.expr('[live.paused,live.points.length]'), [false, 1]);
  h.fix(50.062, 1840);
  assert.deepEqual(h.expr('[stats.distance,stats.vertical,live.points.at(-1)[4]]'), [0, 0, true]);
});

test('silent GPS loss, missed watchdog ticks, timeouts and inaccurate points split the recording', async () => {
  const h = recording();
  h.fix(50.06, 1920);
  await h.advance(30500);
  assert.match(h.get('accuracy').textContent, /interrupted/);
  h.fix(50.062, 1880);
  h.fix(50.064, 1840, 35000); // simulated throttled timers
  h.watchers.at(-1).error({code: 3});
  h.fix(50.065, 1800, 5000);
  h.fix(50.0655, 1780, 2500, {accuracy: 125});
  h.fix(50.066, 1760, 2500);
  assert.deepEqual(h.expr('[live.points.length,stats.distance,stats.runs,stats.vertical,stats.seconds]'), [5, 0, 0, 0, 0]);
});

test('good stationary fixes prevent a false signal gap and do not accumulate drift', async () => {
  const h = recording();
  h.fix(50.06, 1920);
  for (let j = 0; j < 4; j++) {
    await h.advance(10000);
    h.fix(50.06001, 1921);
  }
  assert.equal(h.run('live.points.length'), 1);
  assert.equal(h.run('live.interrupted'), false);
  h.fix(50.0605, 1870, 5000);
  assert.deepEqual(h.expr('[Math.round(stats.distance),stats.runs,stats.vertical]'), [56, 1, 50]);
});

test('the live control strip precedes the scroller and GPS callbacks leave both in place', () => {
  const h = recording();
  const panel = h.get('panel');
  const html = panel.innerHTML;
  const scroller = html.indexOf('class="pad scroll"');
  assert.ok(scroller > 0);
  assert.match(html.slice(0,scroller), /id="liveControls"[\s\S]*data-action="pauseLive"[\s\S]*data-action="finish"/);
  Object.defineProperty(panel, 'innerHTML', {
    get: () => html,
    set: () => assert.fail('GPS must not recreate the live controls or scroll container')
  });
  h.fix(50.06, 1920);
  h.fix(50.0605, 1870, 5000);
  assert.equal(h.get('statRuns').textContent, 1);
  assert.match(h.get('trackSlope').textContent, /Terrain/);
  assert.match(h.get('liveChart').innerHTML, /Elevation/);
  h.run("action('pauseLive')");
  assert.match(h.get('pauseButton').innerHTML, /Resume/);
  h.run("action('pauseLive')");
  h.watchers.at(-1).error({code: 1});
  assert.match(h.get('pauseButton').innerHTML, /Resume/);
});

test('terrain projection is independent of GPS altitude and preserves measured descent and export', () => {
  const h = recording();
  h.fix(50.085, 1450);
  h.fix(50.0855, 1400, 5000);
  assert.deepEqual(h.expr('activityXY[0]'), h.expr('trackXY([50.085,-122.94,null])'));
  assert.equal(h.run('stats.vertical'), 50);
  assert.match(h.run('writeGPX(track)'), /<ele>1450\.0<\/ele>/);
});

test('partly timed GPX preserves valid timestamps and leaves missing values unknown', () => {
  const h = boot(app);
  const stamps = ['2026-12-28T08:00:00Z', null, '2026-12-28T08:00:20Z', '2026-12-28T08:00:21Z'];
  const coords = [50.06, 50.0605, 50.061, 50.085];
  const parentElement = {};
  h.context.DOMParser = class {
    parseFromString() {
      return {
        querySelector: () => null, documentElement: {localName:'gpx'},
        getElementsByTagNameNS: () => stamps.map((stamp, i) => ({
          parentElement,
          getAttribute: key => key === 'lat' ? String(coords[i]) : '-122.94',
          getElementsByTagNameNS: (_, key) => key === 'time' && stamp ? [{textContent: stamp}] : []
        }))
      };
    }
  };
  h.run("activityData(readGPX('<gpx/>'))");
  assert.deepEqual(h.expr('track.points.map(p=>p[3])'), stamps.map(t => t && Date.parse(t)));
  assert.equal(h.run('track.timed'), false);
  const gpx = h.run('writeGPX(track)');
  assert.equal(gpx.match(/<time>/g).length, 3);
  assert.ok(gpx.includes('2026-12-28T08:00:20.000Z'));
  assert.equal(h.run('stats.seconds'), 0);
  assert.deepEqual(h.expr('track.points.map(p=>p[4])'), [true, false, false, true]);
  assert.equal(gpx.match(/<trkseg>/g).length, 2); // no line across the impossible 1-second jump
});

test('live statistics and every projected point agree with a full replay, including a pause', () => {
  const h = recording();
  const z = [1920, 1910, 1810, 1780, 1793, 1850, 1970, 1930, null, 1890, 1800, 1750, 1790, 1840, 1870, 1830];
  for (let j = 0; j < z.length; j++) {
    if (j === 10) h.run('togglePause();togglePause()');
    h.fix(50.06 + j * .0005, z[j], 4000);
  }
  const previous = h.expr('[stats,activityXY,replayIndex]');
  h.run('finishTracking()');
  assert.deepEqual(h.expr('[stats,activityXY,replayIndex]'), previous);
  assert.deepEqual(h.expr('[stats.runs,stats.vertical,stats.seconds]'), [4, 310, 56]);
  h.run('activityData(sampleTrack())');
  assert.deepEqual(h.expr('[track.points.length,Math.round(stats.distance),stats.vertical,stats.runs]'), [732, 13204, 1375, 3]);
});
