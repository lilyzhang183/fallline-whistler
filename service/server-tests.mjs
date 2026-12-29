// node --test server-tests.mjs (Node 24+, no network, accounts or credentials)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { accountAPI } from './social.mjs';

const schema = readFileSync(new URL('./0000_skiers.sql', import.meta.url), 'utf8');

// Execute the production SQL against a disposable database per test. D1 batches
// are transactional and return separate results for each statement.
function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(schema);
  db.exec(readFileSync(new URL('./0001_auth.sql',import.meta.url),'utf8'));
  function statement(sql, values = []) {
    const stmt = db.prepare(sql);
    const execute = () => {
      if (stmt.columns().length) {
        const results = stmt.all(...values).map(row => ({ ...row }));
        return { results, meta: { changes: 0 } };
      }
      const { changes } = stmt.run(...values);
      return { results: [], meta: { changes } };
    };
    return {
      bind(...args) { return statement(sql, args); },
      async first(column) {
        const row = stmt.get(...values);
        return row ? (column == null ? { ...row } : row[column]) : null;
      },
      async run() { return execute(); },
      async all() { return execute(); },
      execute
    };
  }
  return {
    prepare: sql => statement(sql),
    async batch(queries) {
      db.exec('BEGIN');
      try {
        const rows = queries.map(q => q.execute());
        db.exec('COMMIT');
        return rows;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  };
}

const origin = 'https://ski.test';
const accounts = ['Alpine', 'Cedar', 'Maple'];
const [a, b, c] = accounts;
const prefs = { saved: [4072, 4175], runs: [4175], maxGrade: 1, goal: 'fast', pace: 1, planWait: 5, planStart: 540 };
const defaults = { groom:false, downloads:true, difficulty:false };
const dayID = '754f8ee1-dd64-4ce7-87d0-33e577a5373e';
const sample = { lat: 50.0698, lon: -122.9462 };

function fixture(t) {
  const env = { DB: database(t) };
  let clock = Date.UTC(2026, 11, 28, 19);
  t.mock.method(Date, 'now', () => clock);
  const tick = ms => { clock += ms; };
  const metrics = { t: clock, m: 2543, avg: 18, best: 32, seconds: 514, down: 421, runs: 2 };
  async function request(who, data, changes = {}) {
    const headers = new Headers({ origin, 'X-Fallline': '1', 'Content-Type': 'application/json' });
    if (who) {
      headers.set('oai-authenticated-user-id', 'synthetic-account-' + who);
      headers.set('oai-authenticated-user-email', who.toLowerCase() + '@example.invalid');
    }
    for (const [key, value] of Object.entries(changes)) {
      if (value == null) headers.delete(key);
      else headers.set(key, value);
    }
    const req = new Request(origin + '/api/account', {
      headers, method: data ? 'POST' : 'GET', body: data && JSON.stringify(data)
    });
    // The domain service receives a separately verified principal from the gateway.
    const principal = headers.has('oai-authenticated-user-email') ? headers.get('oai-authenticated-user-id') : null;
    const res = await accountAPI(req, env, principal);
    const text = await res.text();
    assert(res.status < 500, data?.action + ' internal error ' + text);
    assert.match(res.headers.get('cache-control') || '', /no-store/i);
    assert.equal(res.headers.get('access-control-allow-origin'),null);
    assert.equal(res.headers.get('cross-origin-resource-policy'),'same-origin');
    assert.doesNotMatch(text, /@example\.invalid|synthetic-account-/i, 'No identity headers in response');
    return { status: res.status, ok: res.ok, body: text ? JSON.parse(text) : null };
  }
  async function success(who, data) {
    const res = await request(who, data);
    assert(res.ok, [who, data?.action || 'GET', res.status, JSON.stringify(res.body)].join(' '));
    return res.body;
  }
  const state = who => success(who);
  const post = (who, action, fields = {}) => success(who, { action, ...fields });
  async function register(...users) {
    for (const nick of users) {
      const settings = nick === a ? prefs : { ...prefs, saved: [4215], runs: [4215] };
      await post(nick, 'register', { nick, prefs: settings });
    }
  }
  async function invite(host) {
    await post(host, 'invite');
    const { invite } = await state(host);
    assert(invite?.code && invite.until > Date.now());
    return invite;
  }
  async function pending(host, guest) {
    const { code } = await invite(host);
    await post(guest, 'request', { code });
    const link = await friend(host, guest);
    assert.equal(link.approved, false);
    assert.equal(link.received, true);
    assert.equal((await friend(guest, host)).received, false);
    return link.id;
  }
  async function connect(host, guest) {
    const id = await pending(host, guest);
    await post(host, 'approve', { id });
    for (const [me, other] of [[host, guest], [guest, host]]) {
      const link = await friend(me, other);
      assert.equal(link.id, id);
      assert.equal(link.approved, true);
    }
    return id;
  }
  async function friend(me, other) {
    const links = (await state(me)).friends.filter(link => link.name === other);
    assert.equal(links.length, 1, me + ' should have one link to ' + other);
    const [link] = links;
    const allowed = ['id', 'name', 'received', 'approved', 'favorites', 'until', 'runs', 'point'];
    assert.deepEqual(Object.keys(link).filter(k => !allowed.includes(k)), [], 'No private fields on a friendship');
    if(link.point)assert.deepEqual(Object.keys(link.point).sort(),['at','expires','lat','lon']);
    return link;
  }
  async function start(owner, id) {
    const share = await post(owner, 'start', { id });
    assert(share.session && share.until > Date.now());
    return share;
  }
  function fix(id, session, point = sample) {
    return { id, session, ...point, at: Date.now() };
  }
  return { env, request, state, post, tick, register, pending, connect, friend, invite, start, fix, metrics };
}

function privateLink(link) {
  assert(!link.point, 'No point before explicit location sharing');
  assert(!link.runs?.length, 'No runs before explicit favorites sharing');
  assert(!link.favorites, 'Favorites sharing is off by default');
}

test('identity and same-origin POST protection apply before account changes', async t => {
  const h = fixture(t);
  assert.equal((await h.request(null)).status, 401);
  assert.equal((await h.request(null, { action:'register', nick:a, prefs })).status, 401);
  for(const field of ['oai-authenticated-user-id','oai-authenticated-user-email']){
    assert.equal((await h.request(a,undefined,{[field]:null})).status,401);
  }
  assert.equal((await h.request(a,undefined,{'X-Fallline':null})).status,403);
  assert.deepEqual(await h.state(a), { profile:null });
  await h.register(a);
  for (const headers of [
    { origin:'https://other.test' }, { origin:'null' }, { origin:null },
    { 'X-Fallline':null }, { 'X-Fallline':'0' }, { 'Content-Type':'text/plain' }
  ]) {
    const res = await h.request(a, {action:'deleteAccount'}, headers);
    assert.equal(res.status,403,JSON.stringify(headers));
    assert.equal((await h.state(a)).profile.name, a);
  }
});

test('requester cannot approve a pending link or start sharing before both skiers agree', async t => {
  const h = fixture(t);
  await h.register(a, b, c);
  const id = await h.pending(a, b);
  for (const who of [b,c]) assert.equal((await h.request(who, { action:'approve', id })).status,404);
  for (const [me, other] of [[a,b],[b,a]]) {
    for(const data of [{action:'start',id},{action:'favorites',id,on:true},{action:'stop',id},
      {action:'point',...h.fix(id,'synthetic-session')}]){
      assert.equal((await h.request(me, data)).status,403);
    }
    const link = await h.friend(me,other);
    assert.equal(link.approved,false);
    privateLink(link);
  }
  await h.post(a,'approve',{id});
  for (const [me, other] of [[a,b],[b,a]]) {
    const link = await h.friend(me,other);
    assert(link.approved);
    privateLink(link);
  }
  assert.deepEqual((await h.state(c)).friends,[]);
});

test('private preferences and daily stats are scoped by account, including colliding day IDs', async t => {
  const h = fixture(t);
  await h.register(a,b);
  await h.post(a,'day',{id:dayID,metrics:h.metrics});
  await h.connect(a,b);
  const mine = await h.state(a);
  assert.deepEqual(mine.profile.prefs,{...defaults,...prefs});
  assert.equal(mine.days.length,1);
  assert.equal(mine.days[0].id,dayID);
  assert.equal(mine.days[0].m,h.metrics.m);
  assert.deepEqual((await h.state(b)).days,[]);
  privateLink(await h.friend(b,a));
  await h.post(b,'day',{id:dayID,metrics:{...h.metrics,m:1722}});
  assert.equal((await h.state(b)).days[0].m,1722);
  await h.post(b,'forgetDay',{id:dayID});
  assert.deepEqual((await h.state(b)).days,[]);
  assert.deepEqual((await h.state(a)).days,mine.days);
  const changed = { ...prefs, goal:'line', maxGrade:2 };
  await h.post(a,'prefs',{prefs:changed,revision:mine.profile.revision});
  const saved = (await h.state(a)).profile;
  assert(saved.revision > mine.profile.revision);
  assert.deepEqual(saved.prefs,{...defaults,...changed});
  assert.equal((await h.request(a,{action:'prefs',prefs,revision:mine.profile.revision})).status,409);
  assert.deepEqual((await h.state(a)).profile,saved,'Stale preferences cannot overwrite later edits');
  assert.deepEqual((await h.state(b)).profile.prefs.saved,[4215]);
  await h.post(a,'forgetDay',{id:dayID});
  assert.deepEqual((await h.state(a)).days,[]);
});

test('favorites are opt-in, directional, per friend and immediately revocable', async t => {
  const h = fixture(t);
  await h.register(a,b,c);
  const id = await h.connect(a,b);
  await h.connect(a,c);
  privateLink(await h.friend(b,a));
  await h.post(a,'favorites',{id,on:true});
  assert.equal((await h.friend(a,b)).favorites,true);
  assert.deepEqual((await h.friend(b,a)).runs,prefs.runs);
  assert(!(await h.friend(a,b)).runs?.length);
  privateLink(await h.friend(c,a));
  await h.post(b,'favorites',{id,on:true});
  assert.deepEqual((await h.friend(a,b)).runs,[4215]);
  await h.post(a,'favorites',{id,on:false});
  assert(!(await h.friend(b,a)).runs?.length);
  assert.deepEqual((await h.friend(a,b)).runs,[4215]);
  assert.equal((await h.friend(a,b)).favorites,false);
});

test('points expire after two minutes and stopping revokes a previously issued session',async t=>{
  const h = fixture(t);
  await h.register(a,b,c);
  const id = await h.connect(a,b);
  await h.connect(a,c);
  const {session} = await h.start(a,id);
  const point = h.fix(id,session);
  await h.post(a,'point',point);
  const reading = (await h.friend(b,a)).point;
  assert.equal(reading.lat,sample.lat);
  assert.equal(reading.lon,sample.lon);
  assert(!JSON.stringify(await h.state(b)).includes(session));
  assert(!(await h.friend(a,b)).point,'No reciprocal location by default');
  privateLink(await h.friend(c,a));
  assert.equal(reading.expires,point.at+120000);
  h.tick(119999);
  assert((await h.friend(b,a)).point);
  h.tick(1);
  assert(!(await h.friend(b,a)).point);
  await h.request(a,{action:'point',...point});
  assert(!(await h.friend(b,a)).point,'Stale upload cannot revive an expired point');
  await h.post(a,'point',h.fix(id,session));
  assert((await h.friend(b,a)).point);
  await h.post(a,'stop',{id});
  await h.request(a,{action:'point',...h.fix(id,session)});
  assert(!(await h.friend(b,a)).point);
  const next = await h.start(a,id);
  assert.notEqual(next.session,session);
  await h.request(a,{action:'point',...h.fix(id,session)});
  assert(!(await h.friend(b,a)).point,'An old session cannot write to a new share');
});

test('a third account cannot use another friendship ID to read, overwrite, stop, remove or start a share',async t=>{
  const h = fixture(t);
  await h.register(a,b,c);
  const id = await h.connect(a,b);
  const {session} = await h.start(a,id);
  await h.post(a,'point',h.fix(id,session));
  const initial = await h.friend(b,a);
  assert(initial.point);
  for (const data of [
    {action:'start',id}, {action:'point',...h.fix(id,session,{lat:50.1,lon:-122.96})},
    {action:'stop',id}, {action:'favorites',id,on:true}, {action:'remove',id}
  ]) {
    const response=await h.request(c,data);
    if(data.action!=='remove')assert.equal(response.status,403);
    assert(!response.body?.session && !response.body?.point);
    assert.deepEqual((await h.state(c)).friends,[]);
    assert.deepEqual(await h.friend(b,a),initial);
  }
});

test('stopAll only revokes the caller’s shares, and unlinking removes both directions',async t=>{
  const h = fixture(t);
  await h.register(a,b,c);
  const ab=await h.connect(a,b), ac=await h.connect(a,c);
  for(const [who,id] of [[a,ab],[a,ac],[b,ab]]){
    const {session}=await h.start(who,id);
    await h.post(who,'point',h.fix(id,session));
  }
  assert((await h.friend(c,a)).point);
  assert((await h.friend(b,a)).point);
  await h.post(a,'stopAll');
  assert(!(await h.friend(c,a)).point);
  assert(!(await h.friend(b,a)).point);
  assert((await h.friend(a,b)).point);
  await h.post(b,'remove',{id:ab});
  assert.deepEqual((await h.state(b)).friends,[]);
  assert.deepEqual((await h.state(a)).friends.map(f=>f.name),[c]);
  await h.connect(a,b);
  privateLink(await h.friend(a,b));
  privateLink(await h.friend(b,a));
});

test('deletion removes account data, links, active permissions and unused invites without affecting peers',async t=>{
  const h=fixture(t);
  await h.register(a,b,c);
  const id=await h.connect(a,b);
  await h.post(a,'day',{id:dayID,metrics:h.metrics});
  await h.post(b,'day',{id:dayID,metrics:h.metrics});
  const {session}=await h.start(a,id);
  await h.post(a,'point',h.fix(id,session));
  await h.post(a,'favorites',{id,on:true});
  const {code}=await h.invite(a);
  await h.post(a,'deleteAccount');
  assert.deepEqual(await h.state(a),{profile:null});
  assert.deepEqual((await h.state(b)).friends,[]);
  assert.equal((await h.state(b)).days[0].m,h.metrics.m);
  for(const table of ['permissions','friendships']){
    const row=await h.env.DB.prepare('SELECT COUNT(*) AS n FROM '+table).first();
    assert.equal(row.n,0,table+' should have no orphaned rows');
  }
  await h.register(a);
  await h.request(c,{action:'request',code});
  const fresh=await h.state(a);
  assert.deepEqual(fresh.days,[]);
  assert.deepEqual(fresh.friends,[]);
  assert(!fresh.invite);
});

test('invites can be canceled, expire after 15 minutes and cannot be reused or self-accepted',async t=>{
  const h=fixture(t);
  await h.register(a,b,c);
  const first=await h.invite(a);
  assert.equal(first.until,Date.now()+900000);
  assert(!JSON.stringify(await h.state(c)).includes(first.code));
  await h.post(a,'cancelCode');
  assert(!(await h.state(a)).invite);
  assert(!(await h.request(b,{action:'request',code:first.code})).ok);
  const expiring=await h.invite(a);
  h.tick(900000);
  assert(!(await h.state(a)).invite);
  assert(!(await h.request(b,{action:'request',code:expiring.code})).ok);
  const {code}=await h.invite(a);
  assert(!(await h.request(a,{action:'request',code})).ok);
  await h.post(b,'request',{code});
  assert(!(await h.state(a)).invite);
  assert(!(await h.request(c,{action:'request',code})).ok);
  assert.deepEqual((await h.state(c)).friends,[]);
  assert.deepEqual((await h.state(a)).friends.map(x=>x.name),[b]);
});

test('a point must be current, in range, newer than the previous fix, and authorized by the sender’s active session', async t=>{
  const h=fixture(t);
  await h.register(a,b);
  const id=await h.connect(a,b);
  const {session}=await h.start(a,id);
  const good=h.fix(id,session,{lat:50.0698123,lon:-122.9462234});
  await h.post(a,'point',good);
  const reading=(await h.friend(b,a)).point;
  assert.equal(reading.lat,50.0698);
  assert.equal(reading.lon,-122.9462);
  h.tick(1000);
  for(const patch of [
    {at:Date.now()-30001},{at:Date.now()+5001},{at:good.at-1},{at:good.at},
    {session:'inactive'},{lat:49.9},{lon:-122.1},{lat:'50.07'},{lon:null}
  ]){
    const data={action:'point',...h.fix(id,session),...patch};
    assert(!(await h.request(a,data)).ok,JSON.stringify(patch));
    assert.deepEqual((await h.friend(b,a)).point,reading);
  }
  assert(!(await h.request(b,{action:'point',...h.fix(id,session)})).ok);
  assert(!(await h.friend(a,b)).point);
  const stored=await h.env.DB.prepare('SELECT lat, lon, seen FROM permissions WHERE link=?').bind(id).first();
  assert.deepEqual(stored,{lat:reading.lat,lon:reading.lon,seen:good.at});
});

test('the one-hour sharing deadline overrides a recently refreshed GPS point, and stale stops do not revoke a replacement session',async t=>{
  const h=fixture(t);
  await h.register(a,b);
  const id=await h.connect(a,b);
  const previous=await h.start(a,id);
  const {session,until}=await h.start(a,id);
  assert.equal(until,Date.now()+3600000);
  await h.post(a,'stop',{id,session:previous.session});
  h.tick(3600000-5000);
  await h.post(a,'point',h.fix(id,session));
  assert.equal((await h.friend(b,a)).point.expires,until);
  h.tick(5000);
  assert(!(await h.friend(b,a)).point);
  assert.equal((await h.friend(a,b)).until,0);
  assert(!(await h.request(a,{action:'point',...h.fix(id,session)})).ok);
  const row=await h.env.DB.prepare('SELECT lat,lon,seen FROM permissions WHERE link=?').bind(id).first();
  assert.deepEqual(row,{lat:null,lon:null,seen:null});
});

test('only summaries are stored for a ski day and preferences cannot add unselected runs',async t=>{
  const h=fixture(t);
  await h.register(a);
  const original=(await h.state(a)).profile;
  const bad=await h.request(a,{action:'prefs',revision:original.revision,prefs:{...prefs,runs:[4215]}});
  assert.equal(bad.status,400);
  assert.deepEqual((await h.state(a)).profile,original);
  await h.post(a,'day',{id:dayID,metrics:{...h.metrics,points:[sample],...sample,notes:'private'}});
  assert.deepEqual((await h.state(a)).days,[{id:dayID,...h.metrics}]);
  const row=await h.env.DB.prepare('SELECT metrics FROM ski_days WHERE day=?').bind(dayID).first();
  assert.deepEqual(JSON.parse(row.metrics),h.metrics);
});
