import {validateDepth,depthJsonSource} from './sc3-depth-store.mjs';
import {semanticDepthDigest,jsonDepthProvenance} from './sc3-depth-json.mjs';
// Local-only snapshot model. No database, network, or production writer.
export function createLocalDepthStore(){
 let current=null;
 return {
  read:()=>structuredClone(current),
  replace(batch,{now=Date.now(),beforeCommit=()=>{}}={}){
   if(batch?.source!==depthJsonSource||batch.provenance!==jsonDepthProvenance||batch.readOnly!==true||batch.injuryMarkerCoverage!=='UNVERIFIED')throw Error('Invalid JSON provenance');
   const rows=structuredClone(batch.rows);validateDepth(rows);
   const age=now-Date.parse(batch.observedAt);
   if(!Number.isFinite(age)||age<0||age>300000||current&&Date.parse(batch.observedAt)<=Date.parse(current.observedAt))throw Error('Invalid observation order');
   const ids=new Set();
   for(const r of rows){const k=[r.nba_team,r.position,r.espn_id].join('|');if(ids.has(k)||!/^\d+$/.test(r.espn_id)||r.rankSource!==jsonDepthProvenance||r.injury_marker!==null||r.injuryMarkerVerified!==false)throw Error('Invalid rank provenance');ids.add(k);}
   const digest=semanticDepthDigest(rows),changed=current?.digest!==digest;
   const next={source:batch.source,observedAt:batch.observedAt,digest,rows};
   beforeCommit(structuredClone(next));
   current=next;
   return {changed,digest,rows:rows.length};
  }
 };
}
