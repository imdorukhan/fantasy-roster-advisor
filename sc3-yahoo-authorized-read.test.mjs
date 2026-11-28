import test from 'node:test';import assert from 'node:assert/strict';
import {authorizedNativeReader} from './sc3-yahoo-authorized-read.mjs';
import {createYahooSessionClient} from './yahoo-session-client.mjs';
const instant=Date.parse('2026-11-26T20:00:00Z'),now=()=>new Date(instant);
const env={VERCEL_ENV:'production',SC3_SHARED_DB:'1',SC3_PRODUCTION_READS:'1',SC3_YAHOO_NATIVE_READ:'1'};
const req={method:'GET',headers:{cookie:'yahoo_session='+'a'.repeat(43)}};
const ids=Array.from({length:538},(_,i)=>String(30000+i));
const values={'FG%':.5,'FT%':.8,'3PM':1,PTS:12,REB:3,AST:4,STL:1,BLK:1,TO:2,FGM:4,FGA:8,FTM:4,FTA:5,GP:8,MPG:25};
const cats=Object.keys(values).map((name,i)=>({stat:{stat_id:i+1,name}}));
function fixture({failAt=Infinity,expires=instant+3600000,team='478.l.85892.t.5',delay=false}={}){
 const calls={reads:0,load:0,refresh:0,pauses:0};
 const owner={hash:'fixture',tokens:{access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_at:expires}};
 const options={req,env,now,reserveOwnerBudget:async()=>true,sleep:async()=>{calls.pauses++},loadSession:async()=>{calls.load++;return owner},findTeams:r=>r,
 createClient:o=>createYahooSessionClient(o,{now:()=>instant,store:{claim:async()=>{calls.refresh++;throw Error('forbidden')}},exchange:async()=>{calls.refresh++;throw Error('forbidden')},read:async(_token,path,{signal}={})=>{
 calls.reads++;assert.ok(signal);
 if(delay)await new Promise(r=>setTimeout(r,5));
 if(calls.reads===failAt)throw Object.assign(Error('fixture'),{status:429});
 if(path.startsWith('users;'))return [{key:team}];
 if(path.startsWith('game/'))return cats;
 return path.match(/player_keys=([^/]+)/)[1].split(',').map(key=>({player:[[{player_id:key.split('.').at(-1)},{player_key:key}],{player_stats:{coverage_type:'average_season',stats:Object.values(values).map((value,i)=>({stat:{stat_id:i+1,value}}))}}]}));
 }})};
 return {options,calls};
}
test('authorized read is opt-in and never uses preview or malformed session',()=>{
 const {options}=fixture();
 for(const bad of [{...options,env:{...env,VERCEL_ENV:'preview'}},{...options,env:{...env,SC3_YAHOO_NATIVE_READ:'0'}},{...options,req:{method:'GET',headers:{}}}])assert.equal(authorizedNativeReader(bad),null);
});
test('538 IDs share one authorized batch flight with 24 total requests',async()=>{
 const {options,calls}=fixture({delay:true}),reader=authorizedNativeReader(options);
 const [a,b]=await Promise.all([reader(ids),reader([...ids].reverse())]);
 assert.equal(a.returned,538);assert.equal(b.returned,538);assert.equal(calls.load,1);assert.equal(calls.reads,24);assert.equal(calls.pauses,23);assert.equal(calls.refresh,0);
});
test('partial coverage halts at rate limit and retains all requested IDs',async()=>{
 const {options,calls}=fixture({failAt:4}),r=await authorizedNativeReader(options)(ids);
 assert.equal(r.returned,25);assert.equal(r.players.length,538);assert.equal(r.missingIds.length,513);assert.equal(r.halted,true);assert.equal(calls.reads,4);assert.equal(calls.refresh,0);
});
test('expired access and wrong league fail closed',async()=>{
 for(const args of [{expires:instant-1},{team:'478.l.999.t.5'}]){
  const {options,calls}=fixture(args);assert.equal(await authorizedNativeReader(options)(ids),null);assert.equal(calls.refresh,0);assert.ok(calls.reads<=1);
 }
});
test('no-refresh client propagates 401 without claim or retry',async()=>{
 let reads=0,refresh=0;
 const c=createYahooSessionClient({hash:'fixture',tokens:{access_token:'fixture',refresh_token:'fixture',expires_at:instant+3600000}},{now:()=>instant,store:{claim:async()=>{refresh++}},exchange:async()=>{refresh++},read:async()=>{reads++;throw Object.assign(Error('fixture'),{status:401})}});
 await assert.rejects(c.readWithoutRefresh('fixture'),e=>e.status===401);assert.equal(reads,1);assert.equal(refresh,0);
});

test('deadline returns unavailable and prevents subsequent requests even if transport ignores abort',async()=>{
 const {options,calls}=fixture();let release;
 options.timeoutMs=15;
 options.loadSession=async()=>{calls.load++;return await new Promise(r=>{release=r})};
 const reader=authorizedNativeReader(options);
 assert.equal(await reader(ids),null);
 assert.equal(await reader(ids),null);assert.equal(calls.load,1);
 release(null);await new Promise(r=>setImmediate(r));
 assert.equal(calls.reads,0);assert.equal(calls.refresh,0);
});

test('missing or failed durable budget denies upstream access',async()=>{
 const {options,calls}=fixture();
 assert.equal(authorizedNativeReader({...options,reserveOwnerBudget:undefined}),null);
 for(const reserveOwnerBudget of [async()=>false,async()=>{throw Error('unavailable')}])assert.equal(await authorizedNativeReader({...options,reserveOwnerBudget})(ids),null);
 assert.equal(calls.reads,0);assert.equal(calls.refresh,0);
});
