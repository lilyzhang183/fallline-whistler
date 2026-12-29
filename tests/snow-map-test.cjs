'use strict';
// node --test tests/snow-map-test.cjs
// Runs the bundled app in the offline browser harness. No camera files, user
// coordinates, service credentials or real network requests are needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { boot, readApp } = require('./browser.cjs');
const app = readApp(process.env.FALLLINE_HTML || path.join(__dirname, '../index.html'));
const minute = 60000;
const weather = h => h.requests.filter(r => new URL(r.url).pathname === '/api/snow');
const images = h => h.requests.filter(r => /\.jpg$/i.test(new URL(r.url).pathname));
const panel = h => h.get('wxPanel').innerHTML;
const pins = h => h.get('wxPins').innerHTML;
const plain = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g,' ').trim();
const label = h => plain(panel(h));
function wx(h, value) {
  // Use the same delegated click handler as the actual map and panel buttons.
  const button = { dataset: { action:'wx', v:value } };
  h.document.dispatchEvent({type:'click',target:{closest:sel=>sel==='button[data-action]'?button:null}});
}
function clickPin(h,id) {
  h.run('draw()');
  const match = pins(h).match(new RegExp('<button[^>]*id="wxPin-'+id+'"[^>]*>'));
  assert(match, 'Missing map pin '+id);
  assert.equal(h.get('wxPin-'+id).hidden,false,id+' pin should be visible');
  assert.match(match[0],/data-action="wx"/);
  wx(h,match[0].match(/data-v="([^"]+)"/)[1]);
}
function report(h) {
  const age = h.clock.now - minute;
  return {
    resortId:19,fetchedAt:h.clock.now,
    snow:{updatedAt:age,h12:0,h24:0,h48:null,d7:33,base:187,season:400,surface:'Packed powder'},
    forecast:{updatedAt:age,summary:'Flurries',elevation:1850,day:0,night:7,freezing:1500},
    stations:[
      {name:'Roundhouse',elevation:1850,temp:0,wind:0,updatedAt:age},
      {name:'Whistler Peak',elevation:2180,temp:-9,wind:null,updatedAt:age},
      {name:'Pig Alley',elevation:1650,temp:null,wind:8,updatedAt:null},
      {name:'Whistler Village',elevation:675,temp:4,wind:6,updatedAt:age}
    ]
  };
}
async function send(h,body=report(h),status=200) {
  const pending = weather(h).filter(r=>!r.done);
  assert.equal(pending.length,1,'Expected one outstanding weather check');
  pending[0].reply(body,status);
  await h.settle();
}
function anonymous(request) {
  assert.equal(request.init.method || 'GET','GET');
  assert.equal(request.init.credentials,'omit');
  assert.equal(request.init.referrerPolicy,'no-referrer');
  assert.equal(request.init.cache,'no-store');
  assert.equal(request.init.redirect,'error');
  assert(request.init.body==null);
  assert(!request.init.headers);
}

test('weather and images are requested on demand and no location, route or account fields leave the device', async()=>{
  const h=boot(app);
  h.run("S.saved.add(4072); S.scenario={4072:{wait:29}}; S.q='private search'");
  assert.equal(weather(h).length,0);
  assert.equal(images(h).length,0);
  const count=h.requests.length;
  const cache=[...h.cache];
  wx(h,'open');wx(h,'refresh');wx(h,'refresh');
  assert.equal(h.requests.length,count+1);
  const [req]=weather(h);
  anonymous(req);
  assert.equal(new URL(req.url).protocol,'https:');
  assert.equal(new URL(req.url).search,'');
  await send(h);
  wx(h,'cameras');
  assert.equal(images(h).length,0);
  clickPin(h,'stake');
  const [img]=images(h);
  anonymous(img);
  assert.equal(img.init.mode,'cors');
  assert.match(img.url,/^https:\/\/[a-z0-9]+\.brownrice\.com\/cam-images\/whistlersnowstack\.jpg\?v=\d+$/);
  assert.equal(h.requests.length,count+2);
  assert.deepEqual([...h.cache],cache);
  assert.equal(h.run('selfGPS.on'),false);
  wx(h,'close');
  assert(img.init.signal.aborted);
});

test('zero snowfall, freezing temperatures and calm wind stay distinct from missing values',async()=>{
  const h=boot(app,{hash:'#snow'});
  await send(h);
  assert.match(label(h),/0 cm 24 hr — 48 hr 33 cm 7 days 187 cm Base/);
  assert.match(label(h),/0 cm in 12 hr/);
  assert.match(label(h),/0 cm day · 7 cm night/);
  assert.match(panel(h),/Roundhouse, 0° C, wind 0 km\/h/);
  assert.match(panel(h),/Whistler Peak, -9° C, wind —/);
  assert.match(panel(h),/Pig Alley, — C, wind 8 km\/h/);
  assert.match(pins(h),/Roundhouse camera · 0° C/);
  assert.match(h.get('wxLevel').innerHTML,/1,500 m/);
  assert.equal(h.get('wxLevel').hidden,false);
  h.document.dispatchEvent({type:'change',target:{id:'wxFreeze',checked:false,dataset:{}}});
  assert.equal(h.get('wxLevel').hidden,true);
  h.document.dispatchEvent({type:'change',target:{id:'wxFreeze',checked:true,dataset:{}}});
  assert.equal(h.get('wxLevel').hidden,false);
  wx(h,'refresh');
  const partial=report(h);
  partial.snow.h24=null;
  partial.snow.h48=0;
  partial.forecast.freezing=null;
  partial.stations[0].temp=null;
  await send(h,partial);
  assert.match(label(h),/— 24 hr 0 cm 48 hr/);
  assert.match(label(h),/freezing level unavailable/i);
  assert.equal(h.get('wxLevel').hidden,true);
  assert.doesNotMatch(pins(h),/Roundhouse camera · 0° C/);
});

test('older replies and older individual observations cannot overwrite newer conditions',async()=>{
  const h=boot(app,{hash:'#snow'});
  const first=report(h);
  await send(h,first);
  h.clock.now+=minute;
  const backdated=report(h);
  backdated.fetchedAt=first.fetchedAt-1;
  backdated.snow=null;
  backdated.forecast=null;
  backdated.stations[0].temp=15;
  wx(h,'refresh');await send(h,backdated);
  assert.match(label(h),/older report/i);
  assert.match(label(h),/Packed powder/);
  assert.match(pins(h),/Roundhouse camera · 0° C/);
  const mixed=report(h);
  const older=first.snow.updatedAt-minute;
  Object.assign(mixed.snow,{updatedAt:older,surface:'Obsolete surface'});
  Object.assign(mixed.forecast,{updatedAt:older,freezing:999,summary:'Obsolete sky'});
  Object.assign(mixed.stations[0],{updatedAt:older,temp:15,wind:120});
  mixed.stations[1].temp=-12;
  wx(h,'refresh');await send(h,mixed);
  assert.match(label(h),/older report/i);
  assert.doesNotMatch(label(h),/Obsolete|120 km\/h/);
  assert.match(pins(h),/Roundhouse camera · 0° C/);
  assert.match(pins(h),/Peak · -12° C/);
  assert.match(h.get('wxLevel').innerHTML,/1,500 m/);
  h.clock.now+=minute;
  const fresh=report(h);
  fresh.stations[0].temp=1;
  wx(h,'refresh');await send(h,fresh);
  assert.match(pins(h),/Roundhouse camera · \+1° C/);
  assert.doesNotMatch(label(h),/older report/i);
});

test('bad data, unavailable service and expired forecasts retain honest status through recovery',async()=>{
  const h=boot(app,{hash:'#snow'});
  await send(h,{},503);
  assert.match(label(h),/Snow report unavailable/);
  assert.equal(h.get('wxLevel').hidden,true);
  h.connectivity(true);
  await send(h);
  assert.equal(h.get('wxLevel').hidden,false);
  for(const data of [
    {...report(h),resortId:20},
    {...report(h),fetchedAt:h.clock.now-10*minute-1},
    {...report(h),fetchedAt:h.clock.now+5*minute+1},
    {resortId:19,fetchedAt:h.clock.now,stations:[],snow:null,forecast:null},
    'invalid'
  ]){
    wx(h,'refresh');await send(h,data);
    assert.match(label(h),/Update failed/);
    assert.match(label(h),/Packed powder/);
  }
  wx(h,'refresh');
  const hung=weather(h).at(-1);
  await h.advance(25000);
  assert(hung.init.signal.aborted);
  assert.match(label(h),/Update failed/);
  const recovery=report(h);
  recovery.snow.surface='Soft snow';
  recovery.forecast.updatedAt=h.clock.now-19*60*minute;
  // Use a new app to check valid snow alongside an old, standalone forecast.
  const cold=boot(app,{hash:'#snow',now:h.clock.now});
  await send(cold,recovery);
  assert.equal(cold.get('wxLevel').hidden,true);
  assert.match(label(cold),/Soft snow/);
  recovery.forecast.updatedAt=h.clock.now;
  wx(h,'refresh');await send(h,recovery);
  assert.match(label(h),/Soft snow/);
  assert.doesNotMatch(label(h),/Update failed/);
  assert.equal(h.get('wxLevel').hidden,false);
});

test('one five-minute timer polls while visible, coalesces manual requests and pauses on hide and close',async()=>{
  const h=boot(app,{hash:'#snow'});
  await send(h);
  await h.advance(5*minute-1);
  assert.equal(weather(h).length,1);
  await h.advance(1);
  wx(h,'refresh');wx(h,'refresh');
  assert.equal(weather(h).length,2);
  await send(h);
  h.visibility(true);
  await h.advance(7*minute);
  assert.equal(weather(h).length,2);
  h.visibility(false);
  assert.equal(weather(h).length,3);
  await send(h);
  wx(h,'close');
  await h.advance(6*minute);
  assert.equal(weather(h).length,3);
  wx(h,'open');
  assert.equal(weather(h).length,4);
  await send(h);
  assert.equal(images(h).length,0);
});

test('map pins select stations, cycle all camera views and suppress late image callbacks',async()=>{
  const h=boot(app,{hash:'#snow'});
  await send(h);
  wx(h,'weather');
  assert.equal((pins(h).match(/id="wxPin-/g)||[]).length,4);
  clickPin(h,'peak');
  assert.match(panel(h),/<h2>Whistler Peak<\/h2>/);
  assert.equal(images(h).length,0);
  wx(h,'cameras');
  assert.equal((pins(h).match(/id="wxPin-/g)||[]).length,6);
  assert.doesNotMatch(pins(h),/wxPin-peak/);
  clickPin(h,'round');
  const names=['Roundhouse Lodge','Rendezvous Lodge','Whistler Snow Stake','Whistler Village','Blackcomb Base','Creekside','Creekside Maze'];
  for(let n=0;n<names.length;n++){
    if(n)wx(h,'next');
    assert(panel(h).includes('<h2>'+names[n]+'</h2>'),names[n]);
    anonymous(images(h).at(-1));
  }
  assert.equal(new Set(images(h).map(r=>new URL(r.url).pathname)).size,7);
  assert(images(h).slice(0,-1).every(r=>r.init.signal.aborted));
  assert.match(pins(h),/id="wxPin-creek"[^>]*aria-pressed="true"/);
  wx(h,'next');
  assert.match(panel(h),/<h2>Roundhouse Lodge<\/h2>/);
  wx(h,'prev');
  assert.match(panel(h),/<h2>Creekside Maze<\/h2>/);
  assert.match(images(h).at(-1).url,/cache\.snow\.com\/Mtncams\/creek\.jpg/);
  images(h).at(-1).fail();await h.settle();
  const img=h.get('wxImg');
  assert.match(img.src,/Mtncams\/creek\.jpg/);
  assert.match(h.get('wxFrameTime').textContent,/time unavailable/);
  const prior=img.onload;
  wx(h,'next');
  prior();
  assert.equal(img.hidden,true,'Late completion must not display the previous photo');
  images(h).at(-1).fail();await h.settle();
  img.onerror();
  assert.match(h.get('wxImageNote').textContent,/Camera unavailable/);
  assert.equal(img.hidden,true);
  wx(h,'close');
  assert(h.get('wxPins').hidden);
  assert.equal(pins(h),'');
});

test('camera timestamps come from image metadata and old images are labeled before enlargement',async()=>{
  const h=boot(app,{hash:'#snow'});
  await send(h);
  const network=h.context.fetch;
  let modified=h.clock.now-20*minute;
  // No real JPEG is needed. The VM triggers the image element events explicitly.
  h.context.fetch=(url,init)=>/\.jpg\?/.test(url)
    ? Promise.resolve({ok:true,headers:new Headers({'Content-Type':'image/jpeg','Last-Modified':new Date(modified).toUTCString()}),
          blob:async()=>new Blob(['synthetic'],{type:'image/jpeg'})})
    : network(url,init);
  clickPin(h,'stake');await h.settle();
  const img=h.get('wxImg');
  assert.match(img.src,/^blob:/);
  img.onload();
  assert.match(h.get('wxFrameTime').textContent,/Older image/);
  wx(h,'enlarge');
  assert(h.get('modal').open);
  assert.match(h.get('modal').innerHTML,/Older image/);
  h.run("action('close')");
  modified=h.clock.now-minute;
  wx(h,'image');await h.settle();img.onload();
  assert.match(h.get('wxFrameTime').textContent,/Image updated/);
  assert.doesNotMatch(h.get('wxFrameTime').textContent,/Older image/);
  wx(h,'close');
});

test('Snow here preserves the GPS terrain sample through Slopes, without sending or recording a fix',async()=>{
  const h=boot(app);
  let gps;
  h.context.navigator.geolocation={watchPosition(ok){gps=ok;return 0},clearWatch(){}};
  h.run("action('locate')");
  // This point sits behind another face in the tilted map.
  gps({coords:{latitude:50.08161683,longitude:-122.86205932,accuracy:9},timestamp:h.clock.now});
  h.run("action('locate','slopes')");
  assert(h.run('slopes.active()'));
  const original=h.expr('slopes.selectedPoint()');
  const start=h.requests.length;
  wx(h,'here');
  await send(h);
  assert(h.run('snowMap.active()&&!slopes.active()&&!!hereNow()'));
  assert.match(label(h),/Snow at this elevation/);
  assert.match(label(h),/2,162 m/);
  assert.match(label(h),/Nearest reading/);
  assert.match(label(h),/resort doesn’t publish snow depth/i);
  assert.equal(h.requests.length,start+1);
  assert.equal(images(h).length,0);
  const [req]=weather(h);
  anonymous(req);
  assert.equal(new URL(req.url).search,'');
  wx(h,'slope');
  assert(h.run('slopes.active()&&!snowMap.active()'));
  const selected=h.expr('slopes.selectedPoint()');
  for(const k of ['x','y','height','angle'])assert.equal(selected[k],original[k]);
  assert(!h.run('track||live'));
  h.run("action('locate','stop')");
});

test('explore selection, terrain tap, fit and tab changes preserve the underlying map features',async()=>{
  const h=boot(app);
  h.run('openItem(4076)');
  wx(h,'item');await send(h);
  assert.match(label(h),/Mapped terrain Glacier Express/);
  assert.match(label(h),/Nearby camera .*Rendezvous Lodge/);
  assert.equal(images(h).length,0);
  wx(h,'close');
  assert.equal(h.run('S.selected'),4076);
  h.run("changeTab('map')");
  wx(h,'open');
  h.run(`canvas.setPointerCapture=()=>{};
    const tapPoint={button:0,pointerId:9,clientX:view.w/2,clientY:view.h/2,offsetX:view.w/2,offsetY:view.h/2};
    canvas.onpointerdown(tapPoint);canvas.onpointerup(tapPoint)`);
  assert.match(label(h),/Selected point|Mapped terrain/);
  assert(h.run('snowMap.active()&&!slopes.active()'));
  h.run("action('fit')");
  assert.match(label(h),/Tap a pin/);
  h.run("changeTab('plan')");
  assert(!h.run('snowMap.active()'));
  assert(h.get('wxPanel').hidden);
  assert(h.get('wxPins').hidden);
});

test('an off-chart Slopes point keeps the snow overview visible and retains the selected ground sample',async()=>{
  const h=boot(app);
  h.run("slopes.open(ground.sample(...gridPoint(50.012480806,-122.846968141,0)))");
  const original=h.expr('slopes.selectedPoint()');
  wx(h,'here');await send(h);
  h.run('draw()');
  assert.match(label(h),/outside the tilted map/);
  assert.match(label(h),/Nearest reading/);
  assert.ok(h.run('segments.length>0 && view.y>-6100 && view.y<5900'));
  wx(h,'slope');
  for(const k of ['x','y','height'])assert.equal(h.expr('slopes.selectedPoint()')[k],original[k]);
});
