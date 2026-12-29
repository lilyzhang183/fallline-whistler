// Sites establishes identity before this Worker runs. Account routes have no cross-origin access.
const accountHeaders={'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin'};
const answerSocial=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:accountHeaders});
const within=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
const distinctIDs=v=>Array.isArray(v)&&v.length<=480&&v.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=9999999999);
function skiPreferences(p){
  if(!p||!distinctIDs(p.saved)||!distinctIDs(p.runs)||!p.runs.every(id=>id>0&&p.saved.includes(id))||
    ![0,1,2].includes(p.maxGrade)||!['fast','vertical','line'].includes(p.goal)||![.7,1,1.2].includes(p.pace)||
    !Number.isInteger(p.planWait)||!within(p.planWait,0,120)||!Number.isInteger(p.planStart)||!within(p.planStart,0,1439))return null;
  const {saved,runs,maxGrade,goal,pace,planWait,planStart}=p;
  return {saved:[...new Set(saved)],runs:[...new Set(runs)],maxGrade,goal,pace,planWait,planStart,
    groom:p.groom===true,downloads:p.downloads!==false,difficulty:p.difficulty===true};
}
function skiMetrics(d){
  if(!d||!within(d.m,0,2000000)||!within(d.seconds,0,604800)||!within(d.t,0,Date.now()+300000)||
     ![d.avg,d.best].every(x=>x===null||within(x,0,400))||!(d.down===null||within(d.down,0,500000))||
     !(d.runs===null||Number.isInteger(d.runs)&&within(d.runs,0,10000)))return null;
  const {t,m,seconds,avg,best,down,runs}=d;
  return {t,m,seconds,avg,best,down,runs};
}
const peerAge=120000;
export async function accountAPI(req,env){
  const fail=(msg,status=400)=>answerSocial({error:msg},status);
  const uid=req.headers.get('oai-authenticated-user-id');
  if(!uid||!req.headers.get('oai-authenticated-user-email'))return fail('Please sign in again.',401);
  const post=req.method==='POST';
  if(!post&&req.method!=='GET')return fail('Method unavailable.',405);
  if(req.headers.get('X-Fallline')!=='1'||post&&(req.headers.get('origin')!==new URL(req.url).origin||
    req.headers.get('content-type')!=='application/json'))return fail('Open your Fallline account to continue.',403);
  if(!env?.DB)return fail('Account service is unavailable.',503);
  const db=env.DB,now=Date.now(),sql=(s,...p)=>db.prepare(s).bind(...p);
  try{
    let b={};
    if(post){
      if(+req.headers.get('content-length')>24576)return fail('Request too large.',413);
      const payload=await req.text();
      if(payload.length>24576)return fail('Request too large.',413);
      try{b=JSON.parse(payload)}catch{return fail('Invalid request.')}
      if(!b||typeof b.action!=='string')return fail('Invalid request.');
    }
    const action=b.action;
    const nick=typeof b.nick==='string'?b.nick.trim().replace(/\s+/g,' '):'';
    if(action==='register'||action==='rename'){
      if(!nick||nick.length>28||/[\p{Cc}\p{Cf}<>]/u.test(nick))return fail('Choose a display name of up to 28 characters.');
      if(action==='register'){
        const p=skiPreferences(b.prefs);
        if(!p)return fail('Invalid settings.');
        await sql('INSERT OR IGNORE INTO skiers(uid,profile_key,nick,preferences) VALUES(?,?,?,?)',uid,crypto.randomUUID(),nick,JSON.stringify(p)).run();
      }

    }
    const self=await sql('SELECT revision,profile_key FROM skiers WHERE uid=?',uid).first();
    if(!self)return post?fail('Create a profile to continue.',403):answerSocial({profile:null});
    if(post&&b.profileKey!==undefined&&b.profileKey!==self.profile_key)return fail('Signed-in profile changed. Reload the page.',409);
    if(action==='rename')await sql('UPDATE skiers SET nick=? WHERE uid=?',nick,uid).run();
    const id=typeof b.id==='string'?b.id:'';
    const changes=async statement=>(await statement.run()).meta.changes;
    if(action==='deleteAccount'){
      await db.batch([sql('DELETE FROM permissions WHERE owner=? OR link IN (SELECT id FROM friendships WHERE host=? OR guest=?)',uid,uid,uid),
        sql('DELETE FROM friendships WHERE host=? OR guest=?',uid,uid),sql('DELETE FROM ski_days WHERE owner=?',uid),sql('DELETE FROM skiers WHERE uid=?',uid)]);
      return answerSocial({profile:null});
    }
    if(action==='prefs'){
      const p=skiPreferences(b.prefs);
      if(!p||!Number.isInteger(b.revision))return fail('Invalid settings.');
      if(!await changes(sql('UPDATE skiers SET preferences=?,revision=revision+1 WHERE uid=? AND revision=?',JSON.stringify(p),uid,b.revision)))return fail('Changes on another device. Reload your account before saving.',409);
      return answerSocial({revision:b.revision+1});
    }
    if(action==='day'){
      const stats=skiMetrics(b.metrics);
      if(!stats||!/^[\w-]{1,72}$/.test(id))return fail('Invalid day.');
      await sql('INSERT OR REPLACE INTO ski_days(owner,day,metrics) VALUES(?,?,?)',uid,id,JSON.stringify(stats)).run();
    }else if(action==='forgetDay'){
      await sql('DELETE FROM ski_days WHERE owner=? AND day=?',uid,id).run();
    }else if(action==='invite'){
      const code=crypto.randomUUID().replaceAll('-','').slice(-16).toUpperCase();
      await sql('UPDATE skiers SET invite=?,expires=? WHERE uid=?',code,now+900000,uid).run();
    }else if(action==='cancelCode'){
      await sql('UPDATE skiers SET invite=NULL,expires=NULL WHERE uid=?',uid).run();
    }else if(action==='request'){
      const code=String(b.code||'').replace(/[\s-]/g,'').toUpperCase();
      if(!/^[0-9A-F]{16}$/.test(code))return fail('Enter the 16-character code.');
      const results=await db.batch([
        sql(`INSERT OR IGNORE INTO friendships(id,host,guest)
           SELECT ?,uid,? FROM skiers WHERE invite=? AND expires>? AND uid<>?`,crypto.randomUUID(),uid,code,now,uid),
        sql('UPDATE skiers SET invite=NULL,expires=NULL WHERE invite=? AND uid<>?',code,uid)]);
      if(!results[0].meta.changes)return fail('Check the code. It may have expired, been used or belong to a current friend.');
    }else if(action==='approve'){
      if(!await changes(sql('UPDATE friendships SET approved=1 WHERE id=? AND host=? AND approved=0',id,uid)))return fail('Request no longer available.',404);
    }else if(action==='remove'){
      await db.batch([sql('DELETE FROM permissions WHERE link IN (SELECT id FROM friendships WHERE id=? AND (guest=? OR host=?))',id,uid,uid),
        sql('DELETE FROM friendships WHERE id=? AND (guest=? OR host=?)',id,uid,uid)]);
    }else if(['favorites','start','stop','point'].includes(action)){
      if(!await sql('SELECT id FROM friendships WHERE id=? AND approved=1 AND (host=? OR guest=?)',id,uid,uid).first())return fail('Friendship no longer active.',403);
      if(action==='favorites'){
        await sql(`INSERT INTO permissions(link,owner,favorites) VALUES(?,?,?)
          ON CONFLICT(link,owner) DO UPDATE SET favorites=excluded.favorites`,id,uid,b.on===true?1:0).run();
      }else if(action==='start'){
        const session=crypto.randomUUID(),until=now+3600000;
        await sql(`INSERT INTO permissions(link,owner,session,deadline) VALUES(?,?,?,?)
          ON CONFLICT(link,owner) DO UPDATE SET session=excluded.session,deadline=excluded.deadline,lat=NULL,lon=NULL,seen=NULL`,id,uid,session,until).run();
        return answerSocial({session,until});
      }else if(action==='point'){
        if(typeof b.session!=='string'||!within(b.at,now-30000,now+5000)||!within(b.lat,50.01,50.155)||!within(b.lon,-123.04,-122.82))return fail('Use a current Whistler Blackcomb location.');
        const round=v=>Math.round(v*10000)/10000;
        const ok=await changes(sql(`UPDATE permissions SET lat=?,lon=?,seen=? WHERE link=? AND owner=? AND session=? AND deadline>? AND (seen IS NULL OR seen<?)`,
          round(b.lat),round(b.lon),b.at,id,uid,b.session,now,b.at));
        return ok?answerSocial({ok:true}):fail('Location sharing ended or a newer location is available.',409);
      }else{
        const filter=typeof b.session==='string'?' AND session=?':'';
        await sql('UPDATE permissions SET session=NULL,deadline=NULL,lat=NULL,lon=NULL,seen=NULL WHERE link=? AND owner=?'+filter,
          id,uid,...(filter?[b.session]:[])).run();
      }
    }else if(action==='stopAll'){
      await sql('UPDATE permissions SET session=NULL,deadline=NULL,lat=NULL,lon=NULL,seen=NULL WHERE owner=?',uid).run();
    }else if(post&&!['register','rename'].includes(action))return fail('Unknown action.');
    // No location history. A stale point is never returned, including before physical cleanup.
    const result=await db.batch([
      sql('UPDATE permissions SET lat=NULL,lon=NULL,seen=NULL WHERE seen IS NOT NULL AND (seen<=? OR deadline<=?)',now-peerAge,now),
      sql('SELECT profile_key,nick,preferences,revision,invite,expires FROM skiers WHERE uid=?',uid),
      sql(`SELECT f.id, f.host=? AS received, f.approved, p.nick,
          CASE WHEN f.approved AND other.favorites THEN p.preferences ELSE NULL END AS shared,
          mine.favorites AS mine, mine.deadline AS untilMs, other.lat, other.lon, other.seen, other.deadline
        FROM friendships f JOIN skiers p ON p.uid=CASE WHEN f.host=? THEN f.guest ELSE f.host END
        LEFT JOIN permissions mine ON mine.link=f.id AND mine.owner=?
        LEFT JOIN permissions other ON other.link=f.id AND other.owner=p.uid
        WHERE f.host=? OR f.guest=? ORDER BY p.nick`,uid,uid,uid,uid,uid),
      sql('SELECT day,metrics FROM ski_days WHERE owner=? ORDER BY rowid DESC LIMIT 365',uid)
    ]);
    const profile=result[1].results[0];if(!profile)return answerSocial({profile:null});
    const friends=result[2].results.map(r=>({id:r.id,name:r.nick,approved:!!r.approved,received:!!r.received,
      favorites:!!r.mine,until:r.untilMs>now?r.untilMs:0,runs:r.shared?JSON.parse(r.shared).runs:null,
      point:r.approved&&r.deadline>now&&r.seen>now-peerAge?{lat:r.lat,lon:r.lon,at:r.seen,expires:Math.min(r.deadline,r.seen+peerAge)}:null}));
    return answerSocial({profile:{key:profile.profile_key,name:profile.nick,revision:profile.revision,prefs:JSON.parse(profile.preferences)},
      invite:profile.expires>now?{code:profile.invite,until:profile.expires}:null,
      friends,days:result[3].results.map(row=>({id:row.day,...JSON.parse(row.metrics)}))});
  }catch{return fail('Could not update your account. Check the connection and retry.',503)}
}
