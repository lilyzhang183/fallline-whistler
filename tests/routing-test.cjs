'use strict';
// Run with node --test tests/routing-test.cjs. The actual HTML runs offline
// with a fixed Pacific clock and synthetic resort responses.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const suite = process.env.FALLLINE_TEST_DIR || __dirname;
const {readApp,boot} = require(path.resolve(suite,'browser.cjs'));
const {feed} = require(path.resolve(suite,'fixtures.cjs'));
const app = readApp(process.env.FALLLINE_HTML || path.join(__dirname,'../index.html'));
const minute = 60000;
// Convert a daytime Vancouver wall clock without hardcoding a UTC offset.
const anchor=Date.parse('2026-12-28T18:00:00Z');
const localHour=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Vancouver',hour:'2-digit',hourCycle:'h23'}).format(anchor));
const pt=time=>Date.parse('2026-12-28T'+time+'Z')+(18-localHour)*60*minute;
const panel = h => h.get('panel').innerHTML;
const count = h => h.run('plans.length');
const plan = (h,settings) => h.run('Object.assign(S,'+JSON.stringify(settings)+');changeTab("plan")');
const gondola = {from:'round',to:'via-4080',maxGrade:1};
const skiDown = {from:'round',to:'village',maxGrade:1};
const chair = {from:'cream',to:'glacier',maxGrade:1};
const crystal = {from:'cbase',to:'lap',maxGrade:1};
const line = wait => ({4072:{wait}});
const peak = {4080:{Status:'Open',WaitTimeInMinutes:1,CloseTime:'15:30'}};
async function open(time,edits={},stamp=time,modify=()=>{}){
  const h=boot(app,{now:pt(time)});
  await h.settle();
  const data=feed(app.snapshot,pt(stamp),edits);
  modify(data);
  h.requests[0].reply(data);
  await h.settle();
  assert.equal(h.run('demoMode'),false);
  return h;
}
const noLifts = data => {
  for(const lift of data.Lifts)Object.assign(lift,{Status:'Closed',WaitTimeInMinutes:null});
};

test('fresh evening report with open trails prevents a current downhill route, not explicit previews', async()=>{
  const h=await open('18:25',{},'18:25',noLifts);
  assert.equal(h.run('conditionState()'),'Live');
  assert(h.run('report.items.some(i=>!i.lift&&i.open)'));
  plan(h,skiDown);
  assert.equal(count(h),0);
  assert.match(panel(h),/After hours/);
  assert.match(panel(h),/open trails outside ski hours/);
  assert.equal(h.run('!!plans[S.routeIndex]'),false);
  plan(h,{departure:630});
  assert(count(h)>0);
  assert.match(panel(h),/Time preview/);
  h.run("action('reportTime')");
  assert.equal(count(h),0);
  h.run("action('openPreview')");
  assert(count(h)>0);
  assert.match(panel(h),/All-open preview/);
  h.run("action('checkPlan')");
  assert.equal(count(h),0);
  h.run("action('switchSource')");
  assert.equal(h.run('demoMode'),true);
  assert.equal(h.run('absoluteClock(S,report.time)'),h.run('reportMinute(SNAPSHOT.time)'));
  assert(count(h)>0);
});

test('temporary closures alone do not prove the resort is outside lift hours',async()=>{
  const h=await open('12:15',{},'12:15',noLifts);
  plan(h,skiDown);
  assert(count(h)>0);
  assert.match(panel(h),/No mapped lift is reported open/);
  assert.doesNotMatch(panel(h),/After hours/);
});

test('opening boundary, closing boundary, missing hours and previous-day data use the reported window',async()=>{
  const h=await open('08:59');
  plan(h,skiDown);
  assert.equal(count(h),0);
  assert.match(panel(h),/Before lift hours/);
  await h.advance(minute);
  assert(count(h)>0);
  h.clock.now=pt('17:29');
  h.run('recheckTripClock()');
  assert(count(h)>0);
  h.clock.now=pt('17:30');
  h.run('recheckTripClock()');
  assert.equal(count(h),0);
  assert.match(panel(h),/After hours/);
  h.clock.now=pt('11:00')+24*60*minute;
  h.run('recheckTripClock()');
  assert.equal(count(h),0);
  assert.match(panel(h),/different day/);
  const missing=await open('11:00',{},'11:00',data=>{
    for(const lift of data.Lifts)lift.CloseTime='';
  });
  plan(missing,skiDown);
  assert.equal(count(missing),0);
  assert.match(panel(missing),/Lift hours unavailable/);
});

test('a still-Live 3:19 report cannot justify boarding at 3:31, and preview remains deliberate',async()=>{
  const h=await open('15:31',peak,'15:19');
  plan(h,gondola);
  assert.equal(h.run('conditionState()'),'Live');
  assert.equal(h.run('absoluteClock(S,report.time)'),931);
  assert.equal(count(h),0);
  assert.match(panel(h),/Now · 3:31/);
  assert.match(panel(h),/Lift hours limit this trip/);
  plan(h,{departure:870});
  assert.equal(h.run('plans[0].path[0].at'),870);
  await h.advance(minute);
  assert.equal(h.run('plans[0].path[0].at'),870);
  h.run("action('reportTime')");
  assert.equal(count(h),0);
});

test('minute boundary removes a missed chair without a network response, including after hiding',async()=>{
  for(const hidden of [false,true]){
    const h=await open('15:26:59.500',peak,'15:19');
    plan(h,gondola);
    assert.equal(h.run('plans[0].path[0].at'),926);
    if(hidden)h.visibility(true);
    await h.advance(499);
    assert.equal(count(h),1);
    await h.advance(1);
    if(hidden)h.visibility(false);
    assert.equal(count(h),0);
    assert.equal(h.requests.length,1);
    assert.equal(h.run('report.time'),pt('15:19'));
    assert.equal(h.run('conditionState()'),'Live');
  }
});

test('deadline during an open modal waits for the existing deferred paint and removes the route on return',async()=>{
  const h=await open('15:26',peak,'15:19');
  plan(h,gondola);
  h.run("action('source')");
  await h.advance(minute);
  assert(h.run("pendingPaint && $('modal').open"));
  h.run("action('close')");
  await h.advance(0);
  assert.equal(count(h),0);
  assert.equal(h.run('pendingPaint'),false);
});

test('a Crystal lap checks the next lift including transfer, repeated queue and boarding margin',async()=>{
  const h=await open('14:40');
  plan(h,{...crystal,scenario:line(40)});
  assert.equal(count(h),0);
  assert.match(panel(h),/Exit lift · Crystal Ridge Express closes/);
  plan(h,{scenario:line(15)});
  assert(count(h)>0);
  assert.deepEqual(h.expr('plans[0].exitCheck'),{id:4072,at:911,wait:15,walk:1,closing:930});
  assert.match(panel(h),/Only mapped exit/);
  plan(h,{scenario:line(16)});
  assert.equal(count(h),0,'15:12 at line plus 16 min queue plus 2 min margin reaches 15:30');
  plan(h,{from:'crystal',to:'cbase',scenario:{4072:{skip:true}}});
  assert.equal(count(h),0);
});

test('all-open preview compares the required exit to real lift hours, including a custom exit queue',async()=>{
  const h=await open('14:40');
  h.run('enterMode(true)');
  plan(h,{from:'crystal',to:'cbase',maxGrade:1,planStart:930,planWait:5});
  assert.equal(h.run('plans[0].time'),9);
  assert.equal(h.run('plans[0].exitCheck.at'),940);
  assert.match(h.run('compareNote(plans[0])'),/class="aheadCheck" open/);
  assert.match(panel(h),/Exit lift · Crystal Ridge Express · closes 3:30 pm/);
  plan(h,{planStart:900});
  assert.equal(h.run('compareNote(plans[0])'),'');
  plan(h,{scenario:line(18)});
  assert.match(h.run('compareNote(plans[0])'),/Exit lift · Crystal Ridge Express/);
  plan(h,{...crystal,planStart:885,scenario:line(40)});
  assert(count(h)>0);
  assert.match(h.run('compareNote(plans[0])'),/Exit lift · Crystal Ridge Express/);
  plan(h,{...gondola,planStart:930,scenario:{}});
  assert.doesNotMatch(h.run('compareNote(plans[0])'),/Exit lift/);
});

test('both station and lift targets warn before offering an incompatible summit, with an ordinary blue control',async()=>{
  const h=await open('14:40');
  for(const to of ['glacier','via-4076']){
    plan(h,{...chair,to,maxGrade:0});
    assert(h.run('plans.length && plans.every(r=>r.noReturn)'));
    const markup=panel(h);
    assert(markup.includes('No mapped way back'));
    assert(markup.indexOf('No mapped way back')<markup.indexOf('data-action="viewRoute"'));
    assert.doesNotMatch(markup,/Fastest estimate/);
    plan(h,{maxGrade:1});
    assert.equal(h.run('plans[0].noReturn'),false);
    assert.doesNotMatch(panel(h),/No mapped way back/);
  }
  plan(h,{...chair,scenario:{4215:{skip:true},12116:{skip:true}}});
  assert.equal(h.run('plans[0].noReturn'),true);
});

test('closed exits trigger the warning, while all-open ignores closures and respects the grade cap',async()=>{
  const h=await open('14:40',{4215:{IsOpen:false},12116:{IsOpen:false}});
  plan(h,chair);
  assert.equal(h.run('plans[0].noReturn'),true);
  h.run("action('openPreview')");
  assert.equal(h.run('plans[0].noReturn'),false);
  plan(h,{maxGrade:0});
  assert.equal(h.run('plans[0].noReturn'),true);
  plan(h,{...skiDown});
  assert.equal(h.run('plans[0].noReturn'),false);
});
