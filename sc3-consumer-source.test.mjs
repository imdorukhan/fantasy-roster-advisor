import test from 'node:test';import assert from 'node:assert/strict';import {attachVerifiedDepth} from './sc3-verified-depth.mjs';import {depthSource,depthJsonSource,filterPlayerDepth,teams,positions} from './sc3-depth-store.mjs';import {buildInjuryEvidence} from './sc3-injury-evidence.mjs';import {semanticDepthDigest} from './sc3-depth-json.mjs';import {canonicalizeDepthAliases} from './sc3-catalog-recovery.mjs';
const now=Date.parse('2026-11-26T12:00:00Z'), stamp='2026-11-26T11:00:00Z';
const player={yahooId:'10',name:'Fixture Player',nbaTeam:'CLE',status:'Q',slot:'PG'};
const row={yahoo_id:'10',espn_id:'123',status:'verified',nba_team:'CLE',position:'PG',rank:1,observed_at:stamp,source:depthSource,injury_marker:'IL'};
const json={...row,source:depthJsonSource,injury_marker:null};
const read=rows=>attachVerifiedDepth({freeAgents:{count:1,players:[player]}},rows,now).freeAgents.players[0].depthRanks;
test('FA reader accepts verified ranks from either source but rejects mixed sources and missing provenance',()=>{
 assert.equal(read([row])[0].injuryMarkerVerified,true);assert.equal(read([json])[0].injuryMarkerVerified,false);
 assert.equal(read([row,{...json,position:'SG'}]).length,0);
 assert.equal(read([{...row,source:undefined}]).length,0);
 assert.equal(read([{...json,injury_marker:'IL'}]).length,0);
});
test('local source switch and rollback preserve correct injury semantics; no mixed snapshots',()=>{
 for(const [r,v] of [[row,true],[json,null],[{...row,injury_marker:null},false],[row,true]]){
 const e=buildInjuryEvidence([player],[r],stamp,now);assert.equal(e.players[0].espnDepthIL,v);assert.equal(e.players[0].espnDepthVerified,true);
 }
 assert.equal(buildInjuryEvidence([player],[row,{...json,position:'SG'}],stamp,now).players[0].espnDepthIL,null);
});
test('Player Evaluation rejects stale, unknown and mixed depth sources',()=>{
 assert.equal(filterPlayerDepth([json],'CLE',now)[0].injuryMarkerVerified,false);
 assert.equal(filterPlayerDepth([row],'CLE',now)[0].injuryMarkerVerified,true);
 for(const rows of [[{...row,source:'unknown'}],[{...row,observed_at:'2026-11-23T00:00:00Z'}],[row,{...json,position:'SG'}]])assert.equal(filterPlayerDepth(rows,'CLE',now).length,0);
});
test('Waiver alias recovery remains HTML-only; JSON cannot authorize alias linkage',()=>{
 const p={...player,name:'Alias'},catalog=[{espnId:'123',name:'Canonical',team:'CLE',birthDate:'2000-01-01'}],d={...row,player_name:'Alias'};
 assert.equal(canonicalizeDepthAliases([p],catalog,[d],new Date(now))[0].name,'Canonical');
 assert.equal(canonicalizeDepthAliases([p],catalog,[{...d,source:depthJsonSource}],new Date(now))[0].name,'Alias');
});
test('semantic digest ignores response timestamp and order but detects rank identity and injury changes',()=>{
 const rows=teams.flatMap((team,i)=>positions.map((position,j)=>({nba_team:team,position,rank:1,espn_id:String(i*5+j+1),player_name:'Fixture '+i+' '+j,rankSource:'ESPN_TEAM_DEPTH_JSON_V1',injuryMarkerVerified:false,injury_marker:null,injuryStatuses:[],sourceTimestamp:stamp})));
 const a=semanticDepthDigest(rows);assert.equal(a,semanticDepthDigest([...rows].reverse().map(r=>({...r,sourceTimestamp:new Date(now).toISOString()}))));
 assert.notEqual(a,semanticDepthDigest(rows.map((r,i)=>i===0?{...r,espn_id:'999'}:r)));
 assert.notEqual(a,semanticDepthDigest(rows.map((r,i)=>i===0?{...r,injuryStatuses:['Out']}:r)));
});
