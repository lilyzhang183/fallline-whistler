import {scryptSync,timingSafeEqual} from 'node:crypto';
import {accountAPI,skiPreferences} from './social.mjs';
import {federatedProviders,federatedStart,federatedFinish} from './federated.mjs';
const ffCookie='__Host-fallline',ffFlow='__Host-fallline-return',ffLife=14*86400;
const ffBytes=new TextEncoder();
const ffB64=a=>btoa(String.fromCharCode(...a)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const ffRandom=(n=32)=>ffB64(crypto.getRandomValues(new Uint8Array(n)));
const ffDigest=async value=>ffB64(new Uint8Array(await crypto.subtle.digest('SHA-256',ffBytes.encode(value))));
const ffHeaders={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'};
const ffAnswer=(body,status=200,cookie)=>new Response(JSON.stringify(body),{status,headers:{...ffHeaders,...(cookie?{'Set-Cookie':cookie}:{})}});
const ffFail=(error,status=400)=>ffAnswer({error},status);
const ffSet=(name,value,seconds,site='Lax')=>`${name}=${value}; Path=/; HttpOnly; Secure; SameSite=${site}; Max-Age=${seconds}`;
function ffGet(req,name){
  const values=(req.headers.get('cookie')||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  const v=values.length===1?values[0].slice(name.length+1):'';
  return /^[a-zA-Z0-9_-]{43}$/.test(v)?v:'';
}
function ffRedirect(path,cookies=[]){
  const headers=new Headers({'Cache-Control':'private, no-store',Location:path,'Referrer-Policy':'no-referrer'});
  for(const value of cookies)headers.append('Set-Cookie',value);
  return new Response(null,{status:303,headers});
}
// OWASP scrypt setting using 16 MiB per operation.
const ffHash=(p,salt)=>ffB64(scryptSync(p,salt,32,{N:16384,r:8,p:5,maxmem:32*1024*1024}));
const ffEqual=(a,b)=>typeof b==='string'&&a.length===b.length&&timingSafeEqual(ffBytes.encode(a),ffBytes.encode(b));
const ffValidPwd=p=>typeof p==='string'&&p.length<=256&&[...p].length<=128&&[...p].length>=15&&!!p.trim();
const ffLimited=()=>ffFail('Too many attempts. Try again in 15 minutes.',429);
async function ffBody(req,limit){
  if(Number(req.headers.get('content-length'))>limit)return '';
  const stream=req.body?.getReader();
  if(!stream)return '';
  const decoder=new TextDecoder();
  let str='',len=0;
  for(;;){
    const {value,done}=await stream.read();
    if(done)return str+decoder.decode();
    if((len+=value.length)>limit){await stream.cancel();return ''}
    str+=decoder.decode(value,{stream:true});
  }
}
async function ffStart(req,env){
  const url=new URL(req.url),path=url.pathname,origin=url.origin;
  const callback=path.match(/^\/api\/auth\/callback\/(google|apple)$/);
  const get=req.method==='GET',post=req.method==='POST';
  if(!callback){
    if(!post&&!(get&&path==='/api/account'))return ffFail('Method unavailable.',405);
    if(req.headers.get('X-Fallline')!=='1'||(req.headers.has('origin')&&req.headers.get('origin')!==origin)||
       (post&&(req.headers.get('origin')!==origin||req.headers.get('content-type')!=='application/json')))return ffFail('Open Fallline to continue.',403);
  }
  if(!env?.DB)return ffFail('Accounts are unavailable. Try again later.',503);
  const now=Date.now(),db=env.DB,sql=(s,...p)=>db.prepare(s).bind(...p);
  const providers=federatedProviders(env);
  const token=ffGet(req,ffCookie),key=token?await ffDigest(token):'';
  const user=key?await sql(`SELECT l.* FROM ff_session s JOIN ff_login l ON s.uid=l.uid
     WHERE s.token=? AND s.deadline>?`,key,now).first():null;
  const revokeLocation=uid=>sql('UPDATE permissions SET session=NULL,deadline=NULL,lat=NULL,lon=NULL,seen=NULL WHERE owner=?',uid);
  const clear=ffSet(ffCookie,'',0);
  // Carry over an old profile only with positive proof from the hosting layer.
  // Never link accounts by display name or matching email addresses.
  async function existing(){
    const id=req.headers.get('oai-authenticated-user-id');
    if(!id||!req.headers.get('oai-authenticated-user-email')||id.startsWith('fallline:'))return null;
    const row=await sql('SELECT uid FROM skiers WHERE uid=? AND NOT EXISTS (SELECT 1 FROM ff_login WHERE uid=?)',id,id).first();
    return row?.uid||null;
  }
  if(path==='/api/account'){
    if(!user)return ffAnswer({error:'Sign in to Fallline.',providers,canUpgrade:get&&!!(await existing())},401,key?clear:null);
    let action;
    if(post){
      const body=await ffBody(req,24576);
      let input;
      try{input=JSON.parse(body)}catch{return ffFail('Invalid request.')}
      action=input?.action;
      if(action!=='register'&&!input?.profileKey)return ffFail('Reload your profile first.',409);
      req=new Request(req.url,{method:'POST',headers:req.headers,body});
    }
    const response=await accountAPI(req,env,user.uid);
    if(!response.ok)return response;
    if(action==='deleteAccount')return ffAnswer({profile:null,providers},200,clear);
    if(post&&action!=='register')return response;
    const login={kind:user.kind,...(user.kind==='password'?{username:user.handle}:{})};
    return ffAnswer({...await response.json(),login});
  }
  const attempt=async(scope,subject,max)=>{
    const bucket=await ffDigest(JSON.stringify([scope,subject]));
    const row=await sql(`INSERT INTO ff_attempts(bucket,hits,deadline) VALUES(?,1,?)
       ON CONFLICT(bucket) DO UPDATE SET
       hits=CASE WHEN deadline<=? THEN 1 ELSE hits+1 END,
       deadline=CASE WHEN deadline<=? THEN excluded.deadline ELSE deadline END RETURNING hits`,
       bucket,now+900000,now,now).first();
    return row.hits<=max;
  };
  async function issue(uid){
    const raw=ffRandom(),digest=await ffDigest(raw);
    return {digest,stmt:sql('INSERT INTO ff_session(token,uid,deadline) VALUES(?,?,?)',digest,uid,now+ffLife*1000),
      cookie:ffSet(ffCookie,raw,ffLife)};
  }
  const ctx={req,db,sql,origin,providers,now,issue,user};
  if(callback)return ffCallback(ctx,env,callback[1]);
  const op=path.slice('/api/auth/'.length);
  if(!['signup','login','logout','reset','change','upgrade','start'].includes(op))return ffFail('Unavailable.',404);
  let b;
  try{b=JSON.parse(await ffBody(req,24576))}catch{return ffFail('Invalid request.')}
  if(!b||typeof b!=='object'||Array.isArray(b))return ffFail('Invalid request.');
  if(op==='logout'){
    if(user)await db.batch([sql('DELETE FROM ff_session WHERE token=?',key),revokeLocation(user.uid)]);
    return ffAnswer({ok:true,providers},200,clear);
  }
  if(op==='change'){
    if(user?.kind!=='password')return ffFail('Sign in with your username first.',401);
  }else if(user)return ffFail('Already signed in. Reopen Account.',409);
  const ip=req.headers.get('cf-connecting-ip');
  if(ip&&!await attempt('network',ip,60))return ffLimited();
  await db.batch([sql('DELETE FROM ff_session WHERE deadline<=?',now),sql('DELETE FROM ff_attempts WHERE deadline<=?',now),sql('DELETE FROM ff_return WHERE deadline<=?',now)]);
  if(op==='start'){
    const name=b.provider;
    if(!providers.includes(name))return ffFail('Sign-in option unavailable.',404);
    const state=ffRandom(),binder=ffRandom(),nonce=ffRandom(),verifier=ffRandom();
    const redirect=await federatedStart(name,env,origin,{state,nonce,verifier});
    await sql('INSERT INTO ff_return(state_key,provider,binder,nonce,verifier,deadline) VALUES(?,?,?,?,?,?)',
      await ffDigest(state),name,await ffDigest(binder),nonce,verifier,now+600000).run();
    return ffAnswer({redirect},200,ffSet(ffFlow,binder,600,name==='apple'?'None':'Lax'));
  }
  return ffPassword({...ctx,op,b,ip,attempt,existing,revokeLocation});
}
async function ffCallback({req,sql,origin,providers,now,issue,user},env,provider){
  const failed=()=>ffRedirect('/?account=failed',[ffSet(ffFlow,'',0,'None')]);
  try{
    const binder=ffGet(req,ffFlow);
    if(!binder||user||!providers.includes(provider))return failed();
    const post=req.method==='POST';
    if(provider==='apple'?(!post||!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')):req.method!=='GET')return failed();
    const params=post?new URLSearchParams(await ffBody(req,12288)):new URL(req.url).searchParams;
    const state=params.get('state'),code=params.get('code');
    if(!state||state.length!==43||!code||code.length>4096||params.has('error'))return failed();
    const flow=await sql(`DELETE FROM ff_return WHERE state_key=? AND provider=? AND binder=? AND deadline>? RETURNING nonce,verifier`,
      await ffDigest(state),provider,await ffDigest(binder),now).first();
    if(!flow)return failed();
    const sub=await federatedFinish(provider,env,origin,{code,...flow});
    if(!sub||typeof sub!=='string'||sub.length>512)return failed();
    const row=await sql(`INSERT INTO ff_login(uid,kind,handle) VALUES(?,?,?)
      ON CONFLICT(kind,handle) DO UPDATE SET handle=excluded.handle RETURNING uid`,'fallline:'+crypto.randomUUID(),provider,sub).first();
    const session=await issue(row.uid);
    await session.stmt.run();
    return ffRedirect('/?account=1',[session.cookie,ffSet(ffFlow,'',0,'None')]);
  }catch{return failed()}
}
async function ffPassword({sql,db,user,op,b,ip,attempt,existing,issue,revokeLocation,now}){
  const name=op==='change'?user.handle:typeof b.username==='string'?b.username.trim().toLowerCase():'';
  if(!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(name))return ffFail('Use 3–24 letters, numbers, dots, dashes or underscores. Start with a letter or number.');
  const creating=op==='signup'||op==='upgrade';
  const replacing=op==='reset'||op==='change';
  if(op!=='login'&&!ffValidPwd(replacing?b.newPassword:b.password))return ffFail('Use 15–128 characters. Try a few unrelated words.');
  if(!await attempt(creating?'new':op,name,12))return ffLimited();
  if(creating&&ip&&!await attempt('signup',ip,10))return ffLimited();
  const findByName=()=>sql("SELECT * FROM ff_login WHERE kind='password' AND handle=?",name).first();
  const record=user||await findByName();
  if(creating){
    const upgrade=op==='upgrade';
    const uid=upgrade?await existing():'fallline:'+crypto.randomUUID();
    if(!uid)return ffFail('This profile is no longer available for transfer.',403);
    const prefs=upgrade?null:skiPreferences(b.prefs);
    if(!upgrade&&!prefs)return ffFail('Reopen Fallline to refresh your preferences.');
    if(record)return ffFail('That username is taken. Try another.',409);
    const salt=ffRandom(16),recovery=ffRandom(24),session=await issue(uid);
    const batch=[sql("INSERT INTO ff_login(uid,kind,handle,salt,verifier,recovery) VALUES(?,'password',?,?,?,?)",
      uid,name,salt,ffHash(b.password,salt),await ffDigest(recovery))];
    if(!upgrade)batch.push(sql('INSERT INTO skiers(uid,profile_key,nick,preferences) VALUES(?,?,?,?)',uid,crypto.randomUUID(),b.username.trim(),JSON.stringify(prefs)));
    try{await db.batch([...batch,session.stmt])}
    catch(e){if(await findByName())return ffFail('That username is taken. Try another.',409);throw e}
    return ffAnswer({recovery},200,session.cookie);
  }
  if(op==='reset'){
    const code=typeof b.recovery==='string'?b.recovery.trim():'';
    if(!ffEqual(await ffDigest(code),record?.recovery))return ffFail('Check your username and recovery code.',401);
  }else{
    if(typeof b.password!=='string'||!b.password||b.password.length>256||!ffEqual(ffHash(b.password,record?.salt||ffRandom(16)),record?.verifier))
      return ffFail(op==='change'?'Check your current password.':'Check your username and password.',401);
  }
  const session=await issue(record.uid);
  // An old sign-in cannot create a valid session after a concurrent reset.
  const insertSession=salt=>sql(`INSERT INTO ff_session(token,uid,deadline) SELECT ?,uid,? FROM ff_login WHERE uid=? AND salt=?`,
    session.digest,now+ffLife*1000,record.uid,salt);
  if(replacing){
    const salt=ffRandom(16),recovery=ffRandom(24);
    const result=await db.batch([
      sql('UPDATE ff_login SET verifier=?,salt=?,recovery=? WHERE uid=? AND salt=?',
        ffHash(b.newPassword,salt),salt,await ffDigest(recovery),record.uid,record.salt),
      sql('DELETE FROM ff_session WHERE uid=? AND EXISTS(SELECT 1 FROM ff_login WHERE uid=? AND salt=?)',record.uid,record.uid,salt),
      revokeLocation(record.uid),insertSession(salt)
    ]);
    if(!result[0].meta.changes)return ffFail('Credentials changed. Sign in again.',409);
    return ffAnswer({recovery},200,session.cookie);
  }
  if(!(await insertSession(record.salt).run()).meta.changes)return ffFail('Sign in again.',409);
  return ffAnswer({ok:true},200,session.cookie);
}
export async function accountGateway(req,env){
  try{return await ffStart(req,env)}
  catch{return ffFail('Account service unavailable. Please try again.',503)}
}
