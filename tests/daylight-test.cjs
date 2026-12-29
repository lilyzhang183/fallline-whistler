'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {boot,readApp}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const june=Date.parse('2026-06-21T20:13:00Z');
const clock=(h,id)=>h.get(id).textContent.replace(/\s+/g,' ').trim();

test('the mountain sky follows the sun through both twilight windows',()=>{
  const h=boot(app,{now:june});
  const {dawn,sunrise,midday,sunset,dusk}=h.run('mountainSun(Date.now())');
  for(const [now,expected] of [[dawn-600000,'night'],[sunrise,'sunrise'],
    [midday,'day'],[sunset,'sunset'],[dusk+600000,'night']]){
    h.run('updateDaylight('+now+')');
    assert.equal(h.document.body.dataset.sky,expected);
  }
});

test('the Guide rounds solar events to the nearest Vancouver minute, even after UTC midnight',()=>{
  const h=boot(app,{now:Date.parse('2026-06-22T04:15:00Z')});
  h.run('updateDaylight()');
  assert.match(clock(h,'resortTime'),/\b0?9:15\s*pm/i);
  // On this date sunrise is around 05:01:58 local. Display 05:02.
  assert.match(clock(h,'guideRise'),/\b0?5:02\s*am/i);
  assert.match(clock(h,'guideSet'),/\b0?9:25\s*pm/i);
  assert.match(clock(h,'guideLength'),/16h\s*23m/i);
});

test('planning a morning lap leaves the actual evening sky and resort clock intact',()=>{
  const h=boot(app,{now:Date.parse('2026-06-22T04:25:00Z')});
  h.run("enterMode(true);S.planStart=555;changeTab('plan');updateDaylight()");
  assert.equal(h.document.body.dataset.sky,'sunset');
  assert.match(clock(h,'resortTime'),/\b0?9:25\s*pm/i);
  h.run("action('daylight')");
  const dialog=h.get('modal');
  assert.ok(dialog.open);
  assert.match(dialog.innerHTML,/Whistler/i);
  assert.match(dialog.innerHTML,/Civil dawn/i);
});

test('returning from the background refreshes the sky, clock and daylight for the new day',()=>{
  const h=boot(app,{now:Date.parse('2026-03-21T04:15:00Z')});
  h.run('updateDaylight()');
  assert.equal(h.document.body.dataset.sky,'night');
  const yesterday=clock(h,'guideLength');
  h.visibility(true);
  h.clock.now=Date.parse('2026-03-21T20:13:00Z');
  h.visibility(false);
  assert.equal(h.document.body.dataset.sky,'day');
  assert.match(clock(h,'resortTime'),/\b0?1:13\s*pm/i);
  assert.match(clock(h,'guideLength'),/12h\s*\d+m/i);
  assert.notEqual(clock(h,'guideLength'),yesterday);
});
