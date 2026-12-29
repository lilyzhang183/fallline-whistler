import test from 'node:test';
import assert from 'node:assert/strict';
import {federatedProviders,federatedStart,federatedFinish} from './federated.mjs';

// Tests use only ephemeral keys, in-memory responses and reserved example hosts.
const origin='https://ski.example';
const random=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const now=Math.floor(Date.now()/1000);
const args={state:random(),nonce:random(),verifier:random(),code:'4/'+random()};
const rsa='RSASSA-PKCS1-v1_5';
const keys=await crypto.subtle.generateKey({name:rsa,modulusLength:2048,
  publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const appleKey=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'test',alg:'RS256',use:'sig'};
const appleId='example.ski.web';
const googleId='123-test.apps.googleusercontent.com';
const part=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
async function jwt(algorithm,key,header,claims){
  const input=part(header)+'.'+part(claims);
  const sig=await crypto.subtle.sign(algorithm,key,Buffer.from(input));
  return input+'.'+Buffer.from(sig).toString('base64url');
}
const secret=fields=>jwt({name:'ECDSA',hash:'SHA-256'},appleKey.privateKey,{alg:'ES256',kid:'ABCDEFGHIJ'},
  {iss:'KLMNOPQRST',iat:now,exp:now+3600,aud:'https://appleid.apple.com',sub:appleId,...fields});
const env={GOOGLE_CLIENT_ID:googleId,GOOGLE_CLIENT_SECRET:random(),APPLE_CLIENT_ID:appleId,APPLE_CLIENT_SECRET:await secret()};
const hosts={
  google:['https://accounts.google.com','https://oauth2.googleapis.com/token','https://www.googleapis.com/oauth2/v3/certs'],
  apple:['https://appleid.apple.com','https://appleid.apple.com/auth/token','https://appleid.apple.com/auth/keys']
};
const signed=(provider,claims={},header={})=>jwt(rsa,keys.privateKey,{alg:'RS256',kid:'test',...header},
  {iss:hosts[provider][0],sub:'skier42',email:'ignored@example.org',nonce:args.nonce,iat:now,exp:now+3600,
   aud:env[provider.toUpperCase()+'_CLIENT_ID'],...claims});

test('unconfigured, incomplete and expired provider configurations stay hidden',async()=>{
  assert.deepEqual(federatedProviders(),[]);
  assert.deepEqual(federatedProviders({APPLE_CLIENT_ID:appleId,GOOGLE_CLIENT_SECRET:random()}),[]);
  for(const bad of ['invalid',await secret({iat:now-7200,exp:now-3600}),await secret({sub:'another.app'}),
                    await secret({exp:now+15777001})]){
    assert.deepEqual(federatedProviders({...env,APPLE_CLIENT_SECRET:bad}),['google']);
  }
  assert.deepEqual(federatedProviders({...env,GOOGLE_CLIENT_ID:''}),['apple']);
  assert.deepEqual(federatedProviders(env),['google','apple']);
  await assert.rejects(federatedStart('other',env,origin,args));
  await assert.rejects(federatedStart('google',{},origin,args));
  await assert.rejects(federatedStart('apple',env,'http://ski.example',args));
  await assert.rejects(federatedStart('google',env,origin,{...args,state:''}));
});

for(const provider of ['google','apple']){
  test(provider+' uses a fixed origin, code flow, server-only secret and a verified ID token',async t=>{
    const [issuer,token,certs]=hosts[provider];
    const redirect=origin+'/api/auth/callback/'+provider;
    const client=env[provider.toUpperCase()+'_CLIENT_ID'],secret=env[provider.toUpperCase()+'_CLIENT_SECRET'];
    const auth=new URL(await federatedStart(provider,env,origin,args)),p=auth.searchParams;
    assert.equal(auth.origin,issuer);
    assert.equal(p.get('client_id'),client);
    assert.equal(p.get('state'),args.state);
    assert.equal(p.get('nonce'),args.nonce);
    assert.equal(p.get('redirect_uri'),redirect);
    assert.equal(p.get('response_type'),'code');
    assert.ok(!auth.href.includes(secret)&&!auth.href.includes(args.verifier));
    if(provider==='google'){
      assert.equal(p.get('code_challenge_method'),'S256');
      const hash=await crypto.subtle.digest('SHA-256',Buffer.from(args.verifier));
      assert.equal(p.get('code_challenge'),Buffer.from(hash).toString('base64url'));
    }else{
      assert.equal(p.get('response_mode'),'form_post');
      assert.equal(p.has('scope'),false);
    }
    const calls=[];
    const idToken=await signed(provider);
    t.mock.method(globalThis,'fetch',async (url,init)=>{
      calls.push([url,init]);
      return Response.json(url===token?{id_token:idToken}:{keys:[jwk]});
    });
    assert.equal(await federatedFinish(provider,env,origin,args),'skier42');
    assert.deepEqual(calls.map(([url])=>url),[token,certs]);
    for(const [,init] of calls){
      assert.equal(init.redirect,'error');
      assert.equal(init.credentials,'omit');
    }
    assert.equal(calls[0][1].method,'POST');
    assert.equal(calls[1][1].body,undefined);
    const form=new URLSearchParams(calls[0][1].body);
    assert.equal(form.get('grant_type'),'authorization_code');
    assert.equal(form.get('code'),args.code);
    assert.equal(form.get('client_id'),client);
    assert.equal(form.get('client_secret'),secret);
    assert.equal(form.get('redirect_uri'),redirect);
    assert.equal(form.get('code_verifier'),provider==='google'?args.verifier:null);
  });
}

test('unusable provider responses fail closed without exposing the code or provider message',async t=>{
  let result;
  t.mock.method(globalThis,'fetch',async url=>url===hosts.google[1]?Response.json(result):Response.json({keys:[jwk]}));
  const valid=await signed('google');
  const [header,body,signature]=valid.split('.');
  const changed={...JSON.parse(Buffer.from(body,'base64url')),sub:'different-user'};
  const cases=[{error:args.code},{id_token:'malformed'},
    {id_token:await signed('google',{},{kid:'unknown'})},
    {id_token:await signed('google',{},{alg:'ES256'})},
    {id_token:header+'.'+part(changed)+'.'+signature}];
  for(const bad of [{aud:appleId},{azp:appleId},{iss:hosts.apple[0]},{sub:''},{nonce:undefined},
    {nonce:random()},{exp:now-5},{iat:now+600},{iat:now-1000},{nbf:now+900}])
    cases.push({id_token:await signed('google',bad)});
  for(result of cases)await assert.rejects(federatedFinish('google',env,origin,args),
    {message:'Could not verify sign-in. Please try again.'});
});
