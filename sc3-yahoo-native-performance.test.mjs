import test from 'node:test';import assert from 'node:assert/strict';
import {loadYahooNativePerformance,nativeYahooRecords} from './sc3-yahoo-native-performance.mjs';
const stamp='2026-11-26T20:00:00Z',now=()=>new Date(stamp);
const values={'FG%':.5,'FT%':.8,'3PM':1,PTS:12,REB:3,AST:4,STL:1,BLK:1,TO:2,FGM:4,FGA:8,FTM:4,FTA:5,GP:8,MPG:25};
const cats=Object.keys(values).map((name,i)=>({stat:{stat_id:i+1,name}}));
const node=id=>({player:[[{player_id:id},{player_key:'478.p.'+id},{eligible_positions:[{position:'SG'}]},{status:'GTD'}],{player_stats:{coverage_type:'average_season',stats:Object.values(values).map((value,i)=>({stat:{stat_id:i+1,value}}))}}]});
const ids=Array.from({length:538},(_,i)=>String(30000+i));
const batchIds=p=>p.match(/player_keys=([^/]+)/)[1].split(',').map(x=>x.split('.').at(-1));
test('538 Yahoo IDs, 22 batches, one catalog, bounded pacing and no ESPN',async()=>{
 const paths=[],pauses=[];
 const r=await loadYahooNativePerformance({ids,now,sleep:async ms=>pauses.push(ms),read:async p=>{paths.push(p);return p.startsWith('game/')?cats:batchIds(p).map(node);}});
 assert.equal(r.requests,23);assert.equal(r.returned,538);assert.equal(r.ready,538);assert.equal(pauses.length,22);assert.ok(pauses.every(x=>x>=300));assert.equal(paths.slice(1).flatMap(batchIds).length,538);assert.equal(r.players[537].status,'GTD');assert.equal(nativeYahooRecords(r,ids,now()).size,538);
 assert.equal(nativeYahooRecords(r,ids,new Date('2026-11-29')).size,0);
 assert.equal(nativeYahooRecords({...r,gameKey:'999'},ids,now()).size,0);
 assert.equal(nativeYahooRecords({...r,players:[...r.players,r.players[0]]},ids,now()).size,537);
});
test('rate limit stops subsequent batches and retains missing IDs',async()=>{
 let count=0;const r=await loadYahooNativePerformance({ids,now,sleep:async()=>{},read:async p=>{count++;if(count===3)throw Object.assign(Error('limit'),{status:429});return p.startsWith('game/')?cats:batchIds(p).map(node);}});
 assert.equal(count,3);assert.equal(r.returned,25);assert.equal(r.missingIds.length,513);assert.equal(r.halted,true);
});
test('wrong game key, duplicate player and duplicate stat fail closed',async()=>{
 const r=await loadYahooNativePerformance({ids:ids.slice(0,4),now,sleep:async()=>{},read:async p=>{
 if(p.startsWith('game/'))return cats;
 const a=node(ids[0]),b=node(ids[1]),c=node(ids[2]);a.player[0][1].player_key='999.p.'+ids[0];c.player[1].player_stats.stats.push(c.player[1].player_stats.stats[0]);return [a,b,b,c,node(ids[3])];
 }});assert.equal(r.returned,1);assert.equal(r.players[3].ready,true);
});
