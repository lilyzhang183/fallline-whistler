// Fallline's read-only adapter for the Whistler Blackcomb terrain report.
// The source is constant. No client URL, credentials, cookies, or GPS values are forwarded.
const SOURCE = 'https://www.whistlerblackcomb.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx';
const APP_ORIGIN = 'https://lilyzhang183.github.io';
const TEMP_MS = 60000;
let pending;
let cached;
const fields = (item, keys) => Object.fromEntries(keys.map(k => [k, item[k]]));
const liftFields = ['Id','Name','Type','Mountain','Status','OpenTime','CloseTime','WaitTimeInMinutes'];
const trailFields = ['Id','Name','Difficulty','IsOpen','IsGroomed'];

export function extractReport(html, now=Date.now()) {
  if (html.length > 6000000) throw Error('Invalid report size');
  // The resort embeds both numeric and text versions. Only accept the text one.
  const feeds = [...html.matchAll(/FR\.TerrainStatusFeed\s*=\s*(\{[\s\S]+?\})\s*;/g)];
  for (const match of feeds.reverse()) {
    const data = JSON.parse(match[1]);
    if (data?.ResortId !== 19 || data.IsSuccessful !== true ||
        !Array.isArray(data.Lifts) || !Array.isArray(data.GroomingAreas) ||
        typeof data.Lifts[0]?.Status !== 'string') continue;
    const time = Date.parse(String(data.Date).replace(/(\.\d{3})\d+/,'$1'));
    if (!Number.isFinite(time) || time > now + 300000 || time < 1609459200000 ||
        !/(Z|[+-]\d{2}:\d{2})$/.test(data.Date)) throw Error('Invalid date');
    const Lifts = data.Lifts.map(lift => fields(lift, liftFields));
    const GroomingAreas = data.GroomingAreas.map(({Id, Name, Trails}) => ({
      Id, Name, Trails: Trails.map(trail => fields(trail, trailFields))
    }));
    const trails = GroomingAreas.flatMap(area => area.Trails);
    const rows = [...Lifts,...trails];
    if (Lifts.length < 25 || trails.length < 200 || rows.length > 2300 ||
        new Set(rows.map(i => i.Id)).size !== rows.length ||
        rows.some(i => !Number.isSafeInteger(i.Id) || !i.Name || typeof i.Name !== 'string') ||
        Lifts.some(i => typeof i.Status !== 'string') ||
        trails.some(i => !('IsOpen' in i) || (i.IsOpen !== null && typeof i.IsOpen !== 'boolean'))) {
      throw Error('Incomplete report');
    }
    return {Date: new Date(time).toISOString(), ResortId: 19, IsSuccessful: true, Lifts, GroomingAreas};
  }
  console.warn('No compatible report', JSON.stringify({size:html.length,fields:feeds.length,
    name: html.includes('TerrainStatusFeed'), extract:html.includes('GroomingAreas'),
    label: (html.match(/<title[^>]*>([^<]{0,140})<\/title>/i)||[])[1], blocked:/access denied|please verify|captcha|blocked|just a moment/i.test(html)}));
  throw Error('No compatible report');
}
async function loadReport() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11500);
  try {
    const response = await fetch(SOURCE, {method:'GET', redirect:'error',
      headers:{Accept:'text/html,application/xhtml+xml', 'Accept-Language':'en-CA,en;q=0.9', 'User-Agent':'Fallline/1.0 (+https://lilyzhang183.github.io/fallline-whistler/)'}, signal:controller.signal});
    if (!response.ok) throw Error('Upstream status ' + response.status);
    const body = JSON.stringify(extractReport(await response.text()));
    cached = {data:body, expires: Date.now() + TEMP_MS};
    return body;
  } finally { clearTimeout(timer); }
}
export async function conditions(request) {
  const headers = {'Content-Type':'application/json; charset=utf-8',
    'Access-Control-Allow-Origin':APP_ORIGIN, 'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers':'Cache-Control, Pragma', 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff'};
  if (request.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (!['GET','HEAD'].includes(request.method)) return new Response(null, {status:405, headers});
  try {
    if (!cached || cached.expires <= Date.now()) {
      // Simultaneous users on one instance share one upstream request.
      if (!pending) pending = loadReport().finally(() => { pending = undefined; });
      await pending;
    }
    return new Response(request.method === 'HEAD' ? null : cached.data, {headers});
  } catch (err) {
    console.warn('Report unavailable', err?.name, String(err?.message).slice(0,90));
    return new Response('{"error":"Resort report unavailable"}',{status:503, headers});
  }
}
