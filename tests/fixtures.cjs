'use strict';
// Stable, synthetic feed responses built from the daytime snapshot already in
// the HTML. No fetches, no user storage and no production API keys.
const grades = ['Green', 'Blue', 'Black', 'DoubleBlack', 'TerrainPark'];
const zones = {
  "Excalibur / Blackcomb Gondola - Lower": 297,
  "Excelerator / Catskinner / Blackcomb Gondola - Upper": 292,
  "Jersey Cream": 301,
  "Crystal Ridge": 295,
  "7th Heaven": 290,
  "Glacier / Showcase": 299,
  "Learning Areas": 293,
  "Fitzsimmons / Whistler Village Gondola - Lower": 304,
  "Emerald / Garbanzo / Village Gondola - Upper": 296,
  "Big Red / Garbanzo / Village Gondola - Upper": 291,
  "Creekside": 294,
  "Harmony": 300,
  "Peak / T-bar": 302,
  "Symphony": 303
};
function feed(snapshot, timestamp, edits = {}) {
  const lifts = [], groups = new Map();
  for (const row of snapshot.items) {
    if (edits[row.id] === null) continue;
    if (row.lift) {
      lifts.push({
        Id: row.id, Name: row.n, Mountain: row.m, Type: row.type, Status: row.status,
        OpenTime: row.from, CloseTime: row.to, WaitTimeInMinutes: row.wait,
        ...edits[row.id]
      });
    } else {
      if (!groups.has(row.zone)) groups.set(row.zone, {
        Id: zones[row.zone],
        Name: row.zone, Trails: []
      });
      groups.get(row.zone).Trails.push({
        Id: row.id, Name: row.n, Difficulty: grades[row.g] || 'Unknown',
        IsOpen: row.open, IsGroomed: row.groom, ...edits[row.id]
      });
    }
  }
  return { ResortId: 19, IsSuccessful: true, Date: new Date(timestamp).toISOString(),
    Lifts: lifts, GroomingAreas: [...groups.values()] };
}

function invalidResponses(snapshot, now) {
  const valid = feed(snapshot, now);
  const trails = valid.GroomingAreas.flatMap(area => area.Trails);
  return [
    ['wrong resort', { ...valid, ResortId: 42 }],
    ['unsuccessful upstream', { ...valid, IsSuccessful: false }],
    ['missing UTC offset', { ...valid, Date: valid.Date.slice(0, -1) }],
    ['numeric lift status', feed(snapshot,now,{4080:{Status:2}})],
    ['string trail flag', feed(snapshot,now,{4175:{IsOpen:'true'}})],
    ['unparseable timestamp', { ...valid, Date: 'not a date' }],
    ['over five minutes ahead', feed(snapshot, now + 300001)],
    ['partial lift list', { ...valid, Lifts: valid.Lifts.slice(0, 24) }],
    ['partial trail list', { ...valid, GroomingAreas: [{ ...valid.GroomingAreas[0], Trails: trails.slice(0, 199) }] }],
    ['duplicate identifier', { ...valid, Lifts: [...valid.Lifts, valid.Lifts[0]] }],
    ['absent fields', {}],
    ['damaged JSON', '{"Lifts":'],
    ['maintenance HTML', '<!DOCTYPE html><title>Temporarily unavailable</title>']
  ];
}
module.exports = { feed, invalidResponses };
