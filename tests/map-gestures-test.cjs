'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {boot,readApp}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' is not close to '+b);

function phone(){
  const h=boot(app);
  const map=h.get('canvas'),slopes=h.get('sCanvas'),pins=h.get('wxPins');
  Object.assign(h.context,{innerWidth:390,innerHeight:844});
  // Place the map away from the window origin, as on a split screen.
  const left=33,top=51,width=390,height=420;
  for(const surface of [map,slopes]){
    surface.getBoundingClientRect=()=>({left,top,width,height});
    surface.setPointerCapture=()=>{};
  }
  Object.assign(h.get('sViewport'),{clientWidth:width,clientHeight:height});
  h.run('Object.assign(view,{w:390,h:420,x:0,y:-200,z:.12,base:.04})');
  function pointer(surface,type,id,x,y,extra={}){
    surface['on'+type]({type,currentTarget:surface,target:surface,button:0,pointerType:'touch',pointerId:id,clientX:x+left,clientY:y+top,...extra});
  }
  function gesture(surface,type,x,y,extra={}){
    let prevented=false;
    surface.dispatchEvent({type,clientX:x+left,clientY:y+top,deltaX:0,deltaY:0,preventDefault(){prevented=true},...extra});
    return prevented;
  }
  return {...h,map,slopes,pins,pointer,gesture,camera:()=>h.expr('[view.x,view.y,view.z]')};
}

test('a moving pinch anchors terrain and releasing either finger continues a pan without selecting a run',()=>{
  for(const lifted of [1,2]){
    const h=phone(),send=(...args)=>h.pointer(h.map,...args);
    send('pointerdown',1,120,180);send('pointerdown',2,220,180);
    const before=h.expr('world(170,180)');
    send('pointermove',1,95,200);send('pointermove',2,295,200);
    const after=h.expr('world(195,200)');
    near(h.camera()[2],.24);near(before[0],after[0]);near(before[1],after[1]);
    const [x,y]=h.camera(),other=lifted===1?295:95;
    send('pointerup',lifted,lifted===1?95:295,200);
    send('lostpointercapture',lifted,0,0);
    send('pointermove',3-lifted,other+24,188);
    send('pointerup',3-lifted,other+24,188);
    near(h.camera()[0],x-100);near(h.camera()[1],y+50);
    assert.equal(h.run('terrainInput.busy()||slopes.active()||!!S.selected'),false);
  }
});

test('panning, losing capture, changing fingers and resuming the app leave no phantom pinch',()=>{
  const h=phone(),send=(...args)=>h.pointer(h.map,...args);
  send('pointerdown',1,90,130);send('pointermove',1,102,154);
  near(h.camera()[0],-100);near(h.camera()[1],-400);
  send('pointerdown',2,202,154);send('pointerdown',3,302,154);
  send('pointercancel',1,102,154);send('pointermove',3,302,154);
  near(h.camera()[2],.12);
  send('lostpointercapture',2,202,154);send('pointermove',3,314,154);
  near(h.camera()[0],-200);
  h.visibility(true);h.visibility(false);
  assert.equal(h.run('terrainInput.busy()'),false);
  send('pointerdown',4,150,150);send('pointermove',4,126,150);send('pointerup',4,126,150);
  near(h.camera()[0],0);near(h.camera()[2],.12);
});

test('weather, camera and snow pins accept taps and keyboard clicks, and a drag over a pin stays on the map',()=>{
  const h=phone(),pin={closest:()=>pin,setPointerCapture(){}};
  const click=detail=>{
    let stopped=false;
    h.pins.dispatchEvent({type:'click',detail,preventDefault(){},stopPropagation(){stopped=true}});
    return stopped;
  };
  h.pointer(h.pins,'pointerdown',1,120,150,{target:pin});
  h.pointer(h.pins,'pointerup',1,121,150,{target:pin});
  assert.equal(click(1),false);
  h.pointer(h.pins,'pointerdown',9,155,155,{target:pin});
  h.document.dispatchEvent({type:'lostpointercapture',target:h.document,pointerId:9});
  assert.equal(h.run('terrainInput.busy()'),false);
  h.pointer(h.pins,'pointerdown',2,180,180,{target:pin});
  h.pointer(h.pins,'pointermove',2,192,180,{target:pin});
  near(h.camera()[0],-100);
  h.map.hasPointerCapture=()=>true;
  h.pointer(h.pins,'lostpointercapture',2,192,180,{target:pin});
  h.pointer(h.map,'pointerdown',3,292,180);
  h.pointer(h.map,'pointermove',3,342,180);
  near(h.camera()[2],.18);
  h.pointer(h.map,'pointerup',2,192,180);h.pointer(h.map,'pointerup',3,342,180);
  assert.equal(click(1),true);assert.equal(click(0),false);
  assert.equal(h.run('slopes.active()||!!S.selected'),false);
});

test('wheel and Safari pinch use map-local coordinates and leave scrolling in sheets alone',()=>{
  const h=phone(),anchor=h.expr('world(155,163)');
  assert.equal(h.gesture(h.pins,'wheel',155,163,{deltaY:-3,deltaMode:1}),true);
  const z=h.camera()[2];assert.ok(z>.12);
  h.gesture(h.map,'gesturestart',155,163,{scale:1});
  h.gesture(h.map,'gesturechange',155,163,{scale:1.3});
  h.gesture(h.map,'gesturechange',155,163,{scale:1.8});
  h.gesture(h.map,'gestureend',155,163,{scale:1.8});
  near(h.camera()[2],z*1.8);
  const after=h.expr('world(155,163)');near(anchor[0],after[0]);near(anchor[1],after[1]);
  const x=h.camera()[0];
  h.gesture(h.map,'wheel',155,163,{deltaX:18});
  near(h.camera()[0],x+18/(z*1.8));
  for(const id of ['list','wxPanel','guide','slopePanel','modal']){
    assert.equal(h.gesture(h.get(id),'wheel',90,80,{deltaY:30}),false);
    assert.equal(h.gesture(h.get(id),'gesturestart',90,80,{scale:1}),false);
  }
});

test('touch pointer pinch wins over duplicate Safari events and zoom never exceeds map limits',()=>{
  const h=phone(),send=(...args)=>h.pointer(h.map,...args);
  send('pointerdown',1,145,210);send('pointerdown',2,245,210);
  h.gesture(h.map,'gesturestart',195,210,{scale:1});
  send('pointermove',1,95,210);send('pointermove',2,295,210);
  h.gesture(h.map,'gesturechange',195,210,{scale:2});
  h.gesture(h.map,'gestureend',195,210,{scale:2});
  send('pointerup',1,95,210);send('pointerup',2,295,210);
  near(h.camera()[2],.24);
  for(const direction of [-1,1]){
    for(let i=0;i<20;i++)h.gesture(h.map,'wheel',195,210,{deltaY:direction*150,ctrlKey:true});
    near(h.camera()[2],direction<0 ? .04*13 : 420/12000);
  }
});

test('Slopes supports a pinch, a continuing one-finger pan and a fresh tap to inspect',()=>{
  const h=phone(),send=(...args)=>h.pointer(h.slopes,...args);
  h.run('slopes.open(ground.sample(0,-200));action("slopeClear")');
  send('pointerdown',1,145,210);send('pointerdown',2,245,210);
  send('pointermove',1,95,210);send('pointermove',2,295,210);
  send('pointerup',1,95,210);send('pointermove',2,317,210);send('pointerup',2,317,210);
  near(h.run('slopes.selectedPoint().x'),-50);
  assert.equal(h.run('slopes.pinned()'),null);
  h.gesture(h.slopes,'gesturestart',195,210,{scale:1});
  h.gesture(h.slopes,'gesturechange',195,210,{scale:2});
  h.gesture(h.slopes,'gestureend',195,210,{scale:2});
  send('pointerdown',3,239,210);send('pointerup',3,239,210);
  near(h.run('slopes.pinned().x'),0);
});
