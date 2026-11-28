import test from 'node:test';import assert from 'node:assert/strict';
import {createLocalDepthStore} from './sc3-depth-local-snapshot.mjs';
import {teams,positions,depthJsonSource} from './sc3-depth-store.mjs';
import {jsonDepthProvenance} from './sc3-depth-json.mjs';
const now=Date.parse('2026-11-26T12:00:00Z');
const batch=(offset=0)=>({source:depthJsonSource,provenance:jsonDepthProvenance,readOnly:true,injuryMarkerCoverage:'UNVERIFIED',observedAt:new Date(now+offset).toISOString(),rows:teams.flatMap((t,i)=>positions.map((p,j)=>({nba_team:t,position:p,rank:1,espn_id:String(i*5+j+1),player_name:'Fixture '+i+' '+j,rankSource:jsonDepthProvenance,injuryMarkerVerified:false,injury_marker:null,injuryStatuses:[]})))});
test('local replacement and semantic change decision',()=>{const s=createLocalDepthStore();assert.equal(s.replace(batch(),{now}).changed,true);assert.equal(s.replace(batch(1),{now:now+1}).changed,false);const b=batch(2);b.rows[0].injuryStatuses=['Out'];assert.equal(s.replace(b,{now:now+2}).changed,true);assert.equal(s.read().rows.length,150)});
test('failed commit and invalid data preserve complete prior snapshot',()=>{const s=createLocalDepthStore();s.replace(batch(),{now});const prior=s.read();assert.throws(()=>s.replace(batch(1),{now:now+1,beforeCommit:()=>{throw Error('fixture failure')}}),/fixture failure/);const b=batch(2);b.rows.pop();assert.throws(()=>s.replace(b,{now:now+2}));assert.deepEqual(s.read(),prior)});
test('stale, duplicate and false IL provenance rejected',()=>{const s=createLocalDepthStore();s.replace(batch(),{now});assert.throws(()=>s.replace(batch(),{now}));const b=batch(1);b.rows[0].injury_marker='IL';assert.throws(()=>s.replace(b,{now:now+1}));assert.equal(s.read().rows[0].injury_marker,null)});
