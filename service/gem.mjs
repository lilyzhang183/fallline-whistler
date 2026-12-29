// Fixed resort grid only. Open-Meteo GEM HRDPS West returns hourly model
// estimates, including for past hours. They are not instrument readings.
export const GEM_POINTS = [
  {"id":"nesters","latitude":50.1289,"longitude":-122.9546,"elevation":662},
  {"id":"village","latitude":50.11285,"longitude":-122.95333,"elevation":640},
  {"id":"creek","latitude":50.09367,"longitude":-122.98877,"elevation":670},
  {"id":"olympic","latitude":50.09961,"longitude":-122.95144,"elevation":1020},
  {"id":"red","latitude":50.08567,"longitude":-122.96388,"elevation":1298},
  {"id":"emerald","latitude":50.08418,"longitude":-122.94163,"elevation":1417},
  {"id":"stake","latitude":50.07611,"longitude":-122.94611,"elevation":1650},
  {"id":"round","latitude":50.06973,"longitude":-122.94706,"elevation":1835},
  {"id":"peak","latitude":50.05924,"longitude":-122.95746,"elevation":2180},
  {"id":"harmony","latitude":50.05642,"longitude":-122.94686,"elevation":2105},
  {"id":"symphony","latitude":50.05852,"longitude":-122.91821,"elevation":1529},
  {"id":"flute","latitude":50.04614,"longitude":-122.93959,"elevation":2031},
  {"id":"blackbase","latitude":50.11541,"longitude":-122.9475,"elevation":685},
  {"id":"mid","latitude":50.10713,"longitude":-122.92391,"elevation":1168},
  {"id":"glacier","latitude":50.10639,"longitude":-122.89976,"elevation":1545},
  {"id":"rendez","latitude":50.09606,"longitude":-122.90165,"elevation":1860},
  {"id":"seventh","latitude":50.0917,"longitude":-122.88403,"elevation":2247},
  {"id":"crystal","latitude":50.10763,"longitude":-122.89177,"elevation":1822},
  {"id":"valley","latitude":50.07854,"longitude":-122.89569,"elevation":1657},
  {"id":"ridge","latitude":50.11899,"longitude":-122.90641,"elevation":1288}
];
const GEM_HOUR=3600000;
const GEM_FIELDS=[
  ['temp','temperature_2m','°C',-65,55],
  ['rh','relative_humidity_2m','%',0,100],
  ['wet','wet_bulb_temperature_2m','°C',-80,55],
  ['rain','rain','mm',0,300],
  ['snow','snowfall','cm',0,150],
  ['wind','wind_speed_10m','km/h',0,350],
  ['dir','wind_direction_10m','°',0,360],
  ['gust','wind_gusts_10m','km/h',0,450],
  ['solar','shortwave_radiation','W/m²',0,1600],
  ['cloud','cloud_cover','%',0,100]
];
export const GEM_URL='https://api.open-meteo.com/v1/forecast?'+
  ['latitude','longitude','elevation'].map(k=>k+'='+GEM_POINTS.map(p=>p[k]).join(',')).join('&')+
  '&models=gem_hrdps_west&hourly='+GEM_FIELDS.map(f=>f[1]).join(',')+
  '&timeformat=unixtime&past_hours=24&forecast_hours=1&cell_selection=nearest';

export function gemParse(raw,now){
  if(!Number.isSafeInteger(now)||now<1609459200000||!Array.isArray(raw)||raw.length!==GEM_POINTS.length)return null;
  const end=Math.floor(now/GEM_HOUR)*GEM_HOUR;
  const cells=[];
  for(const [i,p] of GEM_POINTS.entries()){
    const cell=raw[i],lat=cell?.latitude,lon=cell?.longitude;
    // Open-Meteo omits location_id for the first point. The elevation is the
    // requested downscaling height, while lat/lon describe the returned grid.
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||cell.elevation!==p.elevation||
       (cell.location_id??0)!==i||cell.utc_offset_seconds!==0||
       Math.hypot((lat-p.latitude)*111230,(lon-p.longitude)*71565)>1300)return null;
    const h=cell.hourly,u=cell.hourly_units;
    if(!Array.isArray(h?.time)||h.time.length!==25||u?.time!=='unixtime')return null;
    for(const [,key,unit] of GEM_FIELDS){
      if(h[key]==null)continue;
      if(!Array.isArray(h[key])||h[key].length!==25||u[key]!==unit)return null;
    }
    const hours=[];
    for(let j=0;j<25;j++){
      const at=end-(24-j)*GEM_HOUR;
      if(h.time[j]!==at/1000)return null;
      const row={at};
      for(const [name,key,,lo,hi] of GEM_FIELDS){
        const v=h[key]?.[j];
        row[name]=Number.isFinite(v)&&v>=lo&&v<=hi?v:null;
      }
      if(row.temp!=null&&row.wet!=null&&row.wet>row.temp+.5)row.wet=null;
      hours.push(row);
    }
    // An absent optional variable remains null. A location with no current
    // temperature cannot anchor a comparison with this hour's observations.
    if(hours[24].temp===null)return null;
    cells.push({id:p.id,lat,lon,elevation:p.elevation,hours});
  }
  return {source:'HRDPS-West',cells};
}

async function gemLoad(now){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),5500);
  try{
    const res=await fetch(GEM_URL,{method:'GET',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      headers:{Accept:'application/json'},signal:controller.signal});
    if(res.status!==200||!/^application\/json(?:;|$)/i.test(res.headers.get('content-type')||'')||
       Number(res.headers.get('content-length'))>200000)return null;
    const text=await res.text();
    if(text.length>200000)return null;
    return gemParse(JSON.parse(text),now);
  }catch{return null}finally{clearTimeout(timer)}
}

// One in-flight request per window. A delayed reply from the previous hour
// can settle for its caller, but cannot displace the newer cache entry.
let gemSlot;
export async function gemWeather(now=Date.now()){
  if(!Number.isSafeInteger(now)||now<1609459200000)return null;
  if(gemSlot&&now>=gemSlot.start&&now<gemSlot.expires)return gemSlot.pending;
  const rollover=(Math.floor(now/GEM_HOUR)+1)*GEM_HOUR;
  const slot={start:now,expires:Math.min(rollover,now+20*60000)};
  slot.pending=gemLoad(now).then(result=>{
    if(!result)slot.expires=Math.min(rollover,now+2*60000);
    return result;
  });
  gemSlot=slot;
  return slot.pending;
}
