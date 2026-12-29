// Run offline with node --test snow-test.mjs. No account or GPS data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snow,extractSnow,parseStations,snowTime,SNOW_SOURCE} from './snow.mjs';

const now=Date.parse('2026-12-29T02:15:00Z'),minute=60000;
const cm=Centimeters=>({Centimeters,Inches:'12'});
const settings={SnowAndWebcamResortId:80,HideSnowReport:false,Show12Hr:true,
  TwelveHrSnowfallLabel:'12 Hour <br> Snowfall',Show24Hr:true,Show48Hr:true,Show7Day:true,BaseDepth:true,ShowTotalSeasonSnowfall:true};
const totals={OvernightSnowfall:cm('5'),TwentyFourHourSnowfall:cm('7'),FortyEightHourSnowfall:cm('26'),
  SevenDaySnowfall:cm('98'),BaseDepth:cm('199'),CurrentSeason:cm('369'),OverallSnowConditions:'Packed Powder',
  LastUpdatedText:'Updated December 28, 2026 at 2:08 PM PST'};
const iso='2026-12-28T15:07:24-07:00';
const alpine={Date:iso,HighTempMetric:0,LowTempMetric:-3,FreezingLevelMetric:1100,
  WeatherShortDescription:'Flurries.',SnowFallDayMetric:'12',SnowFallNightMetric:null};
const locations=[{ElevationText:'',ElevationMetric:'650'},{ElevationText:'Roundhouse/Rendezvous at',ElevationMetric:'1850'}];
const feeds=[{Date:iso,ForecastData:[{...alpine,WeatherShortDescription:'Rain',LowTempMetric:7}]},
  {Date:iso,ForecastData:[alpine,{...alpine,Date:'2026-12-29T15:07:24-07:00',SnowFallDayMetric:'59'}]}];
function station(name='Whistler Peak',elevation='2,180',temp='-5',wind='21',age='0 hrs -30 min'){
  return `<div class="row live_temperature__station_container">
<div class="abc live_temperature__station_name uppercase">
  ${name}
</div>
<div class="live_temperature__us_only">23 &#176F</div>
<div class="live_temperature__international_only">${temp} &#176C</div>
<span class="live_temperature__international_only extra">${elevation} m</span>
<span class="live_temperature__international_only extra">${wind} km/h</span>
<div class="live_temperature__last_updated extra">Updated: ${age} ago</div>
</div>`;
}
function page({config=settings,data=totals,stations=station(),weather=feeds,sites=locations}={}){
  return `<link rel="canonical" href="${SNOW_SOURCE}.aspx" />
<script>
FR.snowReportSettings = ${JSON.stringify(config)};
FR.snowReportData = ${JSON.stringify(data)};
FR.forecasts = ${JSON.stringify(weather)};
FR.locations = ${JSON.stringify(sites)};
</script>
${stations}`;
}
const parse=opts=>extractSnow(page(opts),now);

test('resort snowfall stays distinct from alpine forecast and station weather',()=>{
  const r=parse();
  assert.equal(r.resortId,19);
  assert.equal(r.fetchedAt,now);
  assert.deepEqual(r.snow,{updatedAt:Date.parse('2026-12-28T22:08:00Z'),h12:5,h24:7,h48:26,d7:98,base:199,season:369,surface:'Packed Powder'});
  assert.deepEqual(r.forecast,{updatedAt:Date.parse(iso),elevation:1850,freezing:1100,summary:'Flurries.',low:-3,high:0,day:12,night:null});
  assert.deepEqual(r.stations,[{name:'Whistler Peak',elevation:2180,temp:-5,wind:21,updatedAt:null}]);
});

test('observed zero is distinct from hidden, malformed, outlier and missing readings',()=>{
  const r=parse({data:{...totals,OvernightSnowfall:cm(''),TwentyFourHourSnowfall:cm('0'),FortyEightHourSnowfall:cm(null),
    SevenDaySnowfall:cm('-1'),BaseDepth:cm('12.5'),CurrentSeason:cm('9999'),OverallSnowConditions:'<b>icy</b>'}});
  assert.deepEqual(r.snow,{updatedAt:Date.parse('2026-12-28T22:08:00Z'),h12:null,h24:0,h48:null,d7:null,base:12.5,season:null,surface:null});
  const hidden=parse({config:{...settings,Show24Hr:false,TwelveHrSnowfallLabel:'Overnight'}});
  assert.equal(hidden.snow.h24,null);assert.equal(hidden.snow.h12,null);
  assert.equal(parse({config:{...settings,HideSnowReport:true}}).snow,null);
  assert.equal(parse({config:{...settings,SnowAndWebcamResortId:42}}).snow,null);
});

test('station weather parses metric units only and leaves unknown ages unset',()=>{
  const html=station()+station('Roundhouse','1,835','-4','15','1 hr 4 min')+
    station('Pig Alley','1,650','-2','--')+station('Whistler Village','640','4','0')+
    station('Whistler Peak')+station('Some other resort')+station('Roundhouse','1,835','1','5','26 hrs 1 min');
  const rows=parseStations(html,now);
  assert.equal(rows.length,4);
  assert.deepEqual(rows.map(row=>row.wind),[21,15,null,0]);
  assert.equal(rows[1].updatedAt,now-64*minute);
  assert.equal(rows[2].updatedAt,null);
  assert.deepEqual(parseStations(station('Pig Alley','1,650','--','--'),now),[]);
  assert.deepEqual(parseStations(station('Pig Alley','1,650','1','5','26 hrs 1 min'),now),[]);
  assert.deepEqual(parseStations(station().replace('2,180 m','7152 ft'),now),[]);
});

test('snow timestamps respect supplied offsets, clock boundaries, and invalid calendar dates',()=>{
  assert.equal(snowTime('Updated December 28, 2026 at 12:01 AM PST',now),Date.parse('2026-12-28T08:01Z'));
  assert.equal(snowTime('Updated December 28, 2026 at 12:01 PM PDT',now),Date.parse('2026-12-28T19:01Z'));
  for(const t of ['December 28, 2026',null,'Updated December 28, 2026 at 2:00 PM',
    'Updated December 28, 2026 at 0:00 PM PST','Updated December 28, 2026 at 7:00 PM PST',
    'Updated December 17, 2026 at 12:00 PM PST'])assert.equal(snowTime(t,now),null);
  assert.equal(snowTime('Updated February 30, 2026 at 2:08 AM PST',Date.parse('2026-03-02T12:00Z')),null);
});

test('partial failures do not substitute forecasts for observations or observations for predictions',()=>{
  const noSnow=extractSnow(page().replace('FR.snowReportData = {','FR.snowReportData = {invalid'),now);
  assert.equal(noSnow.snow,null);assert.equal(noSnow.forecast.day,12);
  assert.equal(parse({data:{...totals,LastUpdatedText:'Not a timestamp'}}).snow,null);
  const noForecast=parse({sites:[],stations:''});
  assert.equal(noForecast.snow.h24,7);assert.equal(noForecast.forecast,null);assert.deepEqual(noForecast.stations,[]);
  for(const date of [null,'2026-12-29T05:07:24-07:00','2026-12-28T15:07:24','2026-11-22T00:01:01Z']){
    const r=parse({weather:[null,{Date:date,ForecastData:[{...alpine,Date:date}]}]});
    assert.equal(r.forecast,null);
  }
  const nil=parse({weather:[null,{Date:iso,ForecastData:[{...alpine,SnowFallDayMetric:'Nil',SnowFallNightMetric:'5–10'}]}]});
  assert.equal(nil.forecast.day,0);assert.equal(nil.forecast.night,null);
});

test('wrong site, unrelated markup, wholly broken or oversized payloads fail closed',()=>{
  assert.throws(()=>extractSnow(page().replace('whistlerblackcomb.com','example.org'),now));
  assert.throws(()=>extractSnow('<html>no data</html>',now));
  assert.throws(()=>extractSnow(page({data:null,weather:null,stations:''}),now));
  assert.throws(()=>extractSnow('x'.repeat(6000001),now));
  assert.throws(()=>extractSnow(page(),NaN));
});

test('damaged forecast dates and non-text labels cannot suppress independent valid measurements',()=>{
  const damaged=parse({
    config:{...settings,TwelveHrSnowfallLabel:{toString:false}},
    weather:[null,{Date:iso,ForecastData:[{Date:{slice:false}}]}]
  });
  assert.equal(damaged.snow.h12,null);
  assert.equal(damaged.snow.h24,7);
  assert.equal(damaged.forecast,null);
  assert.equal(damaged.stations.length,1);
  const impossible='2026-02-30T15:00:00-07:00';
  const feb=extractSnow(page({weather:[null,{Date:impossible,ForecastData:[{...alpine,Date:impossible}]}]}),Date.parse('2026-03-02T23:00:00Z'));
  assert.equal(feb.forecast,null);
});

test('resort service stays independent during weather outages, throttles errors and coalesces refreshes',async t=>{
  let clock=now,mode='success',calls=0;
  t.mock.method(Date,'now',()=>clock);
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url!==SNOW_SOURCE){
      if(!['api.open-meteo.com','api.weather.gc.ca'].includes(new URL(url).hostname))throw Error('Unexpected source');
      throw Error('Weather source offline');
    }
    calls++;
    assert.equal(url,SNOW_SOURCE);
    assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
    assert.equal(new Headers(opts.headers).get('authorization'),null);
    assert.equal(new Headers(opts.headers).get('cookie'),null);
    if(mode==='failure')throw Error('synthetic outage');
    return new Response(page(),{headers:{'Content-Type':mode==='json'?'application/json':'text/html; charset=utf-8'}});
  });
  const get=(method='GET')=>snow(new Request('https://test.invalid/api/snow?ignored=1',{method,headers:{Cookie:'unused',Authorization:'unused'}}));
  assert.equal((await get('POST')).status,405);
  const options=await get('OPTIONS');
  assert.equal(options.status,204);assert.equal(calls,0);
  assert.equal(options.headers.get('access-control-allow-origin'),'https://lilyzhang183.github.io');
  const [one,two,head]=await Promise.all([get(),get(),get('HEAD')]);
  assert.equal(calls,1);assert.equal(one.status,200);
  assert.deepEqual(await one.json(),await two.json());assert.equal(await head.text(),'');
  assert.equal(one.headers.get('cache-control'),'no-store');
  clock+=59999;await get();assert.equal(calls,1);
  mode='failure';clock++;const failed=await get();
  assert.equal(failed.status,503);assert.equal(calls,2);
  assert.deepEqual(await failed.json(),{error:'Resort snow report unavailable'});
  assert.equal(await (await get('HEAD')).text(),'');
  clock+=14999;await get();assert.equal(calls,2);
  mode='json';clock++;assert.equal((await get()).status,503);
  mode='success';clock+=15000;assert.equal((await get()).status,200);
  assert.equal(calls,4);
});

test('independent observations survive unavailable resort and model without using the calling URL',async t=>{
  const at=Date.parse('2026-12-29T03:00:00Z'),called=[];
  t.mock.method(Date,'now',()=>at+120000);
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    called.push(url);
    if(!url.startsWith('https://api.weather.gc.ca/'))throw Error('offline');
    return Response.json({type:'FeatureCollection',features:[
      {type:'Feature',geometry:{type:'Point',coordinates:[-122.9546,50.1289,661.8]},
        properties:{'msc_id-value':'1100875',obs_date_tm:new Date(at).toISOString(),air_temp:-3,rel_hum:85}}
    ]});
  });
  const r=await snow(new Request('https://test.invalid/api/snow?place=SecretMarker'));
  assert.equal(r.status,200);
  const payload=await r.json();
  assert.equal(payload.snow,null);assert.equal(payload.forecast,null);
  assert.deepEqual(payload.stations,[]);assert.equal(payload.model,undefined);
  assert.equal(payload.nesters.latest.at,at);
  assert.equal(payload.nesters.latest.temp,-3);
  assert.equal(called.length,4);
  assert(!called.some(url=>url.includes('SecretMarker')));
  assert.equal(snowTime('Updated December 28, 2026 at 8:00 PM PCT',at),at);
});
