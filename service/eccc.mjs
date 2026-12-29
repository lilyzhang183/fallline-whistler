// Source: Environment and Climate Change Canada, surface weather observations.
// https://api.weather.gc.ca/collections/swob-realtime
// Whistler – Nesters (CVOC), a valley station at 661.8 m. Only public,
// fixed-location requests are made. No device coordinates or cookies.
const ECCC_MINUTE = 60000;
const ECCC_TTL = 4 * ECCC_MINUTE;
const ECCC_ROOT = 'https://api.weather.gc.ca/collections/swob-realtime/items?msc_id-value=1100875&_is-minutely_obs-value=';
const ECCC_FIELDS = [
  'msc_id-value','obs_date_tm','air_temp','air_temp-qa','rel_hum','rel_hum-qa',
  'wetblb_temp','wetblb_temp-data_flag-value',
  'avg_wnd_spd_pcpn_gag_pst10mts','avg_wnd_spd_pcpn_gag_pst10mts-qa','avg_wnd_spd_pcpn_gag_pst10mts-data_flag-value',
  'avg_snw_dpth_pst5mts','avg_snw_dpth_pst5mts-qa',
  'pcpn_amt_pst1hr','pcpn_amt_pst1hr-qa','pcpn_amt_pst1hr-data_flag-value',
  'rnfl_amt_pst1hr','rnfl_amt_pst1hr-qa','rnfl_amt_pst1hr-data_flag-value'
].join(',');
export const ECCC_HOURLY_URL = ECCC_ROOT+'false&sortby=-obs_date_tm&limit=25&properties='+ECCC_FIELDS+'&f=json';
export const ECCC_MINUTE_URL = ECCC_ROOT+'true&sortby=-obs_date_tm&limit=3&properties='+ECCC_FIELDS+'&f=json';

function eccReading(p,key,lo,hi){
  const value=p[key],qa=p[key+'-qa'],flag=p[key+'-data_flag-value'];
  // Restrict flagged fields to the normal values in the station feed.
  if((qa!=null&&qa!==100)||(flag!=null&&flag!==1))return null;
  return Number.isFinite(value)&&value>=lo&&value<=hi?value:null;
}

export function eccRows(collection,minute,now){
  const features=collection?.features;
  if(collection?.type!=='FeatureCollection'||!Array.isArray(features)||features.length>100)return [];
  const rows=new Map();
  for(const f of features){
    const p=f?.properties,point=f?.geometry;
    if(f?.type!=='Feature'||p?.['msc_id-value']!=='1100875'||point?.type!=='Point'||!Array.isArray(point.coordinates))continue;
    const [lon,lat,z]=point.coordinates;
    if(![lon,lat,z].every(Number.isFinite)||Math.abs(lon+122.9546)>.005||
       Math.abs(lat-50.1289)>.005||Math.abs(z-661.8)>5)continue;
    // obs_date_tm is the measurement time. processed_date_tm and the
    // collection timestamp refer to processing and retrieval instead.
    const date=p.obs_date_tm;
    if(typeof date!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00(?:\.000)?Z$/.test(date))continue;
    const at=Date.parse(date);
    if(!Number.isFinite(at)||at>now||at<now-26*60*ECCC_MINUTE||
       new Date(at).toISOString()!==date.replace(/:00Z$/,':00.000Z')||(!minute&&at%3600000!==0))continue;
    const temp=eccReading(p,'air_temp',-65,55),wet=eccReading(p,'wetblb_temp',-65,55);
    const row={
      at,temp,rh:eccReading(p,'rel_hum',0,100),
      wet:temp!=null&&wet!=null&&wet>temp+.5?null:wet,
      // 10-minute mean wind at the precipitation gauge, km/h.
      wind:eccReading(p,'avg_wnd_spd_pcpn_gag_pst10mts',0,300),
      // Mean snow depth over five minutes at Nesters, cm.
      depth:eccReading(p,'avg_snw_dpth_pst5mts',0,1000),
      // Each amount is for the preceding hour in mm. The two independent
      // readings can differ. Neither their sum nor difference measures snow.
      precip:eccReading(p,'pcpn_amt_pst1hr',0,300),
      rain:eccReading(p,'rnfl_amt_pst1hr',0,300)
    };
    if(Object.keys(row).some(k=>k!=='at'&&row[k]!=null)&&!rows.has(at))rows.set(at,row);
  }
  return [...rows.values()].sort((a,b)=>a.at-b.at).slice(minute?-3:-25);
}

const eccCache=new Map();
async function eccDownload(url,now){
  const ctrl=new AbortController();
  const abort=setTimeout(()=>ctrl.abort(),4000);
  try{
    const res=await fetch(url,{method:'GET',credentials:'omit',redirect:'error',
      headers:{Accept:'application/json, application/geo+json'},signal:ctrl.signal});
    if(!res.ok||!/^application\/(?:geo\+)?json(?:;|$)/i.test(res.headers.get('content-type')||'')||
       Number(res.headers.get('content-length'))>200000)return [];
    const data=await res.text();
    if(data.length>200000)return [];
    return eccRows(JSON.parse(data),url===ECCC_MINUTE_URL,now);
  }catch{return []}finally{clearTimeout(abort)}
}
async function eccFetch(url,now){
  let slot=eccCache.get(url);
  if(!slot){slot={rows:[]};eccCache.set(url,slot)}
  if(slot.pending)return slot.pending;
  if(now>=slot.checked&&now<slot.expires)return slot.rows;
  slot.pending=eccDownload(url,now).then(rows=>{
    // Prevent a delayed upstream snapshot from overwriting newer measurements.
    // The caller always rechecks the original observation timestamps.
    const old=slot.rows.at(-1)?.at;
    if(!old||old>now||(rows.length&&rows.at(-1).at>=old))slot.rows=rows;
    slot.checked=now;
    slot.expires=now+(rows.length?ECCC_TTL:30000);
    return slot.rows;
  }).finally(()=>{slot.pending=null});
  return slot.pending;
}

// A recent top-of-hour reading may be used when the minute stream is down.
// Missing hours stay missing, and the current rolling-hour amount overlaps
// hourly precipitation. Do not add it to a series of hourly totals.
export async function eccWeather(now=Date.now()){
  if(!Number.isSafeInteger(now)||now<1609459200000)return null;
  const [hourly,recent]=await Promise.all([eccFetch(ECCC_HOURLY_URL,now),eccFetch(ECCC_MINUTE_URL,now)]);
  const hours=hourly.filter(r=>r.at<=now&&now-r.at<=25*60*ECCC_MINUTE);
  const fresh=recent.filter(r=>r.at<=now&&now-r.at<=15*ECCC_MINUTE).at(-1);
  const hour=hours.at(-1);
  const latest=fresh&&(!hour||fresh.at>=hour.at)?fresh:hour;
  if(!latest||now-latest.at>100*ECCC_MINUTE)return null;
  return {source:'ECCC',name:'Whistler Nesters',elevation:662,
    latest:{...latest},hours:hours.map(r=>({...r}))};
}
