'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {boot,readApp}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const keys=['dawn','sunrise','midday','sunset','dusk'];
function client(){
  const h=boot(app);
  return now=>h.run('mountainSun('+now+')');
}
function near(actual,expected,tolerance){
  assert.ok(Math.abs(actual-expected)<=tolerance,actual+' differs from '+expected);
}

// Whistler tables for 2026 converted to UTC. Allow for minute rounding and
// small differences between the town reference point and the village station.
// https://www.timeanddate.com/sun/canada/whistler?month=6&year=2026
// https://www.timeanddate.com/sun/canada/whistler?month=12&year=2026
// https://www.timeanddate.com/sun/canada/whistler?month=3&year=2026
for(const [date,minutes,daylightSeconds,peak] of [
  ['2026-06-21',[677,721,1213,1705,1750],59004,63.3],
  ['2026-12-21',[929,968,1210,1451,1490],28999,16.5],
  ['2026-03-20',[821,854,1219,1585,1617],43866,40.0]
]){
  test('Whistler solar events and day length on '+date,()=>{
    const sun=client(),base=Date.parse(date+'T00:00:00Z');
    const events=sun(base+19*3600000);
    keys.forEach((key,i)=>near(events[key],base+minutes[i]*60000,75000));
    near((events.sunset-events.sunrise)/1000,daylightSeconds,25);
    near(sun(events.midday).altitude,peak,.12);
  });
}

test('day selection follows Vancouver midnight across the last spring change and year boundary',()=>{
  const sun=client();
  // https://news.gov.bc.ca/releases/2026AG0013-000209
  for(const midnight of ['2026-03-08T08:00Z','2026-03-09T07:00Z','2027-01-01T07:00Z']){
    const t=Date.parse(midnight);
    assert.ok(sun(t-1).dusk<t);
    assert.ok(sun(t).dawn>t);
    assert.equal(sun(t).sunset,sun(t+19*3600000).sunset);
  }
  const change=Date.parse('2026-03-08T10:00Z');
  assert.equal(sun(change-1).sunrise,sun(change).sunrise);
  near(sun(change-1).altitude,sun(change).altitude,.001);
});

test('altitude updates throughout a cached day and solves the four horizon crossings',()=>{
  const sun=client(),t=Date.parse('2028-02-29T18:00Z'),events=sun(t);
  assert.ok(sun(t+60000).altitude>events.altitude);
  for(const key of ['dawn','sunrise','sunset','dusk']){
    const event=sun(events[key]);
    near(event.altitude,key.startsWith('sun')?-50/60:-6,.001);
    assert.equal(event.midday,events.midday);
  }
  const rise=events.sunrise;
  events.sunrise=0;
  assert.equal(sun(t+60000).sunrise,rise);
  assert.ok(sun(t-86400000).sunrise<rise);
  assert.equal(sun(t).sunrise,rise);
});
