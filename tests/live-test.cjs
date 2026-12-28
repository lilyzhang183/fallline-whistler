'use strict';
// node --test tests/live-test.cjs     (Node 18+, no dependencies or network)
// Optionally set FALLLINE_HTML to a second assembled browser artifact.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {readApp, boot} = require('./browser.cjs');
const {feed, invalidResponses} = require('./fixtures.cjs');
const app = readApp(process.env.FALLLINE_HTML || path.join(__dirname, '../index.html'));
const snapshot = app.snapshot, minute = 60000;
const reportAt = (h, edits, lag = 0) => feed(snapshot, h.clock.now - lag, edits);
const state = h => h.run('conditionState()');
const pending = h => h.requests.filter(q => !q.done);
const actual = h => h.expr('[latest,report,byId,observed]');
const routeInfo = h => h.expr('plans.map(q=>[q.time,q.wait,q.missing,q.path.flatMap(e=>e.ids)])');
const reportPlan = (h, to) => h.run("Object.assign(S,{to:" + JSON.stringify(to) + "}); changeTab('plan')");
const doImport = (h, data) => {
  h.context.fileText = JSON.stringify(data);
  h.run('applyReport(fileText)');
};
async function start(opts) {
  const h = boot(app, opts);
  await h.settle();
  if (!h.requests.length) await h.advance(1000);
  assert.equal(h.run('SYNC_MS'), 5 * minute);
  assert.equal(h.requests.length, 1, 'One automatic check when opening the page');
  return h;
}
async function finish(h, body, status = 200) {
  assert.equal(pending(h).length, 1, 'Expected one pending fetch');
  const req = pending(h)[0];
  if (body === undefined) req.fail();
  else req.reply(body, status);
  await h.settle();
  assert.equal(h.run('busy'), false, 'Cleared refresh state');
}
async function refresh(h, body, status = 200) {
  const n = h.requests.length;
  h.run('refreshConditions(true)');
  await h.settle();
  assert.equal(h.requests.length, n + 1, 'Manual check sent one request');
  await finish(h, body, status);
}

test('fixture reconstructs the 337 bundled rows without changing status or location', () => {
  const h = boot(app);
  h.context.fileText = JSON.stringify(feed(snapshot, snapshot.time));
  assert.equal(snapshot.items.length, 337);
  assert.deepEqual(h.expr('parseReport(fileText)'), snapshot);
});

test('startup and five-minute polling do not send GPS, plan or saved preference data', async () => {
  const h = await start();
  assert.notEqual(state(h), 'Live', 'The demo cannot start live');
  const first = reportAt(h, {4080:{WaitTimeInMinutes:7}});
  await finish(h, first);
  assert.equal(state(h), 'Live');
  assert.deepEqual(h.expr('[demoMode, byId[4080].wait, report.time]'), [false,7,Date.parse(first.Date)]);
  h.run("S.saved.add(4080); S.scenario={4080:{wait:41}}; S.to='rendez'");
  await h.advance(5*minute - 1);
  assert.equal(h.requests.length, 1, 'No early poll');
  await h.advance(1);
  assert.equal(h.requests.length, 2, 'Poll at five minutes');
  await finish(h, reportAt(h, {4080:{WaitTimeInMinutes:11}}));
  assert.deepEqual(h.expr('[byId[4080].wait, S.saved.has(4080)]'), [11,true]);
  assert.equal(state(h), 'Live');
  for(const req of h.requests){
    assert.equal(req.init.method || 'GET','GET');
    assert(req.init.body == null);
    assert.equal(req.init.credentials,'omit');
    assert.equal(req.init.referrerPolicy,'no-referrer');
    assert.equal(req.init.cache,'no-store');
    assert.equal(req.url,h.requests[0].url);
    assert(!req.url.includes('4080') && !req.url.includes('rendez'));
  }
});

test('only fresh upstream timestamps count as Live, even after a successful recheck', async () => {
  const h = await start();
  const report = reportAt(h, {}, 15*minute);
  await finish(h, report);
  assert.equal(state(h), 'Live', '15 minutes is still within the freshness window');
  h.clock.now += 1;
  assert.equal(state(h), 'Stale');
  const count = h.run('observed.length');
  await refresh(h, report);
  assert.equal(state(h), 'Stale', 'Do not substitute download time for resort time');
  assert.equal(h.run('observed.length'), count, 'Repeated timestamps do not double-count wait history');
  await refresh(h, reportAt(h, {}));
  assert.equal(state(h), 'Live');
});

test('initial failure keeps demo data, a later outage keeps the last good report and recovery resumes', async () => {
  const h = await start();
  await finish(h);
  assert.equal(state(h), 'Demo');
  assert.deepEqual(h.expr('report'), snapshot);
  const good = reportAt(h, {4080:{WaitTimeInMinutes:3}});
  await refresh(h, good);
  const prior = actual(h);
  assert.equal(state(h), 'Live');
  await refresh(h, reportAt(h, {4080:{WaitTimeInMinutes:44}}), 503);
  assert.equal(state(h), 'Offline');
  assert.deepEqual(actual(h), prior);
  await refresh(h);
  assert.equal(state(h), 'Offline');
  assert.deepEqual(actual(h), prior);
  h.clock.now += minute;
  await refresh(h, reportAt(h, {4080:{WaitTimeInMinutes:16}}));
  assert.equal(state(h), 'Live');
  assert.equal(h.run('byId[4080].wait'), 16);
});

test('invalid, incomplete and out-of-order responses cannot roll back the active report or poison the cache', async () => {
  const h = await start();
  await finish(h, reportAt(h, {4080:{WaitTimeInMinutes:8}}));
  const prior = actual(h);
  const saved = h.cache.get('ff-report');
  assert(saved, 'Snapshot persisted locally');
  h.clock.now += minute;
  const fixtures = invalidResponses(snapshot,h.clock.now);
  fixtures.push(['older report', reportAt(h, {4080:{Status:'Closed'}}, minute+1)]);
  for (const [reason,bad] of fixtures){
    await refresh(h, bad);
    assert.deepEqual(actual(h), prior, reason);
    assert.equal(h.cache.get('ff-report'), saved, reason);
    assert.notEqual(state(h), 'Live', reason);
  }
});

test('a cached snapshot or a fresh manual file is not a verified Live feed', async () => {
  const byFile = await start();
  await finish(byFile);
  const update = reportAt(byFile, {4080:{WaitTimeInMinutes:22}});
  doImport(byFile, update);
  assert.equal(byFile.run('byId[4080].wait'), 22);
  assert.notEqual(state(byFile), 'Live');
  const next = await start({cache:new Map(byFile.cache), now:byFile.clock.now + minute});
  assert.equal(next.run('byId[4080].wait'), 22);
  assert.notEqual(state(next), 'Live');
  await finish(next);
  assert.equal(state(next), 'Offline');
  assert.equal(next.run('byId[4080].wait'), 22);
  await refresh(next, reportAt(next, {4080:{WaitTimeInMinutes:7}}));
  assert.equal(state(next), 'Live');
  next.clock.now += minute;
  doImport(next, reportAt(next,{4080:{WaitTimeInMinutes:0}}));
  assert.equal(next.run('byId[4080].wait'),0);
  assert.notEqual(state(next),'Live', 'Local import must not inherit previous verification');
});

test('report-mode route recalculates on polling, including zero vs unknown waits and a closure', async () => {
  const h = await start();
  await finish(h, reportAt(h,{4080:{WaitTimeInMinutes:8}}));
  reportPlan(h,'via-4080');
  assert.deepEqual(routeInfo(h),[[19,8,0,[4080]]]);
  for (const [edits, expected] of [
    [{WaitTimeInMinutes:0},[[11,0,0,[4080]]]],
    [{WaitTimeInMinutes:null},[[11,0,1,[4080]]]],
    [{Status:'OnHold',WaitTimeInMinutes:0},[]],
    [null,[]],
    [{WaitTimeInMinutes:4},[[15,4,0,[4080]]]]
  ]){
    await h.advance(5*minute);
    await finish(h,reportAt(h,{4080:edits}));
    assert.equal(h.run('S.tab'),'plan');
    assert.equal(h.run('S.to'),'via-4080');
    assert.deepEqual(routeInfo(h),expected);
  }
  reportPlan(h,'rendez');
  assert.deepEqual(routeInfo(h)[0][3],[4080]);
  h.clock.now += minute;
  await refresh(h, reportAt(h,{4080:{WaitTimeInMinutes:60}}));
  assert(routeInfo(h).length && !routeInfo(h)[0][3].includes(4080),'A long line should displace the direct gondola');
  reportPlan(h,'via-4175');
  assert(routeInfo(h).length > 0);
  h.clock.now += minute;
  await refresh(h,reportAt(h,{4175:{IsOpen:false}}));
  assert.equal(h.run('byId[4175].open'),false);
  assert.deepEqual(routeInfo(h),[], 'Closed trail no longer available in report mode');
});

test('all-open assumptions, edits and saved plan stay independent of report waits and closures', async () => {
  const h = await start();
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:8}}));
  h.run("enterMode(true); Object.assign(S,{to:'via-4080',planStart:615,planWait:10,scenario:{4080:{wait:16},4057:{skip:true}}});changeTab('plan');saveAhead()");
  const preview = () => h.expr('[S.allOpen,S.planStart,S.planWait,S.scenario,S.to,aheadPlans,plans.map(q=>[q.time,q.wait,routeCode(q)])]');
  const original = preview();
  assert.equal(h.run('aheadPlans.length'),1);
  assert.deepEqual(routeInfo(h),[[27,16,0,[4080]]]);
  const shelf = h.cache.get('ff-aheadPlans-v1');
  await h.advance(5*minute);
  await finish(h,reportAt(h,{4080:{Status:'Closed',WaitTimeInMinutes:0}}));
  assert.deepEqual(preview(),original);
  assert.equal(h.cache.get('ff-aheadPlans-v1'),shelf);
  assert.deepEqual(h.expr('[byId[4080].open,byId[4080].wait,mapRows()[4080].open]'),[false,null,true]);
  h.run("planMode(false,true)");
  assert.equal(h.run('S.allOpen'),false);
  assert.deepEqual(routeInfo(h),[], 'Switching back to report must honor the new closure');
  assert.deepEqual(h.expr('S.scenario'),{'4057':{skip:true}});
  assert.deepEqual(h.expr('SNAPSHOT'), snapshot, 'Do not overwrite the original daytime sample');
});

test('a timestamp collision cannot turn modified imported waits into verified Live results', async () => {
  const h = await start();
  await finish(h);
  const manual = reportAt(h,{4080:{WaitTimeInMinutes:40}});
  doImport(h,manual);
  assert.equal(h.run('byId[4080].wait'),40);
  const verified = reportAt(h,{4080:{WaitTimeInMinutes:3}});
  assert.equal(verified.Date,manual.Date);
  await refresh(h,verified);
  assert.equal(state(h),'Live');
  assert.equal(h.run('byId[4080].wait'),3, 'Prefer actual server rows to imported rows');
  assert.equal(h.run('latest.items.find(i=>i.id===4080).wait'),3);
  assert.equal(JSON.parse(h.cache.get('ff-report')).items.find(i=>i.id===4080).wait,3);
  assert.equal(h.run('observed.filter(row=>row.time===report.time).length'),1);
  assert.equal(h.run('observed.find(row=>row.time===report.time).times[4080]'),3,'History must use verified value too');
});

test('a valid closed nighttime feed is not an outage and still permits independent planning', async () => {
  const h = await start({now:snapshot.time+32*3600000});
  const closed = reportAt(h,{});
  for (const lift of closed.Lifts) Object.assign(lift, {Status:'Closed', WaitTimeInMinutes:null});
  for (const area of closed.GroomingAreas) for (const trail of area.Trails) trail.IsOpen=false;
  await finish(h,closed);
  assert.equal(state(h),'Live');
  assert.equal(h.run('report.items.filter(i=>i.open).length'),0);
  reportPlan(h, 'rendez');
  assert.deepEqual(routeInfo(h),[]);
  h.run("enterMode(true); changeTab('plan')");
  assert.deepEqual(routeInfo(h)[0],[16,5,0,[4080]]);
  assert.equal(h.run('report.items.filter(i=>i.open).length'),0);
});

test('malformed local storage cannot be presented as a live resort report', async () => {
  const h = await start({cache:new Map([['ff-report','{"time":']])});
  assert.deepEqual(h.expr('report'), snapshot);
  await finish(h);
  assert.equal(state(h),'Demo');
  await refresh(h, reportAt(h,{4080:{WaitTimeInMinutes:6}}));
  assert.equal(state(h),'Live');
  assert.equal(h.run('byId[4080].wait'),6);
});

test('hidden tabs pause polling and check once on return if due', async () => {
  const h = boot(app,{hidden:true});
  await h.advance(6*minute);
  assert.equal(h.requests.length,0,'No startup fetch in a hidden tab');
  h.visibility(false);
  assert.equal(h.requests.length,1);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:15}}));
  await h.advance(minute);
  h.visibility(true);
  await h.advance(minute);
  h.visibility(false);
  h.context.dispatchEvent({type:'pageshow'});
  assert.equal(h.requests.length,1,'Quick return preserves existing schedule');
  await h.advance(3*minute);
  assert.equal(h.requests.length,2);
  h.visibility(true);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:18}}));
  assert.equal(h.run('pendingPaint'),true,'Defer view updates in the background');
  await h.advance(16*minute);
  assert.equal(h.requests.length,2);
  assert.equal(state(h),'Stale');
  h.visibility(false);
  h.context.dispatchEvent({type:'pageshow'});
  assert.equal(h.requests.length,3,'Visibility and pageshow events coalesce');
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:7}}));
  assert.equal(state(h),'Live');
  assert.deepEqual(h.expr('[byId[4080].wait, pendingPaint]'),[7,false]);
});

test('manual requests during an automatic or manual update share exactly one fetch', async () => {
  const h = await start();
  assert(h.run('inFlight===refreshConditions(true)'));
  h.run("action('refresh');action('refresh')");
  assert.equal(h.requests.length,1);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:2}}));
  h.clock.now += minute;
  const first = h.run('refreshConditions(true)');
  const second = h.run('refreshConditions(true)');
  assert.equal(first,second);
  h.run("action('refresh');refreshConditions()");
  h.context.dispatchEvent({type:'online'});
  assert.equal(h.requests.length,2);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:9}}));
  assert.equal(h.run('byId[4080].wait'),9);
  assert.equal(h.run('inFlight'),null);
  await h.advance(5*minute);
  assert.equal(h.requests.length,3,'Only one timer after a burst of requests');
  await finish(h,reportAt(h,{}));
});

test('a hung request, network loss and reconnect do not lose history or leave checking stuck', async () => {
  const h = await start();
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:7}}));
  const prior = actual(h);
  h.run('refreshConditions(true)');
  const req = pending(h)[0];
  await h.advance(20000);
  assert(req.init.signal.aborted, 'Abort hung check');
  assert.equal(state(h),'Offline');
  assert.deepEqual(h.expr('[busy,!!inFlight]'),[false,false]);
  assert.deepEqual(actual(h),prior);
  h.connectivity(true);
  assert.equal(pending(h).length,1);
  h.connectivity(false);
  await h.settle();
  assert.equal(pending(h).length,0);
  assert.equal(state(h),'Offline');
  assert.deepEqual(actual(h),prior);
  h.connectivity(true);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:4}}));
  assert.equal(state(h),'Live');
  assert.equal(h.run('byId[4080].wait'),4);
});

test('explicit demo selection survives an automatic update while the actual report advances', async () => {
  const h = await start();
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:2}}));
  h.run("action('switchSource')");
  assert.equal(state(h),'Demo');
  await h.advance(5*minute);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:19}}));
  assert.deepEqual(h.expr('report'),snapshot);
  assert.equal(state(h),'Demo');
  h.run("action('switchSource')");
  assert.equal(state(h),'Live');
  assert.equal(h.run('byId[4080].wait'),19);
});

test('updates during a modal or slopes inspection are applied to the panel on return', async () => {
  const h = await start({hash:'#slopes'});
  assert.equal(h.run('slopes.active()'),true);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:9}}));
  assert.equal(h.run('slopes.active() && pendingPaint'),true);
  h.run("action('slopeBack')");
  await h.advance(0);
  assert.deepEqual(h.expr('[slopes.active(),pendingPaint,filtered.find(i=>i.id===4080).wait]'),[false,false,9]);
  reportPlan(h,'via-4080');
  h.run("action('source')");
  await h.advance(5*minute);
  await finish(h,reportAt(h,{4080:{Status:'Closed'}}));
  assert.equal(h.run("pendingPaint && $('modal').open"),true);
  h.run("action('close')");
  await h.advance(0);
  assert.deepEqual(routeInfo(h),[]);
  assert.equal(h.run('pendingPaint'),false);
});

test('direct all-open preview does not switch to report mode when the first response arrives', async () => {
  const h = await start({hash:'#plan'});
  assert.deepEqual(h.expr('[S.tab,S.allOpen]'),['plan',true]);
  reportPlan(h,'via-4080');
  const before = routeInfo(h);
  await finish(h,reportAt(h,{4080:{Status:'Closed'}}));
  assert.deepEqual(h.expr('[S.tab,S.allOpen,byId[4080].open]'),['plan',true,false]);
  assert.deepEqual(routeInfo(h),before);
});

test('manual refresh can leave Demo even during an automatic request', async () => {
  const h = await start();
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:4}}));
  h.run("action('switchSource')");
  assert.equal(state(h),'Demo');
  await h.advance(5*minute);
  h.run("action('refresh')");
  assert.equal(h.requests.length,2);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:12}}));
  assert.equal(state(h),'Live');
  assert.equal(h.run('byId[4080].wait'),12);
});

test('importing a valid or invalid file does not clear the outstanding server check', async () => {
  const h = await start();
  doImport(h,reportAt(h,{4080:{WaitTimeInMinutes:22}},minute));
  assert.equal(h.run('busy && !!inFlight'),true);
  assert.notEqual(state(h),'Live');
  doImport(h,{});
  assert.equal(h.run('busy && !!inFlight'),true);
  await finish(h,reportAt(h,{4080:{WaitTimeInMinutes:5}}));
  assert.equal(state(h),'Live');
  assert.equal(h.run('byId[4080].wait'),5);
});
