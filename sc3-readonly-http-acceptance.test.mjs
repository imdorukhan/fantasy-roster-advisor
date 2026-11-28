import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';
import {createReadonlyDepthCache} from './sc3-depth-readonly-cache.mjs';
import {readCachedTeamDepth,readCachedPlayerDepth,attachCachedDepth,readonlyDepthEnabled} from './sc3-depth-cache-consumers.mjs';
import {teams,positions,depthJsonSource,depthSource} from './sc3-depth-store.mjs';
const base=Date.parse('2026-11-26T12:00:00Z');
const player={yahooId:'1',name:'Fixture Guard',nbaTeam:'CLE'};
const batch=now=>({source:depthJsonSource,provenance:'ESPN_TEAM_DEPTH_JSON_V1',readOnly:true,injuryMarkerCoverage:'UNVERIFIED',observedAt:new Date(now).toISOString(),rows:teams.flatMap((team,i)=>positions.map((position,j)=>({nba_team:team,position,rank:1,espn_id:String(i*5+j+1),player_name:'Fixture '+i+' '+j,rankSource:'ESPN_TEAM_DEPTH_JSON_V1',injuryMarkerVerified:false,injury_marker:null,injuryStatuses:[],sourceTimestamp:new Date(now).toISOString()})))});
const espnId=String(teams.indexOf('CLE')*5+1),waiverId=String(teams.indexOf('CLE')*5+2);
test('loopback HTTP fixture exercises actual cache consumers, flag rollback and stale exclusion',async()=>{
 let now=base,calls=0,fail=false,enabled=true;
 const reader=createReadonlyDepthCache({clock:()=>now,collect:async()=>{calls++;if(fail)throw Error('fixture unavailable');return batch(now)}});
 const opts=()=>({reader,now});
 const server=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1');
   let data;
   if(url.pathname==='/depth'){
    data=readonlyDepthEnabled({SC3_DEPTH_JSON_READONLY:enabled?'1':'0'})?await readCachedTeamDepth(url.searchParams.get('team'),opts()):{source:depthSource,status:'LEGACY_FIXTURE',rows:[]};
   }else if(url.pathname==='/player')data={depth:await readCachedPlayerDepth(player,espnId,opts())};
   else if(url.pathname==='/streaming')data=await attachCachedDepth({freeAgents:{players:[player]},waivers:{players:[{...player,yahooId:'2'}]}},[{yahoo_id:'1',espn_id:espnId,status:'verified'},{yahoo_id:'2',espn_id:waiverId,status:'verified'}],opts());
   else {res.writeHead(404);res.end();return;}
   res.writeHead(200,{'content-type':'application/json','cache-control':'private, no-store'});res.end(JSON.stringify(data));
  }catch{res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:'fixture rejected'}))}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const get=async path=>{const r=await fetch(origin+path);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');return r.json()};
 try{
  const [d,p,s]=await Promise.all([get('/depth?team=CLE'),get('/player'),get('/streaming')]);
  assert.equal(d.status,'FRESH');assert.equal(d.rows.length,5);assert.equal(p.depth.length,1);assert.equal(s.freeAgents.players[0].depthRanks.length,1);assert.equal(s.waivers.players[0].depthRanks.length,1);assert.equal(calls,1);
  enabled=false;assert.equal((await get('/depth?team=CLE')).source,depthSource);assert.equal(calls,1);enabled=true;
  fail=true;now+=300001;assert.equal((await get('/depth?team=CLE')).status,'STALE_FALLBACK');assert.deepEqual((await get('/player')).depth,[]);
  const stale=await get('/streaming');assert.deepEqual(stale.freeAgents.players[0].depthRanks,[]);assert.deepEqual(stale.waivers.players[0].depthRanks,[]);
  now=base+26*3600000+1;assert.equal((await get('/depth?team=CLE')).status,'UNAVAILABLE');
  assert.equal((await fetch(origin+'/depth?team=INVALID')).status,400);
  console.log('HTTP_FIXTURE PASS fresh/stale/unavailable, player/FA/waivers, flag on/off/on; upstream collections='+calls);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
});
test('100 concurrent cache reads coalesce into one collection',async()=>{
 let calls=0;const reader=createReadonlyDepthCache({clock:()=>base,collect:async()=>{calls++;await new Promise(r=>setTimeout(r,25));return batch(base)}});
 const before=process.memoryUsage().rss,t=performance.now();
 const results=await Promise.all(Array.from({length:100},(_,i)=>reader.read(teams[i%30])));
 assert.equal(calls,1);assert.ok(results.every(r=>r.status==='FRESH'&&r.rows.length===5));
 console.log('LOAD_FIXTURE '+JSON.stringify({requests:100,collections:calls,ms:Math.round(performance.now()-t),rssBefore:before,rssAfter:process.memoryUsage().rss}));
});
