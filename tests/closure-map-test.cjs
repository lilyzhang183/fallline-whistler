'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {readApp,boot}=require('./browser.cjs');
const {feed}=require('./fixtures.cjs');
const app=readApp(process.env.FALLLINE_HTML||path.join(__dirname,'../index.html'));

function phone(b,w=390,h=320){
  b.run('innerWidth='+w+';Object.assign(view,{w:'+w+',h:'+h+'});refit();draw()');
}
function toggle(b,layer,checked){
  b.document.dispatchEvent({type:'change',target:{dataset:{layer},checked}});
  b.run('draw()');
}
const legend=b=>b.get('legend').innerHTML;
const liftCount=b=>b.run('segments.filter(s=>closedLift(s.i)).length');
const terrainCount=b=>b.run('segments.filter(s=>!s.i.lift&&!s.i.open).length');
const discs=b=>b.expr('pins.filter(p=>p.w===18&&p.h===18).map(p=>p.id)');

test('closed lifts have tappable crosses at phone overview with or without wait labels',()=>{
  const b=boot(app);
  for(const [w,h] of [[320,217],[375,282],[390,320],[393,325],[430,340]]){
    phone(b,w,h);
    for(const labels of [true,false]){
      toggle(b,'waits',labels);
      for(const id of [4064,4065,4081])assert(discs(b).includes(id),w+'px lift '+id);
      assert(b.run('pins.filter(p=>p.w===18).every(p=>hit(p.x,p.y)===p.id&&closedLift(byId[p.id]))'));
    }
  }
});

test('solid lift closure cables and dashed closed terrain have distinct keys, colors and stroke patterns',()=>{
  const b=boot(app);
  b.run(`globalThis.traces=[]; ctx.setLineDash=d=>{globalThis.pattern=[...d]};
    ctx.stroke=()=>traces.push([ctx.strokeStyle,pattern]);draw()`);
  assert.match(legend(b),/Open.+Groomed.+Closed terrain.+Closed lift/);
  assert.match(b.get('layerbox').innerHTML,/Closed lifts.+data-layer="closedLifts".+Closed terrain.+data-layer="closed"/);
  assert(b.run('closedLiftInk!==ink.closed'));
  assert(b.run('traces.some(([c,d])=>c===closedLiftInk&&!d.length)'));
  assert(b.run("traces.some(([c,d])=>c===ink.closed&&d.join()==='4,4')"));
  assert(b.run("traces.some(([c,d])=>c===tint.groom&&d.join()==='4,3')"));
  toggle(b,'difficulty',true);
  assert.match(legend(b),/Blue.+Closed terrain.+Closed lift/);
  assert(b.run('segments.filter(r=>closedLift(r.i)).every(r=>r.color===closedLiftInk)'));
});

test('terrain and lift visibility are independent, including with base layers or wait labels hidden',()=>{
  const b=boot(app);
  b.run('draw()');
  assert(terrainCount(b)>0&&liftCount(b)>0);
  toggle(b,'closed',false);
  assert.equal(terrainCount(b),0);
  assert(liftCount(b)>0);
  assert.match(legend(b),/Closed lift/);
  assert.doesNotMatch(legend(b),/Closed terrain/);
  toggle(b,'closed',true);
  toggle(b,'closedLifts',false);
  assert.equal(liftCount(b),0);
  assert(terrainCount(b)>0);
  assert.deepEqual(discs(b),[]);
  assert.match(legend(b),/Closed terrain/);
  assert.doesNotMatch(legend(b),/Closed lift/);
  assert(b.run('segments.some(r=>r.i.lift&&r.i.open)'));
  toggle(b,'closedLifts',true);
  toggle(b,'trails',false);
  toggle(b,'bowls',false);
  assert.match(legend(b),/Closed lift/);
  assert.doesNotMatch(legend(b),/Closed terrain/);
  toggle(b,'lifts',false);
  assert(b.get('legend').hidden);
  assert.equal(liftCount(b),0);
});

test('fresh closures update symbols while non-closed lifts and all-open previews stay distinct',async()=>{
  const b=boot(app);
  const data=feed(app.snapshot,b.clock.now,{4064:{Status:'Open'},4065:{Status:'OnHold'},
    4081:{Status:'Scheduled'},4080:{Status:'Closed'},4076:{Status:'Delayed'}});
  // The embedded map receives a report from the native bridge instead of fetch.
  if(b.run('typeof resortReport==="function"'))b.context.window.falllineNative('resort',JSON.stringify(data));
  else b.requests[0].reply(data);
  await b.settle();
  b.run('draw()');
  assert(discs(b).includes(4080));
  assert(b.run('[4064,4065,4081,4076].every(id=>!closedLift(byId[id]))'));
  assert(b.run('segments.filter(r=>r.i.id===4080).every(r=>r.color===closedLiftInk)'));
  b.run("enterMode(true);changeTab('plan');draw()");
  assert.match(legend(b),/All-open preview/);
  assert.doesNotMatch(legend(b),/Closed lift|Closed terrain/);
  assert.doesNotMatch(b.get('layerbox').innerHTML,/Closed lift|Closed terrain/);
  assert.equal(liftCount(b),0);
  assert.deepEqual(discs(b),[]);
  assert(b.run('segments.every(r=>r.i.open)'));
});
