// node --test gem-test.mjs. Synthetic, fixed-time fixtures and mocked fetch only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GEM_POINTS,GEM_URL,gemParse,gemWeather} from './gem.mjs';

const start=Date.UTC(2026,11,28,15),minute=60000,hour=60*minute;
const units={time:'unixtime',temperature_2m:'°C',relative_humidity_2m:'%',
  wet_bulb_temperature_2m:'°C',rain:'mm',snowfall:'cm',wind_speed_10m:'km/h',
  wind_direction_10m:'°',wind_gusts_10m:'km/h',shortwave_radiation:'W/m²',cloud_cover:'%'};
function samples(now=start){
  const end=Math.floor(now/hour)*hour;
  return GEM_POINTS.map((p,i)=>{
    const values={temperature_2m:-4,relative_humidity_2m:89,wet_bulb_temperature_2m:-4.8,
      rain:0,snowfall:1.05,wind_speed_10m:5.1,wind_direction_10m:360,wind_gusts_10m:25,
      shortwave_radiation:0,cloud_cover:100};
    const hourly={time:Array.from({length:25},(_,j)=>(end-(24-j)*hour)/1000)};
    for(const [k,v] of Object.entries(values))hourly[k]=Array(25).fill(v);
    return {latitude:p.latitude+.002,longitude:p.longitude-.003,elevation:p.elevation,
      ...(i?{location_id:i}:{}),utc_offset_seconds:0,hourly_units:{...units},hourly};
  });
}
function success(now){
  return new Response(JSON.stringify(samples(now)),{headers:{'Content-Type':'application/json; charset=utf-8'}});
}

test('fixed multi-point request returns only normalized, completed hourly grid values',()=>{
  const url=new URL(GEM_URL),q=url.searchParams;
  assert.equal(url.origin+url.pathname,'https://api.open-meteo.com/v1/forecast');
  assert.equal(GEM_POINTS.length,20);
  assert.equal(new Set(GEM_POINTS.map(p=>p.id)).size,20);
  assert.deepEqual([...q.keys()].sort(),['latitude','longitude','elevation','models','hourly',
    'timeformat','past_hours','forecast_hours','cell_selection'].sort());
  for(const k of ['latitude','longitude','elevation'])assert.equal(q.get(k),GEM_POINTS.map(p=>p[k]).join(','));
  assert.equal(q.get('models'),'gem_hrdps_west');
  assert.equal(q.get('hourly'),Object.keys(units).slice(1).join(','));
  assert.equal(q.get('timeformat'),'unixtime');
  assert.equal(q.get('past_hours'),'24');
  assert.equal(q.get('forecast_hours'),'1');
  assert.equal(q.get('cell_selection'),'nearest');
  const raw=samples(),model=gemParse(raw,start+hour-1);
  assert.equal(model.source,'HRDPS-West');
  assert.ok(Buffer.byteLength(JSON.stringify(model))<100000);
  assert.equal(model.cells.length,20);
  for(const [i,cell] of model.cells.entries()){
    assert.equal(cell.id,GEM_POINTS[i].id);
    assert.equal(cell.lat,raw[i].latitude);
    assert.equal(cell.lon,raw[i].longitude);
    assert.equal(cell.elevation,GEM_POINTS[i].elevation);
    assert.equal(cell.hours.length,25);
    assert.deepEqual(cell.hours.map(h=>h.at),raw[i].hourly.time.map(t=>1000*t));
    assert.deepEqual(cell.hours.at(-1),{at:start,temp:-4,rh:89,wet:-4.8,rain:0,snow:1.05,
      wind:5.1,dir:360,gust:25,solar:0,cloud:100});
  }
});

test('missing, wrong-type and implausible entries remain null, measured zeros remain zero',()=>{
  const raw=samples(),h=raw[0].hourly;
  for(const k of Object.keys(units).slice(1))h[k][0]=0;
  h.temperature_2m[1]=null;
  h.relative_humidity_2m[1]=101;
  h.wet_bulb_temperature_2m[2]=4;
  h.rain[1]='0';h.snowfall[1]=-1;h.cloud_cover[1]=false;
  h.wind_speed_10m[1]=Infinity;h.wind_direction_10m[1]=361;
  h.wind_gusts_10m[1]=-10;h.shortwave_radiation[1]=2000;
  delete raw[1].hourly.snowfall;
  delete raw[1].hourly_units.snowfall;
  const {cells}=gemParse(raw,start);
  const [zero,missing,wet]=cells[0].hours;
  for(const k of Object.keys(zero))if(k!=='at')assert.equal(zero[k],0,k);
  for(const k of Object.keys(missing))if(k!=='at'&&k!=='wet')assert.equal(missing[k],null,k);
  assert.equal(wet.wet,null);
  assert.ok(cells[1].hours.every(row=>row.snow===null));
});

test('reject wrong geography, identity, elevation, units, time axis or incomplete series',()=>{
  for(const change of [
    rows=>rows.pop(),rows=>rows.reverse(),rows=>{rows[2]=null},
    rows=>rows[1].location_id=5,rows=>rows[1].latitude+=.012,
    rows=>rows[1].longitude+=.03,rows=>rows[1].latitude=NaN,rows=>rows[1].elevation+=1,
    rows=>rows[1].utc_offset_seconds=3600,rows=>rows[1].hourly_units.time='iso8601',
    rows=>rows[1].hourly_units.snowfall='mm',rows=>rows[1].hourly_units.temperature_2m='°F',
    rows=>rows[1].hourly_units.wind_speed_10m='m/s',rows=>rows[1].hourly_units=null,
    rows=>rows[1].hourly.time.pop(),rows=>rows[1].hourly.time[8]++,
    rows=>rows[1].hourly.time.reverse(),rows=>rows[1].hourly.time[24]+=3600,
    rows=>rows[1].hourly.time[3]=rows[1].hourly.time[2],rows=>rows[1].hourly.rain.pop(),
    rows=>rows[1].hourly.cloud_cover='100',rows=>rows[1].hourly.temperature_2m[24]=null,
    rows=>rows[1].hourly=null
  ]){
    const raw=samples();change(raw);
    assert.equal(gemParse(raw,start),null,String(change));
  }
  for(const at of [NaN,start-1,start+hour,0])assert.equal(gemParse(samples(),at),null);
  for(const raw of [null,{},[],{error:true}])assert.equal(gemParse(raw,start),null);
});

test('coalesces calls and expires at 20 minutes or the UTC hour boundary',async t=>{
  let now=start+hour,calls=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls++;
    assert.equal(url,GEM_URL);
    assert.equal(options.method,'GET');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.deepEqual(options.headers,{Accept:'application/json'});
    assert.ok(options.signal instanceof AbortSignal);
    return success(now);
  });
  assert.equal(await gemWeather(NaN),null);
  assert.equal(calls,0);
  const [a,b]=await Promise.all([gemWeather(now),gemWeather(now+5)]);
  assert.equal(calls,1);assert.ok(a);assert.deepEqual(a,b);
  assert.deepEqual(await gemWeather(now+20*minute-1),a);assert.equal(calls,1);
  now+=20*minute;assert.ok(await gemWeather(now));assert.equal(calls,2);
  now+=39*minute;assert.ok(await gemWeather(now));assert.equal(calls,3);
  now+=minute;assert.equal((await gemWeather(now)).cells[0].hours.at(-1).at,now);
  assert.equal(calls,4);
});

test('late prior-hour requests cannot overwrite the new hour',async t=>{
  const now=start+3*hour;
  let finish,calls=0;
  t.mock.method(globalThis,'fetch',()=>{
    calls++;
    if(calls===1)return new Promise(resolve=>{finish=resolve});
    return Promise.resolve(success(now));
  });
  const earlier=gemWeather(now-1);
  const newer=await gemWeather(now);
  finish(success(now-1));
  assert.equal((await earlier).cells[0].hours.at(-1).at,now-hour);
  assert.equal((await gemWeather(now+1)).cells[0].hours.at(-1).at,now);
  assert.equal(newer.cells[0].hours.at(-1).at,now);
  assert.equal(calls,2);
});

test('upstream failures, bad content and oversized JSON fail softly and retry after two minutes',async t=>{
  let now=start+5*hour,calls=0;
  const bad=[
    ()=>{throw Error('network')},()=>new Response('',{status:429}),
    ()=>new Response('{}',{headers:{'Content-Type':'text/html'}}),
    ()=>new Response('{',{headers:{'Content-Type':'application/json'}}),
    ()=>new Response(JSON.stringify(samples(now)),{headers:{'Content-Type':'application/json','Content-Length':'200001'}}),
    ()=>new Response(' '.repeat(200001)+JSON.stringify(samples(now)),{headers:{'Content-Type':'application/json'}}),
    ()=>success(now-hour)
  ];
  t.mock.method(globalThis,'fetch',async()=>bad[calls++]?.()??success(now));
  for(let i=0;i<bad.length;i++){
    assert.equal(await gemWeather(now),null);
    assert.equal(await gemWeather(now+120000-1),null);
    assert.equal(calls,i+1);
    now+=120000;
  }
  assert.ok(await gemWeather(now));
  assert.equal(calls,bad.length+1);
});

test('abort a stalled request, then retry at the hour boundary despite failure cooldown',async t=>{
  const now=start+7*hour;
  let calls=0,deadline;
  t.mock.method(globalThis,'setTimeout',(callback,ms)=>{
    deadline=ms;
    queueMicrotask(callback);
  });
  t.mock.method(globalThis,'fetch',async(url,{signal})=>{
    if(++calls>1)return success(now);
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  });
  assert.equal(await gemWeather(now-1),null);
  assert.equal(deadline,5500);
  assert.ok(await gemWeather(now));
  assert.equal(calls,2);
});
