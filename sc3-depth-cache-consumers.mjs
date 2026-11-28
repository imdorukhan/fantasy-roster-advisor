import {createReadonlyDepthCache} from './sc3-depth-readonly-cache.mjs';
import {depthJsonSource,teamCode,teams,filterPlayerDepth} from './sc3-depth-store.mjs';
import {attachVerifiedDepth} from './sc3-verified-depth.mjs';
const cache=createReadonlyDepthCache();
export function readonlyDepthEnabled(env=process.env){return env.SC3_DEPTH_JSON_READONLY==='1';}
export async function readCachedTeamDepth(team,{reader=cache}={}){
 const result=await reader.read(team);
 return {...result,nbaTeam:team,displayOnly:result.status!=='FRESH'};
}
export async function readCachedPlayerDepth(player,espnId,{reader=cache,now,clock=Date.now}={}){
 if(!/^\d+$/.test(String(espnId??''))||!teams.includes(teamCode(player.nbaTeam)))return [];
 const r=await readCachedTeamDepth(player.nbaTeam,{reader});
 if(r.status!=='FRESH'||r.source!==depthJsonSource)return [];
 now=now??clock();
 return filterPlayerDepth(r.rows.filter(x=>String(x.espnAthleteId)===String(espnId)&&x.source===depthJsonSource&&x.injuryMarker===null&&x.injuryMarkerVerified===false&&Number.isFinite(Date.parse(x.sourceTimestamp))&&now-Date.parse(x.sourceTimestamp)<=26*3600000&&Date.parse(x.sourceTimestamp)<=now+60000).map(x=>({position:x.position,rank:x.rank,nba_team:teamCode(player.nbaTeam),injury_marker:null,observed_at:r.observedAt,source:r.source})),player.nbaTeam,now);
}
export async function attachCachedDepth(snapshot,links,{reader=cache,now,clock=Date.now}={}){
 const counts=new Map(),occupied=new Map();
 for(const l of links){const id=String(l.yahoo_id),e=String(l.espn_id);counts.set(id,(counts.get(id)??0)+1);occupied.set(e,(occupied.get(e)??0)+1);}
 const byId=new Map(links.filter(l=>l.status==='verified'&&counts.get(String(l.yahoo_id))===1&&occupied.get(String(l.espn_id))===1).map(l=>[String(l.yahoo_id),l]));
 const availability=new Map();
 const trackedReader={async read(team){try{const r=await reader.read(team);const t=now??clock(),stamp=Date.parse(r.observedAt);const ok=r.status==='FRESH'&&r.source===depthJsonSource&&Array.isArray(r.rows)&&r.rows.length>0&&Number.isFinite(stamp)&&t>=stamp&&t-stamp<=26*3600000;availability.set(team,(availability.get(team)??true)&&ok);return r;}catch(e){availability.set(team,false);throw e;}}};
 const enrich=async section=>{
 const players=section?.players??[];
 const rows=(await Promise.all(players.map(async p=>{const l=byId.get(String(p.yahooId));if(!l)return [];try{return (await readCachedPlayerDepth(p,l.espn_id,{reader:trackedReader,now,clock})).map(r=>({...r,yahoo_id:String(p.yahooId),espn_id:String(l.espn_id),status:'verified'}));}catch{return []}}))).flat();
 return attachVerifiedDepth({freeAgents:{...section,players}},rows,now??clock()).freeAgents;
 };
 const freeAgents=await enrich(snapshot.freeAgents),waivers=await enrich(snapshot.waivers);
 return {...snapshot,freeAgents,waivers,depthCoverage:{source:depthJsonSource,readOnly:true,displayOnly:true,verifiedPlayers:freeAgents.players.filter(p=>p.depthRanks.length>0).length,totalPlayers:freeAgents.players.length,queryAvailable:availability.size>0&&[...availability.values()].every(Boolean)}};
}
