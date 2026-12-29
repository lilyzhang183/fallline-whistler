'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {boot,readApp}=require('./browser.cjs');
const app=readApp(process.env.FALLLINE_HTML||require('node:path').join(__dirname,'../index.html'));
function portrait(){
  const h=boot(app);
  Object.assign(h.context,{innerWidth:390,innerHeight:844});
  h.run('phoneMaps.matches=true;explorePanel()');
  return h;
}
test('either portrait control opens the same five maps and keeps the expansion button independent',()=>{
  const h=portrait();
  for(const layer of ['feel','weather','cameras','slopes','trails']){
    h.run("action('mapHome')");
    assert.equal(h.get('mapHome')['aria-expanded'],'true');
    assert.equal(h.document.body.classList.contains('expanded'),false);
    h.run(`action('mapMode','${layer}')`);
    assert.equal(h.run('snowMap.currentLayer()'),layer);
    assert.equal(h.get('mapHome')['aria-expanded'],'false');
  }
  h.run("action('layers','',$('layerStack'))");
  assert.equal(h.run('pickerOpen'),true);
  h.run("action('layers','',$('mapOptions'))");
  assert.equal(h.get('layerbox').hidden,false);
  assert.equal(h.run('pickerOpen'),false);
  h.run("action('layers','',$('layerStack'));action('expandMap')");
  assert.equal(h.get('layerbox').hidden,true);
  assert.equal(h.document.body.classList.contains('expanded'),true);
});
test('Escape, outside tap and rotation dismiss the picker and keep the current map',()=>{
  const h=portrait();
  h.run("action('mapMode','weather');action('mapHome')");
  h.document.dispatchEvent({type:'keydown',key:'Escape',target:h.get('mapHome'),preventDefault(){}});
  assert.equal(h.run('pickerOpen'),false);
  h.run("action('mapHome')");
  h.document.dispatchEvent({type:'pointerdown',target:{closest(){return null}}});
  assert.equal(h.run('pickerOpen'),false);
  h.run("action('mapHome');phoneMaps.matches=false;phoneMaps.dispatchEvent({type:'change'})");
  assert.equal(h.run('pickerOpen'),false);
  assert.equal(h.run('snowMap.currentLayer()'),'weather');
});
test('from another task Map always returns to the mountain before showing choices',()=>{
  const h=portrait();
  for(const task of ["action('guide')","action('tab','plan')","action('tab','day')"]){
    h.run(task+";action('mapHome')");
    assert.equal(h.run('snowMap.guideOpen()'),false);
    assert.equal(h.run('snowMap.currentLayer()'),'trails');
    assert.equal(h.run('pickerOpen'),false);
  }
});
