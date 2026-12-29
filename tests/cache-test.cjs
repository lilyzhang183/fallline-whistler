'use strict';
// node --test tests/cache-test.cjs, or set FALLLINE_HTML to an assembled page.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {readApp,boot}=require('./browser.cjs');
const {feed}=require('./fixtures.cjs');
const app=readApp(process.env.FALLLINE_HTML||path.join(__dirname,'../index.html'));
const minute=60000, now=app.snapshot.time+24*60*minute;
const answer=async (h,when=now,status='Open')=>{
  h.requests.at(-1).reply(feed(app.snapshot,when,{4080:{Status:status,WaitTimeInMinutes:4}}));
  await h.settle();
};
const stored=cache=>JSON.parse(cache.get('ff-report'));
const read=h=>h.expr('[report.time,byId[4080].status,conditionState()]');
const cacheEvent=h=>h.context.dispatchEvent({type:'storage',key:'ff-report'});

test('slower tab cannot overwrite a newer closure even before storage notification',async()=>{
  const cache=new Map(), a=boot(app,{cache,now}), b=boot(app,{cache,now});
  await answer(a,now,'Closed');
  const saved=cache.get('ff-report');
  await answer(b,now-minute);
  assert.equal(cache.get('ff-report'),saved);
  assert.deepEqual(read(b),[now,'Closed','Saved']);
  const c=boot(app,{cache,now:now+minute});
  c.requests[0].fail();await c.settle();
  assert.deepEqual(read(c),[now,'Closed','Offline']);
  b.clock.now+=minute;
  b.run('refreshConditions()');
  await answer(b,now+minute);
  assert.deepEqual(read(b),[now+minute,'Open','Live']);
  assert.equal(stored(cache).time,now+minute);
});

test('shared updates are saved copies until verified by this tab',async()=>{
  const cache=new Map(), a=boot(app,{cache,now}), b=boot(app,{cache,now});
  await answer(b,now-minute);
  assert.equal(read(b)[2],'Live');
  await answer(a,now,'Closed');
  cacheEvent(b);
  assert.deepEqual(read(b),[now,'Closed','Saved']);
  assert.equal(b.requests.length,1);
  b.run('refreshConditions()');
  await answer(b,now,'Closed');
  assert.deepEqual(read(b),[now,'Closed','Live']);
  assert.deepEqual(b.expr('observed.slice(-2).map(q=>q.time)'),[now-minute,now]);
});

test('storage event repairs a racing older write without restoring a cleared cache',async()=>{
  const h=boot(app,{now});
  await answer(h,now-minute);
  const older=h.cache.get('ff-report');
  h.run('refreshConditions()');
  await answer(h,now,'Closed');
  const newer=h.cache.get('ff-report');
  // Simulate another tab writing its already checked response between
  // this tab's storage read and delivery of the storage event.
  h.cache.set('ff-report',older);
  cacheEvent(h);
  assert.equal(h.cache.get('ff-report'),newer);
  assert.deepEqual(read(h),[now,'Closed','Live']);
  h.cache.delete('ff-report');
  cacheEvent(h);
  assert.equal(h.cache.has('ff-report'),false);
});

test('manual file imports and failed checks also notice more recent sibling data',async()=>{
  const cache=new Map(),a=boot(app,{cache,now}),b=boot(app,{cache,now}),c=boot(app,{cache,now});
  await answer(a,now,'Closed');
  b.context.savedFile=JSON.stringify(feed(app.snapshot,now-minute,{4080:{Status:'Open'}}));
  b.run('applyReport(savedFile)');
  assert.equal(stored(cache).time,now);
  assert.equal(read(b)[1],'Closed');
  c.requests[0].fail();await c.settle();
  assert.deepEqual(read(c),[now,'Closed','Offline']);
});

test('foregrounding checks the shared copy while preserving an explicit demo',async()=>{
  const cache=new Map(),a=boot(app,{cache,now}),b=boot(app,{cache,now});
  await answer(b,now-minute);
  b.run("action('switchSource')");
  b.visibility(true);
  await answer(a,now,'Closed');
  b.visibility(false);
  assert.equal(b.run('latest.time'),now);
  assert.equal(read(b)[2],'Demo');
  b.run("action('switchSource')");
  assert.deepEqual(read(b),[now,'Closed','Saved']);
});

test('bad cache shapes do not prevent startup, lift detail or My day',async()=>{
  for(const [key,bad] of [['observations',{}],['observations',[null]],['saved',{}],['waits',{4080:{}}],['timing',{id:4080,t:{}}]]){
    const cache=new Map([['ff-'+key,JSON.stringify(bad)]]);
    const h=boot(app,{now,cache});
    assert.equal(h.requests.length,1,key);
    await answer(h);
    h.run("openItem(4080); changeTab('day')");
    assert.deepEqual(read(h),[now,'Open','Live']);
    assert.equal(h.run('timing'),null);
  }
});

test('mixed cache keeps valid favorites, observations, line times and active timer',async()=>{
  const data={
    observations:[null,{time:now-3*minute,times:{4080:'bad'}},{time:now-2*minute,times:{4080:8}}],
    saved:[null,4080,'abc',{}],
    waits:{4080:[null,{t:now-minute,s:100},{t:'bad',s:2},{t:now,s:8000}],4078:42},
    timing:{id:4080,t:now-minute},
  };
  const cache=new Map(Object.entries(data).map(([k,v])=>['ff-'+k,JSON.stringify(v)]));
  const h=boot(app,{cache,now});
  await answer(h);
  assert.deepEqual(h.expr('[...S.saved]'),[4080]);
  assert.deepEqual(h.expr('waits'),{4080:[{t:now-minute,s:100}]});
  assert.deepEqual(h.expr('timing'),data.timing);
  assert.deepEqual(h.expr('observed.slice(-2).map(q=>q.times[4080])'),[8,4]);
  h.run("openItem(4080); changeTab('day')");
});

test('structurally broken report rows cannot replace or block a good refresh',async()=>{
  for(const change of [i=>{i.status={}},i=>{i.open='yes'},i=>{i.wait=-1},i=>{i.m='Unexpected'}]){
    const bad=structuredClone(app.snapshot); bad.time=now;
    change(bad.items[0]);
    const cache=new Map([['ff-report',JSON.stringify(bad)]]);
    const h=boot(app,{cache,now});
    assert.equal(read(h)[2],'Demo');
    await answer(h,now-minute);
    assert.deepEqual(read(h),[now-minute,'Open','Live']);
  }
});

test('a rapid network bounce coalesces interrupted online events into one retry',async()=>{
  const h=boot(app,{now});
  await answer(h,now-minute);
  h.run('refreshConditions()');
  h.connectivity(false);
  h.connectivity(true);
  h.connectivity(true);
  await h.settle();
  assert.equal(h.requests.length,3);
  assert.equal(h.requests[1].init.signal.aborted,true);
  assert.equal(h.requests.filter(q=>!q.done).length,1);
  await answer(h,now,'Closed');
  assert.deepEqual(read(h),[now,'Closed','Live']);
  await h.advance(5*minute-1);
  assert.equal(h.requests.length,3);
  await h.advance(1);
  assert.equal(h.requests.length,4);
});

test('reconnect retries wait for the tab to become visible',async()=>{
  const h=boot(app,{now});
  h.connectivity(false);h.visibility(true);h.connectivity(true);
  await h.settle();
  assert.equal(h.requests.length,1);
  h.visibility(false);
  assert.equal(h.requests.length,2);
  await answer(h);
  assert.equal(read(h)[2],'Live');
});

test('out-of-order resort responses retain closures and show Saved or Stale, never a false outage',async()=>{
  const h=boot(app,{now});
  await answer(h,now,'Closed');
  const original=h.cache.get('ff-report');
  await h.advance(5*minute);
  await answer(h,now-minute,'Open');
  assert.deepEqual(read(h),[now,'Closed','Saved']);
  assert.equal(h.cache.get('ff-report'),original);
  assert.equal(h.run('lastChecked'),now);
  assert.equal(h.run('checkFailed'),false);
  h.document.querySelector=id=>id==='#reportDetails'?h.get('reportDetails'):null;
  h.run('paintReportInfo()');
  assert.match(h.get('reportDetails').innerHTML,/sent an older report/);
  h.clock.now+=11*minute;
  assert.deepEqual(read(h),[now,'Closed','Stale']);
  h.run('refreshConditions(true)');
  await answer(h,now-minute,'Open');
  assert.match(h.get('snack').textContent,/Older report received/);
  h.run('refreshConditions()');
  h.requests.at(-1).fail();await h.settle();
  assert.deepEqual(read(h),[now,'Closed','Offline']);
  await h.advance(5*minute);
  await answer(h,h.clock.now,'Open');
  assert.deepEqual(read(h),[h.clock.now,'Open','Live']);
  assert.equal(h.run('olderResponse'),false);
});
