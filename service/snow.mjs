import {eccWeather} from './eccc.mjs';
import {gemWeather} from './gem.mjs';
// Fixed, public data sources only. No credentials, personal data or
// client-selected destinations are accepted by the upstream request.
export const SNOW_SOURCE = 'https://www.whistlerblackcomb.com/the-mountain/mountain-conditions/snow-and-weather-report';
const APP_ORIGIN = 'https://lilyzhang183.github.io';
const MINUTE = 60000, HOUR = MINUTE*60, MAX_BYTES = 6000000;
const finite = (v,lo,hi) => Number.isFinite(v) && v>=lo && v<=hi ? v : null;
const plain = v => typeof v==='string' && /^[A-Za-z0-9.,%+() /'&’–-]{1,90}$/.test(v.trim()) ? v.trim() : null;
const observedAt = (t,now,age) => finite(t,Math.max(1609459200000,now-age),now+5*MINUTE);
function metric(v,max,allowNil=false){
  if(allowNil&&typeof v==='string'&&/^nil$/i.test(v.trim()))return 0;
  if(typeof v==='string' && /^\d{1,4}(?:\.\d{1,2})?$/.test(v.trim()))v=Number(v);
  return finite(v,0,max);
}
// Read JSON assignments as data, without running any scripts on the page.
function jsonValue(html,key){
  const line = html.match(new RegExp('\\bFR\\.'+key+'\\s*=\\s*([^\\n\\r]+)'))?.[1];
  if(!line||line.length>400000)return null;
  try{return JSON.parse(line.trim().replace(/;$/,''))}catch{return null}
}
const months='January February March April May June July August September October November December'.split(' ');
export function snowTime(text,now){
  const m=typeof text==='string'&&/^Updated ([A-Za-z]+) (\d{1,2}), (\d{4}) at (\d{1,2}):(\d{2}) (AM|PM) (PST|PDT|PCT|UTC)$/i.exec(text.trim());
  if(!m)return null;
  const month=months.findIndex(n=>n.toLowerCase()===m[1].toLowerCase());
  const day=+m[2],year=+m[3],hour=+m[4],minute=+m[5];
  if(month<0||day<1||day>new Date(Date.UTC(year,month+1,0)).getUTCDate()||hour<1||hour>12||minute>59)return null;
  const h=hour%12+(m[6].toUpperCase()==='PM'?12:0);
  // Respect the explicit abbreviation on the snow report. The weather
  // forecast separately supplies an ISO timestamp with a numeric offset.
  const offset={PST:8,PDT:7,PCT:7,UTC:0}[m[7].toUpperCase()];
  return observedAt(Date.UTC(year,month,day,h+offset,minute),now,7*24*HOUR);
}
export function parseSnowfall(data,settings,now){
  // WB uses snow widget ID 80 and terrain report ID 19.
  if(!settings||settings.SnowAndWebcamResortId!==80||settings.HideSnowReport!==false)return null;
  const updatedAt=snowTime(data?.LastUpdatedText,now);
  if(!updatedAt)return null;
  const amount=(enabled,key,max)=>enabled===true?metric(data[key]?.Centimeters,max):null;
  const twelve=typeof settings.TwelveHrSnowfallLabel==='string'&&/\b12\s*(?:hours?|hrs?)\b/i.test(settings.TwelveHrSnowfallLabel);
  const values={
    h12:amount(twelve&&settings.Show12Hr,'OvernightSnowfall',400),
    h24:amount(settings.Show24Hr,'TwentyFourHourSnowfall',500),
    h48:amount(settings.Show48Hr,'FortyEightHourSnowfall',750),
    d7:amount(settings.Show7Day,'SevenDaySnowfall',1500),
    base:amount(settings.BaseDepth,'BaseDepth',2000),
    season:amount(settings.ShowTotalSeasonSnowfall,'CurrentSeason',6000)
  };
  return Object.values(values).some(Number.isFinite)?{updatedAt,...values,surface:plain(data.OverallSnowConditions)}:null;
}

const stationNames=new Set(['Whistler Peak','Roundhouse','Pig Alley','Whistler Village']);
export function parseStations(html,now){
  const stations=[],seen=new Set();
  const blocks=html.split(/<div\b[^<>]{0,300}\blive_temperature__station_container\b[^<>]{0,250}>/i,9).slice(1);
  for(const block of blocks){
    const part=block.slice(0,5500);
    const name=part.match(/<div\b[^>]*\blive_temperature__station_name\b[^>]*>\s*([^<]{1,70})</i)?.[1]?.trim();
    if(!stationNames.has(name)||seen.has(name))continue;
    let elevation=null,temp=null,wind=null;
    for(const match of part.matchAll(/<(?:div|span)\b[^>]*\blive_temperature__international_only\b[^>]*>([^<]{1,50})</gi)){
      const text=match[1].trim().replace(/&#176;?|&deg;/gi,'°');
      const m=/^(-?\d{1,4}(?:,\d{3})?(?:\.\d+)?)\s*(°C|m|km\/h)$/i.exec(text);
      if(!m)continue;
      const value=Number(m[1].replace(',',''));
      if(m[2]==='m')elevation=finite(value,500,2600);
      if(m[2]==='°C')temp=finite(value,-65,55);
      if(m[2]==='km/h')wind=finite(value,0,350);
    }
    if(elevation===null||(temp===null&&wind===null))continue;
    // The page can report a negative age. Do not assign a bogus observation
    // time or substitute this request's fetch time in place of the reading.
    const age=part.match(/Updated:\s*(\d+)\s*hrs?\s+(\d+)\s*min\s+ago/i);
    if(age&&(+age[1]>=24||+age[2]>=60))continue;
    const updatedAt=age?now-(Number(age[1])*60+Number(age[2]))*MINUTE:null;
    seen.add(name);
    stations.push({name,elevation,temp,wind,updatedAt});
  }
  return stations;
}

export function parseForecast(feeds,locations,now){
  if(!Array.isArray(feeds)||!Array.isArray(locations))return null;
  const i=locations.findIndex(l=>typeof l?.ElevationText==='string'&&/^Roundhouse\s*\/\s*Rendezvous\b/i.test(l.ElevationText)&&metric(l.ElevationMetric,2600)>=1700);
  if(i<0)return null;
  const forecast=feeds[i],day=forecast?.ForecastData?.[0];
  const iso=forecast?.Date;
  if(!day||typeof iso!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(iso))return null;
  const updatedAt=observedAt(Date.parse(iso),now,36*HOUR);
  const [year,month,date]=iso.slice(0,10).split('-').map(Number);
  if(!updatedAt||new Date(Date.UTC(year,month-1,date)).getUTCDate()!==date||
      typeof day.Date!=='string'||day.Date.slice(0,10)!==iso.slice(0,10))return null;
  const values={elevation:metric(locations[i].ElevationMetric,2600),
    freezing:finite(day.FreezingLevelMetric,0,6500),summary:plain(day.WeatherShortDescription),
    low:finite(day.LowTempMetric,-65,55),high:finite(day.HighTempMetric,-65,55),
    day:metric(day.SnowFallDayMetric,500,true),night:metric(day.SnowFallNightMetric,500,true)};
  if(values.low!==null&&values.high!==null&&values.low>values.high)values.low=values.high=null;
  if([values.freezing,values.low,values.high,values.day,values.night].every(v=>v===null))return null;
  return {updatedAt,...values};
}

export function extractSnow(html,now=Date.now()){
  if(!Number.isSafeInteger(now)||now<1609459200000||typeof html!=='string'||html.length>MAX_BYTES)throw Error('Invalid input');
  const canonical=html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i)?.[1];
  if(canonical!==SNOW_SOURCE&&canonical!==SNOW_SOURCE+'.aspx')throw Error('Wrong report');
  const snow=parseSnowfall(jsonValue(html,'snowReportData'),jsonValue(html,'snowReportSettings'),now);
  const stations=parseStations(html,now);
  const forecast=parseForecast(jsonValue(html,'forecasts'),jsonValue(html,'locations'),now);
  if(!snow&&!stations.length&&!forecast)throw Error('No usable observations or forecast');
  return {resortId:19,fetchedAt:now,snow,stations,forecast};
}

const HEADERS={
  'Content-Type':'application/json; charset=utf-8',
  'Access-Control-Allow-Origin':APP_ORIGIN,
  'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers':'Cache-Control, Pragma',
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
};
let pending, cached;
async function loadResort(){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),11500);
  try{
    const response=await fetch(SNOW_SOURCE,{method:'GET',redirect:'error',credentials:'omit',
      headers:{Accept:'text/html,application/xhtml+xml','Accept-Language':'en-CA,en;q=0.9',
        'User-Agent':'Fallline/1.0 (+https://lilyzhang183.github.io/fallline-whistler/)'},signal:controller.signal});
    if(!response.ok||!response.headers.get('content-type')?.toLowerCase().includes('text/html')||
       Number(response.headers.get('content-length'))>MAX_BYTES)throw Error('Unexpected snow response');
    return extractSnow(await response.text());
  }catch{return null}finally{clearTimeout(timer)}
}
async function loadSnow(){
  // Fetch independently. If the resort is offline, send only weather. Never
  // combine a new weather check with a cached resort snow or grooming report.
  const [resort,nesters,model]=await Promise.all([loadResort(),eccWeather().catch(()=>null),gemWeather().catch(()=>null)]);
  if(!resort&&!nesters&&!model){
    return {body:'{"error":"Resort snow report unavailable"}',status:503,expires:Date.now()+15000};
  }
  const payload=resort||{resortId:19,fetchedAt:Date.now(),snow:null,stations:[],forecast:null};
  if(nesters)payload.nesters=nesters;
  if(model)payload.model=model;
  else payload.tryLocalModel=true;
  return {body:JSON.stringify(payload),status:200,expires:Math.min(Date.now()+(resort?MINUTE:30000),(Math.floor(Date.now()/HOUR)+1)*HOUR)};
}
export async function snow(request){
  const headers=HEADERS;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405,headers});
  if(!cached||cached.expires<=Date.now()){
    if(!pending)pending=loadSnow().finally(()=>{pending=undefined});
    cached=await pending;
  }
  return new Response(request.method==='HEAD'?null:cached.body,{status:cached.status,headers});
}
