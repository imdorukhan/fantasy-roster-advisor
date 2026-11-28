import {collectJsonDepth,expectedDepthSeason} from './sc3-depth-json.mjs';
import {createLocalDepthStore} from './sc3-depth-local-snapshot.mjs';
import {teamCode,teams,depthJsonSource} from './sc3-depth-store.mjs';
export function createReadonlyDepthCache({collect=collectJsonDepth,clock=Date.now}={}){
 const store=createLocalDepthStore();let pending=null,lastAttempt=null;
 const ttl=300000,maxAge=26*3600000;
 function usable(s,now){return s&&now>=Date.parse(s.observedAt)&&now-Date.parse(s.observedAt)<=maxAge&&s.rows.every(r=>{const t=Date.parse(r.sourceTimestamp);return Number.isFinite(t)&&t<=now+60000&&now-t<=maxAge&&expectedDepthSeason(new Date(t))===expectedDepthSeason(new Date(now));});}
 async function refresh(){
  if(pending)return pending;
  lastAttempt=clock();
  pending=Promise.resolve().then(()=>collect()).then(batch=>{
   const now=clock();
   if(!usable(batch,now))throw Error('Invalid source freshness');
   store.replace(batch,{now});
  }).finally(()=>{pending=null});
  return pending;
 }
 return {async read(abbr){
  const team=teamCode(abbr);if(!teams.includes(team))throw Error('Unknown NBA team');
  let s=store.read(),now=clock(),failed=false;
  if(!usable(s,now)||now-Date.parse(s.observedAt)>ttl){
   try{if(pending||lastAttempt===null||now-lastAttempt>=30000)await refresh();else failed=true;}catch{failed=true;}
   s=store.read();now=clock();
  }
  if(!usable(s,now))return {status:'UNAVAILABLE',rows:[],source:depthJsonSource,readOnly:true};
  const stale=failed||now-Date.parse(s.observedAt)>ttl;
  return {status:stale?'STALE_FALLBACK':'FRESH',fresh:!stale,source:s.source,observedAt:s.observedAt,readOnly:true,injuryMarkerCoverage:'UNVERIFIED',rows:s.rows.filter(r=>r.nba_team===team).map(r=>({name:r.player_name,espnAthleteId:r.espn_id,position:r.position,rank:r.rank,injuryMarker:null,injuryMarkerVerified:false,source:s.source,sourceTimestamp:r.sourceTimestamp}))};
 }};
}
