import {collectJsonDepth,expectedDepthSeason} from './sc3-depth-json.mjs';
import {createLocalDepthStore} from './sc3-depth-local-snapshot.mjs';
import {teamCode,teams,depthJsonSource} from './sc3-depth-store.mjs';
export function createReadonlyDepthCache({collect=collectJsonDepth,clock=Date.now}={}){
 const store=createLocalDepthStore();let pending=null,lastAttempt=null,current=null;
 const ttl=300000,maxAge=26*3600000;
 function usable(s,now){return s&&Number.isFinite(now)&&now>=s.observedMs&&now>=s.latestSource-60000&&now-s.observedMs<=maxAge&&now-s.oldestSource<=maxAge&&s.season===expectedDepthSeason(new Date(now));}
 async function refresh(){
  if(pending)return pending;
  lastAttempt=clock();
  pending=Promise.resolve().then(()=>collect()).then(batch=>{
   const now=clock(),season=expectedDepthSeason(new Date(now)),observedMs=Date.parse(batch?.observedAt);
   if(!Array.isArray(batch?.rows)||!Number.isFinite(observedMs)||observedMs>now||now-observedMs>maxAge)throw Error('Invalid source freshness');
   const stamps=[...new Set(batch.rows.map(r=>r.sourceTimestamp))].map(t=>Date.parse(t));
   if(!stamps.length||stamps.some(t=>!Number.isFinite(t)||t>now+60000||now-t>maxAge||expectedDepthSeason(new Date(t))!==season))throw Error('Invalid source freshness');
   store.replace(batch,{now});
   const s=store.read(),byTeam=new Map(teams.map(t=>[t,[]]));
   for(const r of s.rows)byTeam.get(r.nba_team).push(Object.freeze({name:r.player_name,espnAthleteId:r.espn_id,position:r.position,rank:r.rank,injuryMarker:null,injuryMarkerVerified:false,source:s.source,sourceTimestamp:r.sourceTimestamp}));
   for(const rows of byTeam.values())Object.freeze(rows);
   current=Object.freeze({source:s.source,observedAt:s.observedAt,observedMs,oldestSource:Math.min(...stamps),latestSource:Math.max(...stamps),season,byTeam});
  }).finally(()=>{pending=null});
  return pending;
 }
 return {async read(abbr){
  const team=teamCode(abbr);if(!teams.includes(team))throw Error('Unknown NBA team');
  let s=current,now=clock(),failed=false;
  if(!usable(s,now)||now-s.observedMs>ttl){
   try{if(pending||lastAttempt===null||now-lastAttempt>=30000)await refresh();else failed=true;}catch{failed=true;}
   s=current;now=clock();
  }
  if(!usable(s,now))return {status:'UNAVAILABLE',rows:[],source:depthJsonSource,readOnly:true};
  const stale=failed||now-s.observedMs>ttl;
  return {status:stale?'STALE_FALLBACK':'FRESH',fresh:!stale,source:s.source,observedAt:s.observedAt,readOnly:true,injuryMarkerCoverage:'UNVERIFIED',rows:s.byTeam.get(team).map(r=>({...r}))};
 }};
}
