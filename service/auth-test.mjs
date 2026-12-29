// Run the actual gateway and both D1 migrations in memory. No external requests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { accountGateway } from './auth.mjs';

const schema = ['0000_skiers.sql', '0001_auth.sql']
  .map(name => readFileSync(new URL(name, import.meta.url), 'utf8')).join('\n');

// Execute the production SQL against a disposable database per test. D1 batches
// are transactional and return separate results for each statement.
function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(schema);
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
const username = 'Cedar.peak_12';
const password = 'synthetic lift 48 at dusk';
const newPassword = 'synthetic cloud 39 at dawn';
const prefs = { saved:[4175], runs:[4175], maxGrade:1, goal:'line', pace:1,
  planWait:5, planStart:540, groom:false, downloads:true, difficulty:false };

function fixture(t) {
  const env = { DB: database(t) };
  const secrets = new Set([password, newPassword]);
  async function request(route, body, cookie, changes = {}) {
    const headers = new Headers({ 'X-Fallline':'1', origin, 'Content-Type':'application/json' });
    if (cookie) headers.set('Cookie', cookie);
    for (const [name, value] of Object.entries(changes)) {
      if (value == null) headers.delete(name);
      else headers.set(name, value);
    }
    const path = route === 'account' ? '/api/account' : '/api/auth/' + route;
    const req = new Request(origin + path, {
      method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body)
    });
    const response = await accountGateway(req, env);
    assert.ok(response.status < 500, route + ' should not fail internally');
    assert.match(response.headers.get('cache-control') || '', /no-store/i);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    const data = await response.json();
    const setCookie = response.headers.getSetCookie().find(v => v.startsWith('__Host-fallline='));
    const next = setCookie?.split(';')[0];
    if (next?.split('=')[1]) {
      const token = next.slice(next.indexOf('=') + 1);
      assert.ok(token.length >= 22);
      assert.match(setCookie, /;\s*HttpOnly(?:;|$)/i);
      assert.match(setCookie, /;\s*Secure(?:;|$)/i);
      assert.match(setCookie, /;\s*Path=\/(?:;|$)/i);
      assert.match(setCookie, /;\s*SameSite=(Lax|Strict)(?:;|$)/i);
      assert.doesNotMatch(setCookie, /;\s*Domain=/i);
      secrets.add(token);
    }
    const text = JSON.stringify(data);
    for (const secret of secrets) assert.ok(!text.includes(secret), 'Response exposed a credential');
    assert.doesNotMatch(text, /@example\.invalid|legacy-synthetic-id/);
    if (data.recovery !== undefined) {
      assert.ok(response.ok && ['signup','upgrade','change','reset'].includes(route));
      assert.equal(typeof data.recovery, 'string');
      assert.ok(data.recovery.length >= 16);
      secrets.add(data.recovery);
    }
    return { status:response.status, data, cookie:next };
  }
  async function ok(...args) {
    const result = await request(...args);
    assert.equal(result.status, 200, args[0] + ' should succeed');
    return result;
  }
  async function rejected(...args) {
    const result = await request(...args);
    assert.ok(result.status >= 400 && result.status < 500 && result.status !== 429,
      args[0] + ' should be rejected by validation or authorization');
    assert.ok(!result.cookie?.split('=')[1], 'Denied request must not create a session');
    assert.ok(!result.data.profile);
    return result;
  }
  const signup = (name = username) => ok('signup', { username:name, password, prefs });
  const account = async cookie => (await ok('account', undefined, cookie)).data;
  return { DB:env.DB, request, ok, rejected, signup, account };
}

test('anonymous skiers can see the available methods without creating a profile', async t => {
  const h = fixture(t);
  const guest = await h.rejected('account');
  assert.equal(guest.status, 401);
  assert.deepEqual(guest.data.providers, []);
  assert.equal(guest.data.canUpgrade, false);
  await h.rejected('account', { action:'register', nick:'Cedar', prefs });
  assert.equal(await h.DB.prepare('SELECT count(*) FROM skiers').first('count(*)'), 0);
});

test('invalid sign-up inputs leave no partial profiles', async t => {
  const h = fixture(t);
  for (const fields of [{ username:'ab' }, { username:'first name' }, { password:'too short' }]) {
    await h.rejected('signup', { username, password, prefs, ...fields });
  }
  assert.equal(await h.DB.prepare('SELECT count(*) FROM skiers').first('count(*)'), 0);
});

test('sign-up reserves usernames case-insensitively and saves private preferences', async t => {
  const h = fixture(t);
  const user = await h.signup();
  assert.ok(user.cookie && user.data.recovery);
  const me = await h.account(user.cookie);
  assert.equal(me.login.kind, 'password');
  assert.equal(me.login.username.toLowerCase(), username.toLowerCase());
  assert.deepEqual(me.profile.prefs, prefs);
  assert.deepEqual(me.friends, []);
  assert.deepEqual(me.days, []);
  await h.rejected('signup', { username:username.toUpperCase(), password:newPassword, prefs });
  assert.equal(await h.DB.prepare('SELECT count(*) FROM skiers').first('count(*)'), 1);
});

test('a returning skier keeps their profile, gets a new cookie and can revoke it', async t => {
  const h = fixture(t);
  const first = await h.signup();
  const profile = (await h.account(first.cookie)).profile;
  await h.ok('logout', {}, first.cookie);
  await h.rejected('account', undefined, first.cookie);
  await h.rejected('login', { username, password:newPassword });
  const second = await h.ok('login', { username:username.toUpperCase(), password });
  assert.ok(second.cookie && second.cookie !== first.cookie);
  assert.deepEqual((await h.account(second.cookie)).profile, profile);
  await h.rejected('account', undefined, first.cookie);
});

test('session expiry is enforced by the service, independently of the browser cookie', async t => {
  const h = fixture(t);
  const user = await h.signup();
  const login = await h.DB.prepare('SELECT * FROM ff_login').first();
  const session = await h.DB.prepare('SELECT * FROM ff_session').first();
  assert.ok(login && session && session.deadline > Date.now());
  const stored = JSON.stringify({ login, session });
  for (const value of [password, user.data.recovery, user.cookie.split('=')[1]]) {
    assert.ok(!stored.includes(value), 'Account data contains a raw secret');
  }
  await h.DB.prepare('UPDATE ff_session SET deadline=?').bind(Date.now() - 1).run();
  await h.rejected('account', undefined, user.cookie);
  const result = await h.ok('login', { username, password });
  assert.equal((await h.account(result.cookie)).login.kind, 'password');
});

test('only same-origin requests with the app header can change account state', async t => {
  const h = fixture(t);
  const { cookie } = await h.signup();
  for (const headers of [{ origin:null }, { origin:'https://other.test' },
    { 'X-Fallline':null }, { 'Content-Type':'text/plain' }]) {
    await h.rejected('logout', {}, cookie, headers);
  }
  await h.rejected('account', undefined, cookie, { 'X-Fallline':null });
  assert.equal((await h.account(cookie)).login.kind, 'password');
});

test('a stale tab cannot edit a different skier or read their saved day', async t => {
  const h = fixture(t);
  const a = await h.signup();
  const b = await h.signup('Alpine-Crew');
  const first = (await h.account(a.cookie)).profile;
  const second = (await h.account(b.cookie)).profile;
  assert.notEqual(first.key, second.key);
  await h.ok('account', { action:'day', profileKey:first.key, id:'synthetic-1',
    metrics:{ t:Date.now()-60000, m:670, seconds:80, down:155, runs:1, avg:30, best:48 } }, a.cookie);
  await h.rejected('account', { action:'rename', profileKey:first.key, nick:'Wrong profile' }, b.cookie);
  assert.equal((await h.account(a.cookie)).days.length, 1);
  const other = await h.account(b.cookie);
  assert.deepEqual(other.days, []);
  assert.deepEqual(other.profile, second);
});

test('changing a password verifies the current password and replaces all sessions and recovery codes', async t => {
  const h = fixture(t);
  const first = await h.signup();
  const other = await h.ok('login', { username, password });
  await h.rejected('change', { password:newPassword, newPassword }, first.cookie);
  const updated = await h.ok('change', { password, newPassword }, first.cookie);
  assert.ok(updated.data.recovery && updated.cookie);
  await h.rejected('account', undefined, first.cookie);
  await h.rejected('account', undefined, other.cookie);
  await h.rejected('reset', { username, recovery:first.data.recovery, newPassword:password });
  await h.rejected('login', { username, password });
  const fresh = await h.ok('login', { username, password:newPassword });
  assert.equal((await h.account(fresh.cookie)).profile.key, (await h.account(updated.cookie)).profile.key);
});

test('recovery is scoped to one username, works once and preserves the original profile', async t => {
  const h = fixture(t);
  const first = await h.signup();
  const profile = (await h.account(first.cookie)).profile;
  const other = await h.signup('Ridge-2');
  const request = { username, recovery:first.data.recovery, newPassword };
  await h.rejected('reset', { ...request, recovery:other.data.recovery });
  const result = await h.ok('reset', request);
  assert.ok(result.cookie && result.data.recovery);
  await h.rejected('account', undefined, first.cookie);
  await h.rejected('reset', { ...request, newPassword:password });
  assert.deepEqual((await h.account(result.cookie)).profile, profile);
  assert.notEqual((await h.account(other.cookie)).profile.key, profile.key);
});

test('deleting a profile revokes its cookies, password and recovery code', async t => {
  const h = fixture(t);
  const first = await h.signup();
  const second = await h.ok('login', { username, password });
  const profileKey = (await h.account(first.cookie)).profile.key;
  await h.ok('account', { action:'deleteAccount', profileKey }, first.cookie);
  for (const item of [first,second]) await h.rejected('account', undefined, item.cookie);
  await h.rejected('login', { username, password });
  await h.rejected('reset', { username, recovery:first.data.recovery, newPassword });
});

test('only a matching legacy identity can attach a password to an existing profile, and only once', async t => {
  const h = fixture(t);
  const legacy = { 'oai-authenticated-user-id':'legacy-synthetic-id',
    'oai-authenticated-user-email':'alpine@example.invalid' };
  const profileKey = crypto.randomUUID();
  await h.DB.prepare('INSERT INTO skiers(uid, profile_key, nick, preferences) VALUES(?,?,?,?)')
    .bind(legacy['oai-authenticated-user-id'], profileKey, 'Old nickname', JSON.stringify(prefs)).run();
  const fields = { username, password };
  await h.rejected('upgrade', fields);
  await h.rejected('upgrade', fields, undefined, { ...legacy, 'oai-authenticated-user-id':'other' });
  const upgraded = await h.ok('upgrade', fields, undefined, legacy);
  const me = await h.account(upgraded.cookie);
  assert.equal(me.profile.key, profileKey);
  assert.equal(me.profile.name, 'Old nickname');
  assert.deepEqual(me.profile.prefs, prefs);
  await h.rejected('upgrade', { username:'FreshName', password:newPassword }, undefined, legacy);
});
