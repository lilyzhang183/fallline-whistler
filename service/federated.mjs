// Server-side only. The route verifies and consumes browser-bound state before
// redeeming a code. Callback origin must come from the trusted app, not a query.
// Pin discovery metadata instead of accepting URLs in a request or token.
// https://accounts.google.com/.well-known/openid-configuration
// https://appleid.apple.com/.well-known/openid-configuration
const federatedEndpoints={
  google:{
    authorize:'https://accounts.google.com/o/oauth2/v2/auth',
    token:'https://oauth2.googleapis.com/token',
    keys:'https://www.googleapis.com/oauth2/v3/certs',
    issuers:['https://accounts.google.com','accounts.google.com']
  },
  apple:{
    authorize:'https://appleid.apple.com/auth/authorize',
    token:'https://appleid.apple.com/auth/token',
    keys:'https://appleid.apple.com/auth/keys',
    issuers:['https://appleid.apple.com']
  }
};
const federatedError=()=>new Error('Could not verify sign-in. Please try again.');
const federatedEncode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function federatedDecode(segment){
  if(!/^[A-Za-z0-9_-]+$/.test(segment))throw federatedError();
  const bytes=Uint8Array.from(atob(segment.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  if(federatedEncode(bytes)!==segment)throw federatedError();
  return bytes;
}
function federatedJWT(token){
  if(typeof token!=='string'||token.length>16384)throw federatedError();
  const parts=token.split('.');
  if(parts.length!==3)throw federatedError();
  const parse=segment=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(federatedDecode(segment)));
  return {header:parse(parts[0]),claims:parse(parts[1]),signature:federatedDecode(parts[2]),
    input:new TextEncoder().encode(parts[0]+'.'+parts[1])};
}

// Only a setup/expiry check on our own server secret. Apple validates its
// signature during the code exchange. The signing key stays off this server.
function federatedAppleReady(id,secret){
  if(typeof id!=='string'||!/^[a-zA-Z0-9.-]{1,255}$/.test(id))return false;
  try{
    const {header:h,claims:c,signature}=federatedJWT(secret),now=Math.floor(Date.now()/1000);
    return h.alg==='ES256'&&/^[A-Z0-9]{10}$/.test(h.kid)&&signature.length===64&&
      /^[A-Z0-9]{10}$/.test(c.iss)&&c.sub===id&&c.aud==='https://appleid.apple.com'&&
      Number.isInteger(c.iat)&&Number.isInteger(c.exp)&&c.iat<=now+30&&
      c.exp>now+60&&c.exp>c.iat&&c.exp-c.iat<=15777000;
  }catch{return false}
}
export function federatedProviders(env){
  const result=[];
  if(typeof env?.GOOGLE_CLIENT_ID==='string'&&/^[\w-]{1,255}\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID)&&
     typeof env.GOOGLE_CLIENT_SECRET==='string'&&/^\S{16,512}$/.test(env.GOOGLE_CLIENT_SECRET))result.push('google');
  if(federatedAppleReady(env?.APPLE_CLIENT_ID,env?.APPLE_CLIENT_SECRET))result.push('apple');
  return result;
}
function federatedConfig(provider,env,origin,values){
  if(!federatedProviders(env).includes(provider)||typeof origin!=='string'||!origin.startsWith('https://')||
     new URL(origin).origin!==origin||
     !values.every(s=>typeof s==='string'&&/^[\w-]{43,128}$/.test(s)))throw federatedError();
  const prefix=provider.toUpperCase();
  return {...federatedEndpoints[provider],client_id:env[prefix+'_CLIENT_ID'],client_secret:env[prefix+'_CLIENT_SECRET'],
    redirect_uri:origin+'/api/auth/callback/'+provider};
}
export async function federatedStart(provider,env,origin,{state,nonce,verifier}){
  const {authorize,client_id,redirect_uri}=federatedConfig(provider,env,origin,[state,nonce,verifier]);
  const url=new URL(authorize);
  const params={client_id,redirect_uri,response_type:'code',state,nonce};
  if(provider==='google'){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
    Object.assign(params,{scope:'openid email',code_challenge_method:'S256',code_challenge:federatedEncode(hash)});
  }else{
    // No Apple name or email scope is needed for a stable subject.
    params.response_mode='form_post';
  }
  url.search=new URLSearchParams(params).toString();
  return url.href;
}

async function federatedFetch(url,body){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const headers={accept:'application/json'};
    if(body)headers['content-type']='application/x-www-form-urlencoded';
    const r=await fetch(url,{method:body?'POST':'GET',headers,body,redirect:'error',
      credentials:'omit',signal:controller.signal});
    if(!r.ok)throw federatedError();
    return await r.json();
  }finally{clearTimeout(timeout)}
}
async function federatedVerify(token,config,nonce){
  const {header:h,claims:c,signature,input}=federatedJWT(token);
  if(h.alg!=='RS256'||typeof h.kid!=='string'||!h.kid||h.kid.length>128||h.crit!==undefined||h.b64!==undefined)
    throw federatedError();
  const {keys}=await federatedFetch(config.keys);
  const jwk=keys.find(k=>k.kid===h.kid&&k.kty==='RSA'&&(!k.use||k.use==='sig')&&(!k.alg||k.alg==='RS256'));
  if(!jwk)throw federatedError();
  const algorithm='RSASSA-PKCS1-v1_5';
  const key=await crypto.subtle.importKey('jwk',jwk,{name:algorithm,hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify(algorithm,key,signature,input))throw federatedError();
  const now=Math.floor(Date.now()/1000);
  if(!config.issuers.includes(c.iss)||c.aud!==config.client_id||c.nonce!==nonce||
     (c.azp!==undefined&&c.azp!==config.client_id)||
     !Number.isInteger(c.exp)||c.exp<=now||!Number.isInteger(c.iat)||c.iat>now+30||c.iat<now-600||c.iat>=c.exp||
     (c.nbf!==undefined&&(!Number.isInteger(c.nbf)||c.nbf>now+30))||
     typeof c.sub!=='string'||!/^[\x21-\x7E]{1,255}$/.test(c.sub))throw federatedError();
  return c.sub;
}
export async function federatedFinish(provider,env,origin,{code,nonce,verifier}){
  try{
    const config=federatedConfig(provider,env,origin,[nonce,verifier]);
    if(typeof code!=='string'||!/^[\x21-\x7e]{1,4096}$/.test(code))throw federatedError();
    const {client_id,client_secret,redirect_uri}=config;
    const data=new URLSearchParams({grant_type:'authorization_code',code,client_id,client_secret,redirect_uri});
    if(provider==='google')data.set('code_verifier',verifier);
    const result=await federatedFetch(config.token,data.toString());
    if(result.error)throw federatedError();
    // Never trust callback names, email addresses or browser-supplied ID tokens.
    // Only return the subject of the provider-signed token from the exchange.
    return await federatedVerify(result.id_token,config,nonce);
  }catch{throw federatedError()} // Do not pass through any provider data or parser messages.
}
