'use strict';
// Offline web-only tests. The VM intercepts account traffic, downloads and share sheets.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readApp,boot}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const modal=h=>h.get('modal').innerHTML;
const account=h=>h.requests.find(r=>!r.done&&r.url==='/api/account');
const act=(h,name,id='')=>h.run(`crewAction(${JSON.stringify(name)},${JSON.stringify(id)})`);
const feedback=(h,action)=>act(h,'feedback',action);

function member(h){
  return {profile:{key:'private-key',name:'Private Name',prefs:h.expr('profilePrefs()'),revision:1},
    friends:[
      {id:'active',approved:true,name:'Mountain & Pine',favorites:true,until:h.clock.now+3600000},
      {id:'other',approved:true,name:'Incoming',favorites:false,until:0,runs:[4175],
       point:{at:h.clock.now,expires:h.clock.now+80000,lat:50.0777,lon:-122.9333}},
      {id:'pending',approved:false,name:'Pending',received:true}],
    days:[{id:'private-day',seconds:600,down:500,runs:1,avg:8,best:33,m:2800,t:h.clock.now}],invite:null};
}
async function signed(){
  const h=boot(app,{hosted:true});
  account(h).reply(member(h));
  await h.settle();
  // The harness does not parse modal HTML into child elements.
  h.document.querySelector=sel=>sel==='#crewView'&&h.get('modal').open?h.get('crewView'):null;
  await act(h,'tab','account');
  return h;
}
async function composer(h){
  await act(h,'tab','privacy');
  assert.match(modal(h),/data-v="feedback"/);
  await act(h,'tab','feedback');
  const toggle=modal(h).match(/<input[^>]+id="feedbackTraining"[^>]*>/)?.[0];
  assert.ok(toggle&&!/\bchecked\b/.test(toggle));
  h.run('globalThis.exportsForTest=[];saveText=(name,text,type)=>exportsForTest.push({name,text,type})');
}

test('GitHub, signed-out and unregistered users can review feedback without an account request',async()=>{
  for(const hosted of [false,401,200]){
    const h=boot(app,{hosted:!!hosted});
    if(hosted){account(h).reply({profile:null},hosted);await h.settle()}
    const before=h.requests.length;
    await act(h,'tab','account');
    assert.match(modal(h),hosted===401?/Sign in to Fallline/:hosted===200?/Create profile/:/Open Fallline accounts/);
    assert.match(modal(h),/data-v="privacy"/);
    await composer(h);
    h.get('feedbackText').value='  ';
    await feedback(h,'preview');
    assert.ok(h.get('feedbackStatus').textContent);
    h.get('feedbackText').value='Keep the map center when switching layers.';
    await feedback(h,'preview');
    assert.equal(JSON.parse(h.get('feedbackPreview').textContent).allowTraining,false);
    assert.equal(h.requests.length,before);
    assert.equal(h.run('exportsForTest.length'),0);
  }
});

test('feedback contains only reviewed fields and training permission resets after every export',async()=>{
  const h=await signed();
  const shared=[];
  h.context.navigator.share=async file=>{shared.push({...file})};
  const before=h.requests.length,storage=[...h.cache];
  await composer(h);
  const input=h.get('feedbackText'),consent=h.get('feedbackTraining');
  const message='Bigger lift labels <b>please</b>.';
  input.value=message;
  await feedback(h,'download');
  assert.equal(h.run('exportsForTest.length'),0);
  await feedback(h,'preview');
  const preview=h.get('feedbackPreview').textContent;
  assert.deepEqual(JSON.parse(preview),{feedback:message,allowTraining:false});
  assert.equal(h.get('feedbackPreview').innerHTML,'');
  await feedback(h,'download');
  assert.deepEqual(h.expr('exportsForTest'),[{name:'Fallline-feedback.json',text:preview,type:'application/json'}]);
  assert.equal(shared.length,0);
  consent.checked=true;
  await feedback(h,'preview');
  const optedIn=h.get('feedbackPreview').textContent;
  assert.deepEqual(JSON.parse(optedIn),{feedback:message,allowTraining:true});
  await feedback(h,'share');
  assert.deepEqual(shared,[{text:optedIn}]);
  assert.equal(consent.checked,false);
  await feedback(h,'share');
  assert.equal(shared.length,1);
  await feedback(h,'preview');
  assert.equal(h.get('feedbackPreview').textContent,preview);
  assert.equal(h.requests.length,before);
  assert.deepEqual([...h.cache],storage);
});

test('editing, canceling a share and closing the dialog cannot leave reusable consent',async()=>{
  const h=boot(app);
  let shares=0;
  h.context.navigator.share=async()=>{shares++;throw new DOMException('Canceled','AbortError')};
  await composer(h);
  const input=h.get('feedbackText'),consent=h.get('feedbackTraining');
  input.value='Improve camera loading';
  consent.checked=true;
  await feedback(h,'preview');
  input.value='Edited after review';
  await feedback(h,'share');
  assert.equal(shares,0);
  await feedback(h,'edit');
  assert.equal(consent.checked,false);
  consent.checked=true;
  await feedback(h,'preview');
  await feedback(h,'share');
  assert.equal(shares,1);
  assert.equal(consent.checked,false);
  assert.match(h.get('feedbackStatus').textContent,/cancel/i);
  consent.checked=true;
  await feedback(h,'preview');
  h.get('modal').close();
  assert.equal(consent.checked,false);
  assert.equal(input.value,'');
  assert.equal(h.get('feedbackPreview').textContent,'');
});

test('privacy shows only outgoing approvals and revokes them using existing account operations',async()=>{
  const h=await signed(),data=member(h);
  const before=h.requests.length;
  await act(h,'tab','privacy');
  assert.match(modal(h),/Mountain &amp; Pine/);
  assert.doesNotMatch(modal(h),/Incoming|Pending|50\.0777|private-key/);
  assert.equal(h.requests.length,before);
  for(const name of ['stop','private']){
    const operation=act(h,name,'active');
    const req=account(h);
    const body=JSON.parse(req.init.body);
    assert.deepEqual(body,{id:'active',profileKey:'private-key',
      ...(name==='stop'?{action:'stop'}:{action:'favorites',on:false})});
    if(name==='stop')data.friends[0].until=0;
    else data.friends[0].favorites=false;
    req.reply(data);
    await operation;
    assert.equal(h.run('crewState.screen'),'privacy');
    assert.ok(!modal(h).includes('data-action="crew-'+name+'"'));
  }
  assert.doesNotMatch(modal(h),/Mountain &amp; Pine/);
  assert.equal(h.run('sharing.size'),0);
  assert.equal(h.requests.length,before+2);
});

test('account navigation keeps friend, private day and profile actions and requires deletion confirmation',async()=>{
  const h=await signed();
  const before=h.requests.length;
  for(const tab of ['friends','days','profile','privacy'])assert.ok(modal(h).includes('data-v="'+tab+'"'));
  await act(h,'tab','friends');
  assert.match(modal(h),/crew-invite/);
  await act(h,'tab','days');
  assert.match(modal(h),/crew-removeDay/);
  await act(h,'tab','profile');
  assert.match(modal(h),/crew-rename/);
  assert.match(modal(h),/data-action="crew-logout"/);
  await act(h,'tab','privacy');
  assert.match(modal(h),/crew-confirmDelete/);
  assert.doesNotMatch(modal(h),/crew-deleteAccount/);
  await act(h,'confirmDelete');
  assert.match(modal(h),/crew-deleteAccount/);
  assert.equal(h.requests.length,before);
});

test('the device dot, friend location permissions and saved run permissions remain separate',async()=>{
  const h=await signed(),data=member(h);
  h.run("selfGPS.on=true;sharing.set('active',{until:Date.now()+60000,session:'share-session'})");
  await act(h,'tab','privacy');
  assert.match(modal(h),/crew-locateOff/);
  const before=h.requests.length;
  await act(h,'locateOff');
  assert.equal(h.run('selfGPS.on'),false);
  assert.equal(h.run('sharing.size'),1);
  assert.equal(h.requests.length,before);
  const pending=act(h,'stopAll');
  assert.equal(h.run('sharing.size'),0);
  const req=account(h);
  assert.deepEqual(JSON.parse(req.init.body),{action:'stopAll',profileKey:'private-key'});
  data.friends[0].until=0;
  req.reply(data);
  await pending;
  assert.match(modal(h),/crew-private/);
  assert.doesNotMatch(modal(h),/crew-stopAll/);
});
