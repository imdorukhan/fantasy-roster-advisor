import test from 'node:test';import assert from 'node:assert/strict';import {teams,positions} from './sc3-depth-store.mjs';import {parseJsonDepth,collectJsonDepth} from './sc3-depth-json.mjs';
const now=new Date('2026-11-26T12:00:00Z');
const fixture=()=>teams.map((team,i)=>({team,data:{team:{abbreviation:team==='UTA'?'UTAH':team},timestamp:now.toISOString(),season:{year:2027},depthchart:[{positions:Object.fromEntries(positions.map((p,j)=>[p.toLowerCase(),{athletes:[{id:String(i*5+j+1),displayName:'Fixture '+i+' '+j,injuries:[{status:'Out'}]}]}]))}]}}));
test('complete JSON coverage preserves rank and does not map Out to IL',()=>{const r=parseJsonDepth(fixture(),{now});assert.equal(r.length,150);assert.ok(r.every(x=>x.rank===1&&x.injury_marker===null&&x.injuryMarkerVerified===false));});
test('missing or duplicate teams rejected',()=>{const f=fixture();assert.throws(()=>parseJsonDepth(f.slice(1),{now}));f[1]=f[0];assert.throws(()=>parseJsonDepth(f,{now}));});
test('duplicate athlete and changed schema rejected',()=>{const f=fixture();f[0].data.depthchart[0].positions.pg.athletes.push(f[0].data.depthchart[0].positions.pg.athletes[0]);assert.throws(()=>parseJsonDepth(f,{now}),/Duplicate/);const g=fixture();delete g[0].data.depthchart[0].positions.pg;assert.throws(()=>parseJsonDepth(g,{now}),/schema/);});
test('collector uses Utah alias and fails closed on upstream timeout',async()=>{const f=fixture(),calls=[];const r=await collectJsonDepth({now,fetcher:async(u,o)=>{calls.push(u);assert.equal(o.redirect,'error');const slug=u.split('/').at(-2);return new Response(JSON.stringify(f.find(x=>(x.team==='UTA'?'utah':x.team.toLowerCase())===slug).data))}});assert.equal(calls.length,30);assert.equal(r.rows.length,150);await assert.rejects(collectJsonDepth({now,fetcher:async()=>{throw new DOMException('timeout','TimeoutError')}}),/timeout/);});
import {depthSync,saveDepth} from './sc3-depth-sync.mjs';
test('wrong season, stale timestamp and future timestamp rejected',()=>{
 for(const change of [d=>d.season.year=2026,d=>d.timestamp='2026-11-24T12:00:00Z',d=>d.timestamp='2026-11-26T12:02:00Z']){const f=fixture();change(f[0].data);assert.throws(()=>parseJsonDepth(f,{now}),/season|timestamp/);}
});
test('declared and streamed oversized responses rejected',async()=>{
 for(const response of [()=>new Response('{}',{headers:{'content-length':'524289'}}),()=>new Response('x'.repeat(524289))])await assert.rejects(collectJsonDepth({now,fetcher:async()=>response()}),/body too large/);
});
test('JSON shadow success and invalid data preserve previous snapshot even when writer enabled',async()=>{
 const f=fixture();
 const batch=await collectJsonDepth({now,fetcher:async u=>new Response(JSON.stringify(f.find(x=>(x.team==='UTA'?'utah':x.team.toLowerCase())===u.split('/').at(-2)).data))});
 const env={CRON_SECRET:'fixture-only-value-32-characters-long',SC3_SHARED_DB:'1',SC3_DEPTH_SYNC_ENABLED:'1',SC3_DEPTH_SYNC_WRITE:'1',SC3_DEPTH_JSON_SHADOW:'1'};
 const snapshot=[{rank:1,injury_marker:'IL'}],before=JSON.stringify(snapshot);
 let writes=0,verifies=0;
 for(const [collectJson,expected] of [[async()=>batch,200],[async()=>({...batch,rows:batch.rows.slice(1)}),503],[async()=>({...batch,provenance:'wrong'}),503],[async()=>{throw Error('timeout')},503]]){
 const res={setHeader(){},status(n){this.code=n;return this},json(b){this.body=b;return this}};
 await depthSync({method:'GET',headers:{authorization:'Bearer '+env.CRON_SECRET}},res,{env,collectJson,save:async()=>{writes++;snapshot.length=0},verify:async()=>{verifies++},log:()=>{}});
 assert.equal(res.code,expected);assert.equal(res.body.snapshotWrites,0);assert.equal(res.body.committed,false);
 }
 assert.equal(writes,0);assert.equal(verifies,0);assert.equal(JSON.stringify(snapshot),before);
 await assert.rejects(saveDepth(batch,{transaction:()=>assert.fail('JSON cannot enter legacy transaction')}),/invalid_observation/);
});
