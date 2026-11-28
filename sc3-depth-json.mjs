import {createHash} from 'node:crypto';
import {teams,positions,teamCode,validateDepth} from './sc3-depth-store.mjs';
export const jsonDepthSource='https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/';
export const jsonDepthProvenance='ESPN_TEAM_DEPTH_JSON_V1';
export function expectedDepthSeason(now){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'numeric'}).formatToParts(now).map(x=>[x.type,x.value]));return Number(p.year)+(Number(p.month)>=10?1:0);}
async function readBoundedJson(r){
 const limit=512*1024;
 if(Number(r.headers.get('content-length')??0)>limit)throw Error('JSON depth body too large');
 const reader=r.body.getReader();let total=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){await reader.cancel();throw Error('JSON depth body too large');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=Buffer.concat(chunks);return {data:JSON.parse(bytes.toString('utf8')),digest:createHash('sha256').update(bytes).digest('hex'),bytes:total};
}
export function parseJsonDepth(batches,{now=new Date()}={}){
 if(!Array.isArray(batches)||batches.length!==30||new Set(batches.map(b=>b.team)).size!==30)throw Error('Invalid JSON team coverage');
 const rows=[];const seen=new Set();
 for(const {team,data} of batches){
  if(!teams.includes(team)||teamCode(data?.team?.abbreviation)!==team||data.depthchart?.length!==1)throw Error('Invalid JSON team schema');
  if(data.season?.year!==expectedDepthSeason(now))throw Error('Invalid JSON season');
  const stamp=Date.parse(data.timestamp);if(!Number.isFinite(stamp)||stamp>+now+60000||+now-stamp>26*3600000)throw Error('Invalid JSON timestamp');
  const chart=data.depthchart[0].positions;
  if(!chart||Object.keys(chart).length!==5)throw Error('Invalid JSON position schema');
  for(const position of positions){
   const athletes=chart[position.toLowerCase()]?.athletes;
   if(!Array.isArray(athletes)||!athletes.length||athletes.length>20)throw Error('Invalid JSON athlete schema');
   for(const [i,a] of athletes.entries()){
    if(typeof a.id!=='string'||!/^\d{1,12}$/.test(a.id)||typeof a.displayName!=='string'||!Array.isArray(a.injuries))throw Error('Invalid JSON athlete identity');
    const k=[team,position,a.id].join('|');if(seen.has(k))throw Error('Duplicate JSON athlete identity');seen.add(k);
    if(a.injuries.some(x=>typeof x.status!=='string'||!x.status.trim()))throw Error('Invalid JSON injury schema');
    rows.push({nba_team:team,position,rank:i+1,espn_id:a.id,player_name:a.displayName,injury_marker:null,injuryMarkerVerified:false,injuryStatuses:a.injuries.map(x=>x.status),rankSource:jsonDepthProvenance,injuryStatusSource:'ESPN_JSON_ATHLETE_INJURIES',sourceTimestamp:data.timestamp});
   }
  }
 }
 validateDepth(rows);return rows;
}
export async function collectJsonDepth({fetcher=fetch,now=new Date()}={}){
 const batches=[],deadline=AbortSignal.timeout(30000);
 for(let i=0;i<teams.length;i+=4){
  if(deadline.aborted)throw Error('JSON depth deadline exceeded');
  const batch=await Promise.all(teams.slice(i,i+4).map(async team=>{
   const url=jsonDepthSource+(team==='UTA'?'utah':team.toLowerCase())+'/depthcharts';
   const r=await fetcher(url,{redirect:'error',cache:'no-store',signal:AbortSignal.any([deadline,AbortSignal.timeout(5000)])});
   if(!r.ok||r.redirected||(r.url&&r.url!==url))throw Error('JSON depth source unavailable');
   const {data,digest,bytes}=await readBoundedJson(r);return {team,data,url,digest,bytes};
  }));batches.push(...batch);
 }
 if(deadline.aborted)throw Error('JSON depth deadline exceeded');
 return {rows:parseJsonDepth(batches,{now}),observedAt:now.toISOString(),source:jsonDepthSource,provenance:jsonDepthProvenance,observations:batches.map(({team,data,url,digest,bytes})=>({team,url,digest,bytes,timestamp:data.timestamp,season:data.season.year})),injuryMarkerCoverage:'UNVERIFIED',readOnly:true};
}

export function semanticDepthDigest(rows){
 validateDepth(rows);
 const tuples=rows.map(r=>[r.nba_team,r.position,r.rank,r.espn_id,r.player_name,r.rankSource,r.injuryMarkerVerified,r.injury_marker,[...(r.injuryStatuses??[])].sort()]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 return createHash('sha256').update(JSON.stringify(tuples)).digest('hex');
}
