'use strict';
// Execute the actual self-contained client in a new VM. Simulate the clock,
// browser events, storage and pending network requests. Painting is unnecessary.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const settle = () => new Promise(resolve => setImmediate(resolve));
function events() {
  const listeners = new Map();
  return {
    addEventListener(k, fn) {
      if (!listeners.has(k)) listeners.set(k, new Set());
      listeners.get(k).add(fn);
    },
    removeEventListener(k, fn) { listeners.get(k)?.delete(fn); },
    dispatchEvent(e) { for (const fn of listeners.get(e.type) || []) fn(e); }
  };
}
function graphics() {
  const noPaint = () => {};
  // Visibility changes also tell the map to redraw, with no pixels needed here.
  return new Proxy({measureText: t => ({width: 7 * String(t).length})},
    {get(target, key) { return key in target ? target[key] : noPaint; }});
}
function element(id) {
  const classes = new Set();
  return Object.assign(events(), {
    id, hidden: true, open: false, innerHTML: '', textContent: '', scrollTop: 0,
    lastElementChild: {}, style: {}, dataset: {}, value: '', clientWidth: 1000, clientHeight: 700,
    setAttribute(k, v) { this[k] = String(v); },
    classList: {
      add: k => classes.add(k), remove: k => classes.delete(k), contains: k => classes.has(k),
      toggle(k, on = !classes.has(k)) { if (on) classes.add(k); else classes.delete(k); return on; }
    },
    close() { if (this.open) { this.open = false; this.dispatchEvent({type:'close'}); } }, showModal() { this.open = true; },
    getBoundingClientRect: () => ({left: 0, top: 0, width: 1000, height: 700}),
    getContext: graphics, querySelector: () => null, querySelectorAll: () => [],
    focus() {}, scrollIntoView() {}, blur() {}, click() {}
  });
}
function readApp(path) {
  const html = fs.readFileSync(path, 'utf8');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  assert(scripts.length, 'Missing embedded client');
  const script = new vm.Script(scripts.join('\n'), {filename: path});
  const snapshot = JSON.parse(html.match(/const SNAPSHOT=(.*?);\n/)[1]);
  return {script, snapshot};
}

function boot(app, {cache = new Map(), now = app.snapshot.time + 20*3600000, hash = '', local = false, hidden = false, hosted = false} = {}) {
  const clock = {now}, timers = new Map(), requests = [], elements = new Map();
  let seq = 0;
  const addTimer = (fn, delay = 0, repeat = false) => {
    const id = ++seq;
    timers.set(id, {fn, due: clock.now + delay, every: repeat ? Math.max(1, delay) : 0});
    return id;
  };
  const get = id => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const document = Object.assign(events(), {
    hidden, visibilityState: hidden ? 'hidden' : 'visible', readyState: 'complete', activeElement: null,
    body: get('body'), documentElement: get('html'), getElementById: get, createElement: element,
    querySelector: () => null, querySelectorAll: () => []
  });
  const fetch = (url, init = {}) => new Promise((resolve,reject) => {
    const req = {url: String(url), init, done: false,
      fail(reason = new TypeError('Offline test')) { req.done = true; reject(reason); },
      reply(data, status = 200) {
        req.done = true;
        const text = typeof data === 'string' ? data : JSON.stringify(data);
        resolve({ok: status >= 200 && status < 300, status, url: String(url),
          headers: new Headers({'Content-Type': 'application/json'}),
          text: async () => text, json: async () => JSON.parse(text)});
      }
    };
    requests.push(req);
    init.signal?.addEventListener('abort', () => req.fail(new DOMException('Timed out', 'AbortError')), {once: true});
  });
  const context = vm.createContext(Object.assign(events(), {
    document, navigator: {maxTouchPoints: 0, onLine: true}, devicePixelRatio: 1, innerWidth: 1250, innerHeight: 800,
    location: new URL((local ? 'file:///Fallline.html' : hosted ? 'https://fallline-whistler.cleverbarge9.chatgpt.site/' : 'https://test.invalid/Fallline/') + hash),
    localStorage: {
      getItem: k => cache.get(k) ?? null, removeItem: k => cache.delete(k),
      setItem: (k, v) => cache.set(k, String(v))
    },
    fetch, URL, AbortController, atob, btoa, console, performance,
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [clock.now])); }
      static now() { return clock.now; }
    },
    Image: class {}, Path2D: class {}, ResizeObserver: class { observe() {} },
    matchMedia: () => ({matches:false, ...events()}),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    setInterval: (fn, t) => addTimer(fn, t, true), setTimeout: addTimer,
    clearInterval: id => timers.delete(id), clearTimeout: id => timers.delete(id)
  }));
  context.window = context;
  context.self = context;
  const run = js => vm.runInContext(js, context);
  const expr = js => JSON.parse(run('JSON.stringify(' + js + ')'));
  app.script.runInContext(context, {timeout: 10000});
  const advance = async delta => {
    const until = clock.now + delta;
    for (let i = 0; i < 10000; i++) {
      const hit = [...timers].sort((a,b) => a[1].due - b[1].due)[0];
      if (!hit || hit[1].due > until) {
        clock.now = until;
        await settle();
        return;
      }
      const [id,timer] = hit;
      clock.now = Math.max(clock.now, timer.due);
      if (timer.every) timer.due += timer.every;
      else timers.delete(id);
      timer.fn();
      await Promise.resolve();
    }
    throw new Error('Runaway timer in test');
  };
  const visibility = hidden => {
    document.hidden = hidden;
    document.visibilityState = hidden ? 'hidden' : 'visible';
    document.dispatchEvent({type:'visibilitychange'});
  };
  const connectivity = online => {
    context.navigator.onLine = online;
    context.dispatchEvent({type:online ? 'online' : 'offline'});
  };
  return {context, run, expr, clock, requests, cache, get, document, advance, settle, visibility, connectivity};
}
module.exports = { readApp, boot };
