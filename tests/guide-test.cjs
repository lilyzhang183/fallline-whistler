'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readApp,boot}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const snow=h=>h.requests.filter(r=>new URL(r.url).pathname==='/api/snow');
const minute=60000;
function weather(h,age=minute){
  const updatedAt=h.clock.now-age;
  return {resortId:19,fetchedAt:h.clock.now,
    snow:{h24:0,base:153,updatedAt},forecast:{freezing:1450,summary:'Mixed clouds',updatedAt},
    stations:[{name:'Whistler Peak',temp:0,elevation:2180,updatedAt}]};
}
test('Guide shows the resort report even from an all-open plan, with no GPS or camera requests',async()=>{
  const h=boot(app,{hash:'#plan'});
  const count=h.requests.length;
  h.run("action('guide')");
  assert.equal(h.get('guide').hidden,false);
  assert.match(h.get('guideReport').textContent,/Demo/);
  assert.equal(h.get('guideLifts').textContent,h.run("report.items.filter(i=>i.lift&&i.open).length+' / '+report.items.filter(i=>i.lift).length"));
  assert.equal(h.requests.length,count+1);
  assert.equal(h.run('selfGPS.on'),false);
  assert.equal(snow(h).length,1);
  snow(h)[0].reply(weather(h));await h.settle();
  assert.equal(h.get('guideNewSnow').textContent,'0 cm');
  assert.equal(h.get('guideAir').textContent,'Peak 0°C');
  assert.equal(h.get('guideLevel').textContent,'1,450 m');
  assert.match(h.get('guideConditions').innerHTML,/Whistler Peak/);
  h.run("action('guide')");
  assert.equal(h.run('snowMap.currentLayer()'),'plan');
  assert.equal(h.get('guide').hidden,true);
});
test('switching from Guide preserves the pinned run section and the shared weather request',()=>{
  const h=boot(app);
  h.run("openItem(4149);action('mapMode','feel');action('wx','part-2')");
  const frame=h.expr('[view.x,view.y,view.z,S.selected]');
  h.run("action('guide');action('mapHome')");
  assert.equal(h.run('snowMap.currentLayer()'),'feel');
  assert.deepEqual(h.expr('[view.x,view.y,view.z,S.selected]'),frame);
  h.run("action('guide');action('guideLayer','weather')");
  assert.match(h.get('wxPanel').innerHTML,/Peak to Creek Lower/);
  assert.equal(snow(h).length,1);
  h.run("action('guide');action('guideLayer','slopes')");
  const sample=h.expr('slopes.pinned()');
  assert.ok(sample);
  h.run("action('guide')");
  h.document.dispatchEvent({type:'keydown',key:'Escape',target:h.get('guideTitle')});
  assert.equal(h.get('guide').hidden,true);
  assert.deepEqual(h.expr('slopes.pinned()'),sample);
});
test('Guide only refreshes while visible and never presents expired observations as new',async()=>{
  const h=boot(app,{hash:'#guide'});
  snow(h)[0].reply(weather(h,25*60*minute));await h.settle();
  assert.equal(h.get('guideAir').textContent,'By elevation');
  assert.equal(h.get('guideNewSnow').textContent,'—');
  assert.equal(h.get('guideLevel').textContent,'—');
  await h.advance(5*minute+50);
  assert.equal(snow(h).length,2);
  snow(h)[1].reply(weather(h));await h.settle();
  assert.equal(h.get('guideBase').textContent,'153 cm');
  h.visibility(true);await h.advance(11*minute);
  assert.equal(snow(h).length,2);
  h.visibility(false);
  assert.equal(snow(h).length,3);
  assert.equal(h.get('guideBase').textContent,'—');
  snow(h)[2].fail();await h.settle();
  assert.match(h.get('guideAge').textContent,/unavailable/);
  h.run("action('mapHome')");
  await h.advance(6*minute);
  assert.equal(snow(h).length,3);
});
test('Guide list links show both mountains without stale search filters',()=>{
  const h=boot(app);
  for(const kind of ['bowl','lift','trail']){
    h.run(`S.mountain='Whistler';S.q='chair';S.onlySaved=true;action('guide');action('guideList','${kind}')`);
    assert.deepEqual(h.expr('[snowMap.guideOpen(),S.tab,S.kind,S.mountain,S.q,S.onlySaved]'),[false,'map',kind,'Both','',false]);
    assert.ok(h.run('filtered.length')>0);
  }
});
