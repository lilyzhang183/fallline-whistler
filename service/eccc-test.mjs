// node --test eccc-test.mjs. All observations and responses are synthetic.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {eccRows,ECCC_HOURLY_URL,ECCC_MINUTE_URL} from './eccc.mjs';

const minute=60000, hour=60*minute, start=Date.parse('2026-12-29T02:00:00Z'), now=start+18*minute;
const row=(at,changes={})=>({
  type:'Feature',geometry:{type:'Point',coordinates:[-122.9546,50.1289,661.8]},
  properties:{'msc_id-value':'1100875',obs_date_tm:new Date(at).toISOString(),
    air_temp:1,'air_temp-qa':100,rel_hum:99,'rel_hum-qa':100,
    wetblb_temp:0.9,'wetblb_temp-data_flag-value':1,
    avg_wnd_spd_pcpn_gag_pst10mts:0.2,avg_snw_dpth_pst5mts:22,
    pcpn_amt_pst1hr:0.6,rnfl_amt_pst1hr:0.8,...changes}
});
const fc=features=>({type:'FeatureCollection',timeStamp:new Date(now).toISOString(),features});
const respond=features=>Response.json(fc(features));
const history=()=>Array.from({length:25},(_,i)=>row(start-i*hour));
const recent=at=>row(at,{air_temp:.9,wetblb_temp:.8,avg_wnd_spd_pcpn_gag_pst10mts:0,pcpn_amt_pst1hr:.5,rnfl_amt_pst1hr:.4});
const service=key=>import('./eccc.mjs?test='+key);

test('station observations retain measured zero, wet bulb, snow depth and independent rolling water measurements',()=>{
  assert.deepEqual(eccRows(fc([recent(now-minute)]),true,now),[
    {at:now-minute,temp:.9,rh:99,wet:.8,wind:0,depth:22,precip:.5,rain:.4}
  ]);
  const [r]=eccRows(fc([row(start)]),false,now);
  assert.equal(r.at,start);
  assert.equal(r.rain,.8);
  assert.equal(r.precip,.6);
});

test('wrong locations, missing observation dates, impossible dates and non-hourly rows do not enter the history',()=>{
  const wrong=row(start);
  wrong.geometry.coordinates[1]=49.01;
  const withoutDate=row(start,{obs_date_tm:null,processed_date_tm:new Date(now).toISOString()});
  const tooOld=row(start-27*hour);
  const bad=fc([wrong,withoutDate,tooOld,row(start+hour),row(start+minute),row(start,{'msc_id-value':'1048899'}),null]);
  assert.deepEqual(eccRows(bad,false,now),[]);
  assert.deepEqual(eccRows(fc([row(start,{obs_date_tm:'2026-02-30T00:00:00.000Z'})]),false,Date.parse('2026-03-02T00:02Z')),[]);
  assert.deepEqual(eccRows(fc([row(start,{obs_date_tm:'2026-12-29T02:00:00'})]),false,now),[]);
  assert.deepEqual(eccRows(fc([row(start,{obs_date_tm:'2026-12-29T02:00:00Z'})]),false,now).map(v=>v.at),[start]);
});

test('invalid data, missing fields and flags remain null, with no invented gap filling',()=>{
  const bad=row(start,{air_temp:'1',rel_hum:101,wetblb_temp:0.9,'wetblb_temp-data_flag-value':4,
    avg_snw_dpth_pst5mts:-1,avg_wnd_spd_pcpn_gag_pst10mts:null,pcpn_amt_pst1hr:0,'rnfl_amt_pst1hr-qa':0});
  const rows=eccRows(fc([bad,row(start-2*hour),row(start-2*hour)]),false,now);
  assert.deepEqual(rows.map(r=>r.at),[start-2*hour,start]);
  assert.deepEqual(rows[1],{at:start,temp:null,rh:null,wet:null,wind:null,depth:null,precip:0,rain:null});
  assert.equal(eccRows(fc([row(start,{wetblb_temp:18})]),false,now)[0].wet,null);
  assert.deepEqual(eccRows({features:[row(start)]},false,now),[]);
});

test('two fixed requests start in parallel and coalesce across users for four minutes',async t=>{
  const {eccWeather}=await service('cache');
  const calls=[];
  t.mock.method(globalThis,'fetch',(url,opts)=>new Promise(resolve=>calls.push({url,opts,resolve})));
  const waiting=[eccWeather(now),eccWeather(now)];
  assert.equal(calls.length,2);
  assert.deepEqual(calls.map(r=>r.url).sort(),[ECCC_HOURLY_URL,ECCC_MINUTE_URL].sort());
  for(const {url,opts,resolve} of calls){
    const u=new URL(url);
    assert.equal(u.origin,'https://api.weather.gc.ca');
    assert.equal(u.searchParams.get('msc_id-value'),'1100875');
    assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
    assert.deepEqual(Object.keys(opts.headers),['Accept']);
    assert.ok(opts.signal instanceof AbortSignal);
    resolve(respond(url===ECCC_HOURLY_URL?history():[recent(now-minute)]));
  }
  const [first,second]=await Promise.all(waiting);
  assert.deepEqual(first,second);
  assert.equal(first.source,'ECCC');assert.equal(first.name,'Whistler Nesters');assert.equal(first.elevation,662);
  assert.deepEqual(first.hours.map(r=>r.at),Array.from({length:25},(_,i)=>start-(24-i)*hour));
  assert.equal(first.latest.at,now-minute);
  first.latest.temp=100;first.hours[0].depth=100;
  const cached=await eccWeather(now+4*minute-1);
  assert.equal(cached.latest.temp,.9);
  assert.equal(cached.hours[0].depth,22);
  assert.equal(calls.length,2);
  const recheck=eccWeather(now+4*minute);
  assert.equal(calls.length,4);
  calls[2].resolve(respond(history()));
  calls[3].resolve(respond([recent(now-3*minute)]));
  assert.equal((await recheck).latest.at,now-minute,'lagging snapshots cannot roll back a good measurement');
});

test('a missing minute stream falls back to the current top of hour and retries independently',async t=>{
  const {eccWeather}=await service('partial');
  let n=0;
  t.mock.method(globalThis,'fetch',async url=>{
    n++;
    if(url===ECCC_HOURLY_URL)return respond(history());
    if(n<=2)throw Error('offline fixture');
    return respond([recent(now-minute)]);
  });
  assert.equal((await eccWeather(now)).latest.at,start);
  await eccWeather(now+29999);
  assert.equal(n,2);
  assert.equal((await eccWeather(now+30000)).latest.at,now-minute);
  assert.equal(n,3);
});

test('minute-only coverage stays separate and does not masquerade as hourly history',async t=>{
  const {eccWeather}=await service('minute');
  t.mock.method(globalThis,'fetch',async url=>url===ECCC_HOURLY_URL?new Response('missing',{status:503}):respond([recent(now-minute)]));
  const value=await eccWeather(now);
  assert.equal(value.latest.at,now-minute);assert.deepEqual(value.hours,[]);
  assert.equal(await eccWeather(now+15*minute),null);
});

test('expired, HTML, oversized and unavailable observations return null',async t=>{
  const {eccWeather}=await service('down');
  let fail=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(fail===0)return respond(url===ECCC_HOURLY_URL?[row(start-2*hour)]:[recent(now-30*minute)]);
    if(fail===1)return new Response('<html></html>',{headers:{'content-type':'text/html'}});
    if(fail===2)return new Response(JSON.stringify(fc([row(start)])),{headers:{'content-type':'application/json','content-length':'400000'}});
    throw Error('offline');
  });
  for(;fail<4;fail++)assert.equal(await eccWeather(now+fail*5*minute),null);
  assert.equal(await eccWeather(NaN),null);
});
