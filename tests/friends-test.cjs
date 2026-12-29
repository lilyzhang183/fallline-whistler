'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {boot,readApp} = require('./browser.cjs');
const app=readApp(require('node:path').join(__dirname,'../index.html'));
const prefs={saved:[4175,4072],runs:[4175],groom:false,downloads:true,planWait:5,planStart:540,difficulty:true,maxGrade:2,pace:.7,goal:'line'};
const acct=()=>({profile:{name:'Snow',key:'mock-user',revision:1,prefs},days:[],friends:[],invite:null});
async function signed(){
  const a=boot(app,{hosted:true});
  const req=a.requests.find(r=>r.url==='/api/account');
  assert.equal(req.init.credentials,'same-origin');
  req.reply(acct());await a.settle();return a;
}
test('the GitHub map does not send private requests or start sharing',()=>{
  const a=boot(app);
  a.run('openCrew()');
  assert.match(a.get('modal').innerHTML,/Open Fallline accounts/);
  assert.equal(a.requests.length,1);
  assert.equal(a.run('sharing.size'),0);
});
test('anonymous visitors see sign-in and do not get a synthetic profile',async()=>{
  const a=boot(app,{hosted:true});
  a.requests.find(r=>r.url==='/api/account').reply({},401);
  await a.settle();a.run('paintCrew()');
  assert.match(a.get('modal').innerHTML,/Sign in with ChatGPT/);
  assert.equal(a.run('crewState.data'),null);
});
test('stored preferences restore and edits send run favorites separately from lifts',async()=>{
  const a=await signed();
  assert.deepEqual(a.expr('profilePrefs()'),prefs);
  a.run('S.saved.add(12130);preferencesChanged()');
  await a.advance(500);
  const r=a.requests.at(-1),body=JSON.parse(r.init.body);
  assert.equal(body.action,'prefs');
  assert.deepEqual(body.prefs.runs,[4175,12130]);
  assert.equal(body.profileKey,'mock-user');
  assert.ok(!a.cache.has('ff-saved'));
  r.reply({revision:2});await a.settle();
  assert.equal(a.run('crewState.dirty'),false);
});
test('the sharing button asks first and losing visibility revokes a session and clears the watch',async()=>{
  const a=await signed();
  a.run("crewState.data.friends.push({id:'buddy',approved:true,name:'Pine'});globalThis.cleared=false;navigator.geolocation={watchPosition(){return 21},clearWatch(w){cleared=w===21}}");
  await a.run("crewAction('ask','buddy')");
  assert.match(a.get('modal').innerHTML,/Start sharing for 1 hour/);
  assert.equal(a.run('sharing.size'),0);
  a.run("sharing.set('buddy',{until:Date.now()+3600000,session:'sample',sent:0});watchFriends();updateCrewButton()");
  assert.equal(a.get('sharingNow').hidden,false);
  a.visibility(true);
  const stop=JSON.parse(a.requests.at(-1).init.body);
  assert.equal(stop.action,'stop');
  assert.equal(stop.id,'buddy');
  assert.equal(a.run('sharing.size'),0);
  assert.equal(a.run('cleared'),true);
  assert.equal(a.get('sharingNow').hidden,true);
});
test('live pins expire and imported days only offer aggregate statistics',async()=>{
  const a=await signed();
  a.run("globalThis.friend={name:'Pine',approved:true,id:'buddy',point:{lat:50.07,lon:-122.95,expires:Date.now()+500}};crewState.data.friends.push(friend);draw()");
  assert.ok(a.run("pins.some(p=>p.id==='friend:buddy')"));
  await a.advance(1100);a.run("draw()");
  assert.equal(a.run("friend.point"),null);
  a.run("activityData(sampleTrack())");
  assert.equal(a.run("currentDay()"),null);
  a.run("track.source='import'");
  const summary=a.expr("currentDay()");
  assert.deepEqual(Object.keys(summary.metrics).sort(),['avg','best','down','m','runs','seconds','t']);
  assert.ok(summary.metrics.m>0);
});
