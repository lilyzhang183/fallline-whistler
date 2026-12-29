'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {readApp,boot} = require('./browser.cjs');
const {feed} = require('./fixtures.cjs');
const app = readApp(path.join(__dirname,'../index.html'));

test('map status uses separate stroke patterns and never marks a closure as groomed', () => {
  const b = boot(app);
  b.run(`globalThis.strokes=[];ctx.setLineDash=p=>{if(p.length)strokes.push([...p])};
    globalThis.paint=(open,groom,status=open?'Open':'Closed')=>{
      strokes.length=0;
      const i={open,groom,status};
      trailStroke({p:[[0,0],[10,10]],width:4,i,color:ink[runStyle(i)]});
      return [runStyle(i),...strokes];
    }`);
  assert.deepEqual(b.expr('paint(true,false)'),['open']);
  assert.deepEqual(b.expr('paint(true,true)'),['groom',[4,3]]);
  assert.deepEqual(b.expr('paint(false,true)'),['closed',[4,4]]);
  assert.deepEqual(b.expr("paint(false,true,'Unknown')"),['unknown',[1,4]]);
  assert.match(b.get('legend').innerHTML,/Open.+Groomed.+Closed/);
  b.run('flags.difficulty=true;refreshHeader();draw()');
  assert.match(b.get('legend').innerHTML,/Blue/);
  assert.match(b.get('layerbox').innerHTML,/Difficulty colors/);
});
test('all reported bowls remain searchable, duplicate reports share a single area', () => {
  const b = boot(app);
  b.run("action('kind','bowl');draw()");
  assert.equal(b.run('report.items.filter(isBowl).length'),22);
  assert.equal(b.run('filtered.length'),21);
  assert.equal(b.run('filtered.every(isBowl)'),true);
  assert.equal(b.run('areaHits.filter(a=>a.area.ring&&a.id>0).length'),16);
  assert.equal(b.run('segments.length'),0);
  assert.deepEqual(b.expr('areaHits.filter(a=>hit(...a.center)!==a.id).map(a=>a.id)'),[]);
  b.run("S.q='North Flute';filteredList();draw()");
  assert.equal(b.run('filtered.length'),1);
  assert.deepEqual(b.expr('areaHits.map(a=>a.area.ids)'),[[5705,12143]]);
  b.run("action('kind','trail');S.q='North Flute';filteredList()");
  assert.equal(b.run('filtered.length'),2);
});
test('every reported polygon has usable slope samples, selectable interior and no trail profile', () => {
  const b = boot(app);
  const areas=b.expr('terrainAreas.filter(a=>a.ring&&a.ids.length)');
  assert.equal(areas.length,27);
  for(const a of areas){
    assert.deepEqual(a.ring.at(-1),a.ring[0],a.name);
    assert.ok(a.stats.samples>=16 && a.stats.low<=a.stats.high);
    assert.ok(a.stats.median>=0 && a.stats.median<=a.stats.p90 && a.stats.p90<=90);
    assert.ok(b.run('insideArea(areaById['+a.ids[0]+'].point,areaById['+a.ids[0]+'].ring)'),a.name);
    for(const id of a.ids){
      b.run('openItem('+id+');draw()');
      assert.equal(b.run('hit(...areaHits[0].center)'),id,a.name);
      assert.equal(b.run('segments.length'),0,a.name);
      const panel=b.get('panel').innerHTML;
      assert.match(panel,/Median slope/);
      assert.doesNotMatch(panel,/Mapped length|Avg. pitch|Elevation profile/);
    }
  }
});
test('selecting a second point inside a bowl inspects the local slope within the same outline', () => {
  const b=boot(app);
  b.run(`openItem(12130);draw();
    const [x,y]=areaHits[0].center;
    const e={pointerId:4,pointerType:'mouse',offsetX:x+3,offsetY:y,button:0,clientX:x+3,clientY:y};
    canvas.setPointerCapture=()=>{};
    canvas.onpointerdown(e);canvas.onpointerup(e);`);
  assert.equal(b.run('slopes.active()'),true);
  assert.match(b.get('sContext').textContent,/Glacier Bowl · approximate boundary/);
});
test('point and unmapped entries never acquire invented areas or pitch estimates', () => {
  const b=boot(app);
  for(const id of [4088,4175,12092]){
    b.run('openItem('+id+');draw()');
    assert.match(b.get('panel').innerHTML,/Approximate location/);
    assert.doesNotMatch(b.get('panel').innerHTML,/Median slope|Mapped length/);
  }
  for(const id of [12133,12148]){
    b.run('openItem('+id+');draw()');
    assert.match(b.get('panel').innerHTML,/No reliable map location/);
    assert.doesNotMatch(b.get('panel').innerHTML,/slopeLink|Median slope|Mapped length/);
  }
});
test('a new closure affects shared areas, filters and visible layers without reloading',async()=>{
  const b=boot(app);
  b.run("action('kind','bowl');draw()");
  b.requests[0].reply(feed(app.snapshot,b.clock.now,{12143:{IsOpen:false,IsGroomed:true}}));
  await b.settle();
  b.run("S.q='North Flute';filteredList();draw()");
  assert.deepEqual(b.expr('filtered.map(i=>[i.id,i.open])'),[[12143,false]]);
  assert.deepEqual(b.expr('areaHits.map(a=>a.color)'),['#a6264b']);
  b.run('flags.closed=false;draw()');
  assert.equal(b.run('areaHits.length'),0);
  b.run('openItem(5705);draw()');
  assert.equal(b.run('areaHits[0].color'),'#a6264b');
  assert.match(b.get('panel').innerHTML,/Reports differ/);
  b.run("changeTab('map');flags.closed=true;flags.bowls=false;draw()");
  assert.equal(b.run('areaHits.length'),0);
});
test('all-open routing keeps the trip overlay and a distinct preview key', () => {
  const b=boot(app);
  b.run("enterMode(true);changeTab('plan');draw()");
  assert.match(b.get('legend').innerHTML,/All-open preview/);
  assert.ok(b.run('activeRoute&&segments.some(r=>r.bright&&!r.i.lift)'));
  assert.ok(b.run('segments.every(r=>r.i.open)'));
});
test('unreported bowls have a geographic outline and no invented status or routing entry',()=>{
  const b=boot(app);
  b.run("action('kind','bowl');S.status='unreported';filteredList();draw()");
  assert.equal(b.run('areaHits.length'),6);
  assert.equal(b.run('areaHits.every(a=>a.area.ring&&a.color===ink.unknown&&!byId[a.id]&&!routeTargets.has(a.id))'),true);
  assert.match(b.get('list').innerHTML,/Harmony Bowl/);
  assert.match(b.get('list').innerHTML,/Symphony Bowl/);
  assert.equal(b.run("groupItems('bowl').length"),21);
  b.run("openItem(areaHits[0].id);draw();refreshCurrentView()");
  assert.match(b.get('panel').innerHTML,/Access and grooming are unknown/);
  assert.doesNotMatch(b.get('panel').innerHTML,/planFrom/);
  b.run("slopes.open()");
  assert.match(b.get('sContext').textContent,/approximate boundary/);
  b.run("changeTab('map');S.status='open';filteredList();draw()");
  assert.equal(b.run('areaHits.some(a=>a.id<0)'),false);
  assert.doesNotMatch(b.get('list').innerHTML,/No report/);
});
