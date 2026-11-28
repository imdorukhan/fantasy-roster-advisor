import test from 'node:test';import assert from 'node:assert/strict';
import {readCachedPlayerDepth,attachCachedDepth,readCachedTeamDepth,readonlyDepthEnabled} from './sc3-depth-cache-consumers.mjs';
import {createReadonlyDepthCache} from './sc3-depth-readonly-cache.mjs';
import {depthJsonSource} from './sc3-depth-store.mjs';
const now=Date.parse('2026-11-26T12:00:00Z'),stamp=new Date(now).toISOString();
const player={yahooId:'1',name:'Fixture',nbaTeam:'CLE'};
const result={status:'FRESH',source:depthJsonSource,observedAt:stamp,rows:[{espnAthleteId:'123',position:'PG',rank:1,source:depthJsonSource,sourceTimestamp:stamp,injuryMarker:null,injuryMarkerVerified:false}]};
const reader=(over={})=>({read:async()=>({...result,...over})});
test('feature opt-in only and fresh exact identity player depth',async()=>{assert.equal(readonlyDepthEnabled({}),false);assert.equal(readonlyDepthEnabled({SC3_DEPTH_JSON_READONLY:'1'}),true);assert.equal((await readCachedPlayerDepth(player,'123',{reader:reader(),now}))[0].rank,1);assert.deepEqual(await readCachedPlayerDepth(player,'999',{reader:reader(),now}),[])});
test('stale cache display only, never player ranking',async()=>{const r=reader({status:'STALE_FALLBACK'});assert.equal((await readCachedTeamDepth('CLE',{reader:r})).displayOnly,true);assert.deepEqual(await readCachedPlayerDepth(player,'123',{reader:r,now}),[])});
test('FA and waiver exact verified links, no stale or ambiguous depth',async()=>{const s={freeAgents:{players:[player]},waivers:{players:[{...player,yahooId:'2'}]}};const links=[{yahoo_id:'1',espn_id:'123',status:'verified'},{yahoo_id:'2',espn_id:'124',status:'verified'}];const r=reader({rows:[...result.rows,{...result.rows[0],espnAthleteId:'124'}]});const a=await attachCachedDepth(s,links,{reader:r,now});assert.equal(a.freeAgents.players[0].depthRanks.length,1);assert.equal(a.waivers.players[0].depthRanks.length,1);assert.equal(a.depthCoverage.displayOnly,true);const b=await attachCachedDepth(s,links,{reader:reader({status:'STALE_FALLBACK'}),now});assert.equal(b.freeAgents.players[0].depthRanks.length,0);assert.equal(b.waivers.players[0].depthRanks.length,0);const c=await attachCachedDepth(s,[...links,{...links[0]}],{reader:r,now});assert.equal(c.freeAgents.players[0].depthRanks.length,0)});
test('cold starts isolate instances, concurrent failure coalesced',async()=>{let calls=0;const opts={clock:()=>now,collect:async()=>{calls++;throw Error('fixture')}};const a=createReadonlyDepthCache(opts),b=createReadonlyDepthCache(opts);const out=await Promise.all([a.read('CLE'),a.read('GS'),b.read('UTA')]);assert.equal(calls,2);assert.ok(out.every(x=>x.status==='UNAVAILABLE'));await a.read('CLE');assert.equal(calls,2)});
test('coverage counts match FA UI contract and do not count waiver players',async()=>{const s={freeAgents:{players:[player,{...player,yahooId:'3'}]},waivers:{players:[{...player,yahooId:'2'}]}};const links=[{yahoo_id:'1',espn_id:'123',status:'verified'},{yahoo_id:'2',espn_id:'124',status:'verified'}];const a=await attachCachedDepth(s,links,{reader:reader({rows:[...result.rows,{...result.rows[0],espnAthleteId:'124'}]}),now});assert.equal(a.depthCoverage.verifiedPlayers,1);assert.equal(a.depthCoverage.totalPlayers,2);const b=await attachCachedDepth(s,links,{reader:reader({status:'STALE_FALLBACK'}),now});assert.equal(b.depthCoverage.verifiedPlayers,0);assert.equal(b.depthCoverage.totalPlayers,2);});
test('cold cache collection advances clock before freshness checks',async()=>{
 let t=now;
 const later=new Date(now+2000).toISOString();
 const r={read:async()=>{t=now+2000;return {...result,observedAt:later,rows:result.rows.map(x=>({...x,sourceTimestamp:later}))}}};
 const clock=()=>t;
 assert.equal((await readCachedPlayerDepth(player,'123',{reader:r,clock})).length,1);
 t=now;
 const out=await attachCachedDepth({freeAgents:{players:[player]},waivers:{players:[]}},[{yahoo_id:'1',espn_id:'123',status:'verified'}],{reader:r,clock});
 assert.equal(out.freeAgents.players[0].depthRanks.length,1);
 assert.equal(out.depthCoverage.queryAvailable,true);
 assert.deepEqual(await readCachedPlayerDepth(player,'123',{reader:r,now}),[]);
});
test('coverage fails closed on stale unavailable rejected or invalid observation',async()=>{
 const s={freeAgents:{players:[player]},waivers:{players:[]}},links=[{yahoo_id:'1',espn_id:'123',status:'verified'}];
 for(const r of [reader({status:'STALE_FALLBACK'}),reader({status:'UNAVAILABLE',rows:[]}),reader({observedAt:'invalid'}),{read:async()=>{throw Error('fixture')}}]){
  const a=await attachCachedDepth(s,links,{reader:r,now});
  assert.equal(a.depthCoverage.queryAvailable,false);
  assert.equal(a.depthCoverage.verifiedPlayers,0);
 }
 const a=await attachCachedDepth(s,[],{reader:reader(),now});
 assert.equal(a.depthCoverage.queryAvailable,false);
 const b=await attachCachedDepth(s,links,{reader:reader({rows:[{...result.rows[0],espnAthleteId:'999'}]}),now});
 assert.equal(b.depthCoverage.queryAvailable,true);
 assert.equal(b.depthCoverage.verifiedPlayers,0);
});
