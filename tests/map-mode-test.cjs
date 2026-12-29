'use strict';
// node --test tests/map-mode-test.cjs, optionally with FALLLINE_HTML set to the iPhone HTML.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {boot,readApp}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const viewport=h=>h.expr('[view.x,view.y,view.z]');
const pinned=h=>h.expr('slopes.pinned()');
function check(h,layer){
  assert.equal(h.run('snowMap.currentLayer()'),layer);
  assert.equal(h.run('snowMap.active()'),['feel','weather','cameras'].includes(layer));
  assert.equal(h.run('slopes.active()'),layer==='slopes');
}
function switchTo(h,layer,expected){
  h.run(`action('mapMode','${layer}');draw()`);
  check(h,layer);
  if(expected)assert.deepEqual(viewport(h),expected,'Viewport changed switching to '+layer);
}

test('deep links choose the requested layer on first load',()=>{
  for(const [hash,layer] of Object.entries({'':'trails','#quality':'feel','#snow':'feel',
    '#weather':'weather','#cams':'cameras','#slopes':'slopes'}))check(boot(app,{hash}),layer);
});

test('Rendezvous survives a pan, tilted layer changes and a return through Trails',()=>{
  const h=boot(app);
  switchTo(h,'feel',viewport(h));
  h.run("action('wx','feel-rendez');zoom(1.3);view.x+=50;view.y-=70;draw()");
  const view=viewport(h);
  for(const layer of ['weather','cameras','trails','feel','feel'])switchTo(h,layer,view);
  switchTo(h,'slopes');
  assert.deepEqual(pinned(h),h.expr('ground.sample(-2447,-715)'));
  switchTo(h,'trails');
  h.run("action('dropPin')");
  switchTo(h,'weather');
  switchTo(h,'slopes');
  assert.equal(pinned(h),null,'The cleared pin reappeared');
});

test('entering Snow from an already selected trail keeps its current framing',()=>{
  const h=boot(app);
  h.run('openItem(4149)');
  switchTo(h,'feel',viewport(h));
});

test('Peak to Creek Lower retains the selected section instead of reverting to the midpoint',()=>{
  const h=boot(app);
  h.run('openItem(4149)');
  switchTo(h,'feel');
  const sections=[];
  for(const part of [0,2]){
    h.run(`action('wx','part-${part}')`);
    switchTo(h,'slopes');
    const point=pinned(h);
    assert.ok(point);
    sections.push(point);
    switchTo(h,'feel');
    const view=viewport(h);
    for(const layer of ['weather','trails','cameras','feel'])switchTo(h,layer,view);
    assert.equal(h.run('S.selected'),4149);
    switchTo(h,'slopes');
    assert.deepEqual(pinned(h),point);
    switchTo(h,'feel');
  }
  assert.ok(sections[0].height>sections[1].height);
});

test('a new Slopes pin supersedes the previous selection',()=>{
  const h=boot(app,{hash:'#quality'});
  h.run("action('wx','feel-rendez')");
  switchTo(h,'slopes');
  const original=pinned(h);
  h.get('sCanvas').onkeydown({key:'ArrowRight',shiftKey:true,preventDefault(){}});
  const moved=pinned(h);
  assert.notEqual(moved.x,original.x);
  for(const layer of ['weather','feel','cameras','trails','slopes'])switchTo(h,layer);
  assert.deepEqual(pinned(h),moved);
});

test('a point hidden behind another face on the tilted map returns to the same ground sample',()=>{
  const h=boot(app);
  h.run('slopes.open(ground.sample(-3750,-3700))');
  const original=pinned(h);
  for(const layer of ['feel','weather','cameras','slopes'])switchTo(h,layer);
  assert.deepEqual(pinned(h),original);
});
test('a nearby camera preview keeps the original trail pin, live report and hour separate',()=>{
  const h=boot(app);
  h.run("openItem(4149);action('mapMode','feel');action('wx','part-2')");
  const view=viewport(h);
  const html=()=>h.get('wxPanel').innerHTML;
  const cam=html().match(/data-v="(near-[a-z]+)"/)[1];
  h.run(`action('wx','${cam}')`);
  check(h,'cameras');
  assert.match(html(),/Back to pin/);
  switchTo(h,'weather',view);
  assert.match(html(),/Peak to Creek Lower/);
  assert.match(html(),/part-2" aria-pressed="true"/);
  assert.doesNotMatch(html(),/id="wxPhoto"/);
  switchTo(h,'slopes');
  h.run("action('slopeBack')");
  check(h,'weather');
  assert.match(html(),/part-2" aria-pressed="true"/);
});
test('opening conditions from an all-open route retains the route and keeps the preview warning visible',()=>{
  const h=boot(app,{hash:'#plan'});
  h.run("S.allOpen=true;changeTab('plan')");
  const before=h.expr('activeRoute?.geo');
  assert.ok(before?.length);
  const view=viewport(h);
  for(const layer of ['weather','feel','cameras']){
    switchTo(h,layer,view);
    assert.match(h.get('wxPanel').innerHTML,/All-open preview/);
    assert.deepEqual(h.expr('activeRoute?.geo'),before);
  }
  h.run("action('tab','plan')");
  check(h,'plan');
  assert.deepEqual(h.expr('activeRoute?.geo'),before);
  assert.deepEqual(viewport(h),view);
});
