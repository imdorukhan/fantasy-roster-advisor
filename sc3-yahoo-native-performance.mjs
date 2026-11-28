// Read-only adapter. The caller must supply an already authorized read transport.
// No OAuth, database writes, or external fallback is performed here.
import {statCatalog,playerStatRecords} from './yahoo-player-stats.mjs';
import {assessYahooNineCat} from './yahoo-stat-readiness.mjs';
const source='Yahoo Fantasy Sports API';
const maxAge=30*3600000;
const idOk=id=>typeof id==='string'&&/^\d{1,10}$/.test(id);
const positionsOk=p=>Array.isArray(p)&&p.length>0&&new Set(p).size===p.length&&p.every(x=>/^(PG|SG|SF|PF|C)$/.test(x));
const statusOk=s=>typeof s==='string'&&/^(A|O|INJ|GTD|DTD|IL|IL\+|OUT|SUSP|NA)$/.test(s);
const fresh=(stamp,now)=>Number.isFinite(Date.parse(stamp))&&+now-Date.parse(stamp)>=0&&+now-Date.parse(stamp)<=maxAge;
export function nativeYahooRecords(envelope,ids,now=new Date()){
 const result=new Map(),seen=new Set(),bad=new Set();
 if(envelope?.source!==source||envelope.gameKey!=='478'||envelope.leagueId!==85892||envelope.coverage!=='average_season'||!fresh(envelope.observedAt,now)||!Array.isArray(envelope.players))return result;
 const allowed=new Set(ids);
 for(const p of envelope.players){
  if(!idOk(p?.yahooId)||!allowed.has(p.yahooId))continue;
  if(seen.has(p.yahooId)){result.delete(p.yahooId);bad.add(p.yahooId);continue;}
  seen.add(p.yahooId);
  const r=p.stats;
  if(bad.has(p.yahooId)||!r||r.source!==source||r.coverage!==envelope.coverage||!fresh(r.observedAt,now)||!['YAHOO_REPORTED_COVERAGE','EXPLICIT_YAHOO_WINDOW_REQUEST'].includes(r.coverageVerification))continue;
  result.set(p.yahooId,{...r,metadata:{eligiblePositions:positionsOk(p.eligiblePositions)?p.eligiblePositions:null,status:statusOk(p.status)?p.status:null}});
 }
 return result;
}
export function yahooNativeCoverage(ids,records){
 const players=ids.map(yahooId=>{
  const stats=records.get(yahooId)??null,v=stats?.values;
  return {yahooId,stats,eligiblePositions:stats?.metadata?.eligiblePositions??null,status:stats?.metadata?.status??null,ready:!!stats&&Number.isSafeInteger(v?.GP)&&v.GP>=3&&Number.isFinite(v.MPG)&&v.MPG>=0&&v.MPG<=60&&assessYahooNineCat(v,{coverage:'average_season'}).ready};
 });
 return {requested:ids.length,returned:players.filter(p=>p.stats).length,ready:players.filter(p=>p.ready).length,missingIds:players.filter(p=>!p.stats).map(p=>p.yahooId),players};
}
function exactNodes(root,gameKey,batch){
 const allowed=new Set(batch),nodes=new Map(),duplicates=new Set();
 function walk(n,d=0){
  if(!n||typeof n!=='object'||d>25)return;
  if(Array.isArray(n.player)&&Array.isArray(n.player[0])){
   const m=n.player[0],ids=m.filter(x=>x?.player_id!==undefined),keys=m.filter(x=>x?.player_key!==undefined);
   const id=String(ids[0]?.player_id??'');
   if(allowed.has(id)){
    if(nodes.has(id)||ids.length!==1||keys.length!==1||keys[0].player_key!==gameKey+'.p.'+id){duplicates.add(id);nodes.delete(id);}
    else if(!duplicates.has(id))nodes.set(id,n);
   }
  }
  Object.values(n).forEach(x=>walk(x,d+1));
 }
 walk(root);return nodes;
}
export async function loadYahooNativePerformance({read,ids,now=()=>new Date(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),minIntervalMs=300,maxRequests=23}){
 if(!Array.isArray(ids)||ids.length>538||ids.some(x=>!idOk(x))||new Set(ids).size!==ids.length)throw Error('Invalid Yahoo IDs');
 if(typeof read!=='function'||!Number.isInteger(maxRequests)||maxRequests<1||maxRequests>23||!Number.isFinite(minIntervalMs)||minIntervalMs<300)throw Error('Invalid read budget');
 const gameKey='478',observedAt=now().toISOString(),records=new Map(),errors=[];let requests=0,halted=false;
 const request=async path=>{if(requests>=maxRequests)throw Object.assign(Error('Budget exhausted'),{code:'BUDGET'});if(requests)await sleep(minIntervalMs);requests++;return read(path);};
 let catalog;
 try{catalog=statCatalog(await request('game/478/stat_categories?format=json'));}catch(e){errors.push({reason:'CATALOG_UNAVAILABLE',status:e.status??null});return {source,gameKey,leagueId:85892,coverage:'average_season',observedAt,requests,errors,halted:true,...yahooNativeCoverage(ids,records)};}
 for(let i=0;i<ids.length;i+=25){
  const batch=ids.slice(i,i+25);
  try{
   const payload=await request('players;player_keys='+batch.map(id=>gameKey+'.p.'+id).join(',')+'/stats;type=average_season?format=json');
   const nodes=exactNodes(payload,gameKey,batch);
   for(const [id,node] of nodes){
    const block=node.player.slice(1).filter(x=>x?.player_stats);
    if(block.length!==1)continue;
    const statIds=block[0].player_stats.stats?.map(x=>String(x?.stat?.stat_id??''));
    if(!Array.isArray(statIds)||new Set(statIds).size!==statIds.length)continue;
    const canonical=statIds.map(x=>catalog.get(x)?.canonical).filter(Boolean);
    if(new Set(canonical).size!==canonical.length)continue;
    const rec=playerStatRecords(node,catalog,{coverage:'average_season',observedAt:now().toISOString(),allowMissingCoverage:true}).get(id);
    if(!rec)continue;
    const meta=node.player[0],pos=meta.filter(x=>x?.eligible_positions!==undefined),status=meta.filter(x=>x?.status!==undefined);
    const pp=pos.length===1&&Array.isArray(pos[0].eligible_positions)?pos[0].eligible_positions.map(x=>x?.position):null;
    records.set(id,{...rec,metadata:{eligiblePositions:positionsOk(pp)?pp:null,status:status.length===1&&statusOk(status[0].status)?status[0].status:null}});
   }
  }catch(e){errors.push({offset:i,count:batch.length,status:e.status??null,reason:e.code==='BUDGET'?'REQUEST_BUDGET':'BATCH_UNAVAILABLE'});if(e.code==='BUDGET'||[401,403,429].includes(e.status)){halted=true;break;}}
 }
 return {source,gameKey,leagueId:85892,coverage:'average_season',observedAt,requests,errors,halted,...yahooNativeCoverage(ids,records)};
}
