import {assessYahooNineCat} from './yahoo-stat-readiness.mjs';
import {NINE_CAT} from './decision-core.mjs';
import {readYahooPageBaseline,verifyMissingYahooPlayers} from './sc3-projection-sources.mjs';
import {leagueToday} from './yahoo-scoreboard.mjs';
import {withScopedTransaction} from './sc3-postgres.mjs';
import {teamCode} from './sc3-depth-store.mjs';
import {missingHistoryCatalog,recoverHistoryCatalog,recoverRosterCatalog,readDepthAliases,canonicalizeDepthAliases} from './sc3-catalog-recovery.mjs';

const raw=[...NINE_CAT.filter(cat=>!cat.includes('%')),'FGM','FGA','FTM','FTA'];
function valid(stats){
 return raw.every(key=>Number.isSafeInteger(stats?.[key])&&stats[key]>=0)&&stats.FGM<=stats.FGA&&stats.FTM<=stats.FTA;
}

export function candidateImpact(samples,starts,matchup){
 if(!Number.isInteger(starts)||starts<1||samples.length<3||samples.length>10||samples.some(s=>!valid(s)))return null;
 const averages=Object.fromEntries(raw.map(key=>[key,samples.reduce((sum,s)=>sum+s[key],0)/samples.length]));
 return impactFromAverages(averages,starts,matchup,samples.length);
}
function impactFromAverages(averages,starts,matchup,games){
 if(!Number.isInteger(starts)||starts<1||!matchup?.ourTeam?.stats||!matchup?.opponent?.stats)return null;
 const totals=Object.fromEntries(raw.map(key=>[key,averages[key]*starts]));
 const own=matchup.ourTeam.stats,other=matchup.opponent.stats,shots=matchup.ourTeam.shooting;
 const delta={};
 const progress={};
 for(const cat of NINE_CAT){
  const percent=cat==='FG%'||cat==='FT%';
  const direction=cat==='TO'?-1:1;
  if(!Number.isFinite(own[cat])||!Number.isFinite(other[cat]))return null;
  const margin=(own[cat]-other[cat])*direction;
  if(percent){
   const made=cat==='FG%'?'FGM':'FTM', tried=cat==='FG%'?'FGA':'FTA';
   if(!shots||!Number.isSafeInteger(shots[made])||!Number.isSafeInteger(shots[tried])||shots[tried]<=0||
     Math.abs(shots[made]/shots[tried]-own[cat])>0.00051) return null;
   delta[cat]=(shots[made]+totals[made])/(shots[tried]+totals[tried])-shots[made]/shots[tried];
  }else delta[cat]=totals[cat];
  if(margin<=0){
   const scale=Math.max(-margin,percent?0.005:1);
   progress[cat]=Math.max(-1,Math.min(1,delta[cat]*direction/scale));
  }
 }
 return {games,delta,progress,score:Object.values(progress).reduce((total,v)=>total+v,0)};
}

export function applyWaiverImpact(rows,logs,matchup){
 const byId=new Map();
 for(const {yahoo_id,stats} of logs){
  if(!byId.has(yahoo_id))byId.set(yahoo_id,[]);
  byId.get(yahoo_id).push(stats);
 }
 return rows.map(row=>({...row,impact:candidateImpact(byId.get(row.yahooId)??[],row.extraStarts,matchup)}))
  .sort((a,b)=>(b.extraStarts??-1)-(a.extraStarts??-1)||
   (b.impact?.score??-10)-(a.impact?.score??-10)||a.name.localeCompare(b.name));
}

const normalizedName=name=>String(name??'').normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function planWaiverIdentityChecks(candidates,known,catalog,{limit=60,occupied=[],missingSeeds=[]}={}){
 const knownIds=new Set(known.map(p=>String(p.yahoo_id)));
 const pending=[],reasons=new Map();
 const blocked=new Set(occupied.map(p=>String(p.espn_id)));
 const seedKeys=new Set(missingSeeds.map(p=>normalizedName(p.name)+'|'+teamCode(p.team)));
 const allNames=new Set(catalog.map(p=>normalizedName(p.name)));
 const byName=new Map();
 for(const p of catalog){
  const key=normalizedName(p.name)+'|'+teamCode(p.team);
  if(!byName.has(key))byName.set(key,[]);
  byName.get(key).push(p);
 }
 for(const p of candidates){
  if(knownIds.has(String(p.yahooId)))continue;
  const exact=byName.get(normalizedName(p.name)+'|'+teamCode(p.nbaTeam))??[];
  if(exact.length!==1){reasons.set(p.yahooId,exact.length?'AMBIGUOUS_CATALOG':seedKeys.has(normalizedName(p.name)+'|'+teamCode(p.nbaTeam))?'HISTORY_PROFILE_UNVERIFIED':allNames.has(normalizedName(p.name))?'CATALOG_TEAM_MISMATCH':'NO_CATALOG_MATCH');continue;}
  if(blocked.has(String(exact[0].espnId))){reasons.set(p.yahooId,'ESPN_ID_LINKED_TO_OTHER_YAHOO');continue;}
  if(exact[0].active===false){reasons.set(p.yahooId,'NBA_PROFILE_INACTIVE');continue;}
  if(Number(exact[0].games)<3){reasons.set(p.yahooId,'CATALOG_SAMPLE_LT_3');continue;}
  pending.push(p);
 }
 pending.sort((a,b)=>b.extraStarts-a.extraStarts||a.name.localeCompare(b.name)||String(a.yahooId).localeCompare(String(b.yahooId)));
 const checked=pending.slice(0,limit);
 for(const p of pending.slice(limit))reasons.set(p.yahooId,'VERIFICATION_BUDGET');
 return {checked,reasons};
}
export function waiverImpactCoverage(candidates,rows,pairs,logs,precheck){
 const linked=new Set(pairs.map(p=>String(p.yahoo_id))),sampleCounts=new Map();
 for(const p of logs)sampleCounts.set(String(p.yahoo_id),(sampleCounts.get(String(p.yahoo_id))??0)+1);
 const result=new Map(rows.map(r=>[r.yahooId,r]));
 const reasons={},unresolved=[];
 for(const p of candidates){
  let reason;
  if(result.get(p.yahooId)?.impact)reason='READY';
  else if(precheck.reasons.has(p.yahooId))reason=precheck.reasons.get(p.yahooId);
  else if(!linked.has(String(p.yahooId)))reason='IDENTITY_UNVERIFIED';
  else if((sampleCounts.get(String(p.yahooId))??0)<3)reason='SAMPLE_LT_3';
  else reason='INVALID_STAT_SAMPLE_OR_BASELINE';
  reasons[reason]=(reasons[reason]??0)+1;
  if(reason!=='READY')unresolved.push({yahooId:p.yahooId,name:p.name,nbaTeam:p.nbaTeam,reason});
 }
 return {attempted:precheck.checked.length,linked:linked.size,reasons,unresolved};
}
// Only explicitly supplied, verified Yahoo per-game records can score this path.
export async function enrichWaiverImpact(waiverPlan,matchup,{now=new Date(),yahooRecords=new Map()}={}){
 const rows=waiverPlan.rows.map(row=>{
  const record=yahooRecords.get(String(row.yahooId));
  const age=+now-Date.parse(record?.observedAt);
  const values=record?.values;
  const ready=record?.source==='Yahoo Fantasy Sports API'&&record.coverage==='average_season'&&
   ['YAHOO_REPORTED_COVERAGE','EXPLICIT_YAHOO_WINDOW_REQUEST'].includes(record.coverageVerification)&&
   Number.isFinite(age)&&age>=0&&age<=30*3600000&&Number.isFinite(values?.GP)&&values.GP>=3&&
   assessYahooNineCat(values,{coverage:'average_season'}).ready&&raw.every(k=>Number.isFinite(values[k])&&values[k]>=0)&&values.FGM<=values.FGA&&values.FTM<=values.FTA;
  // Reuse the impact formula with actual per-game averages, never manufactured game samples.
  const impact=ready?impactFromAverages(values,row.extraStarts,matchup,values.GP):null;
  return {...row,impact,impactSource:impact?'Yahoo Fantasy Sports API':null,performanceStatus:impact?'READY':'UNAVAILABLE'};
 }).sort((a,b)=>(b.extraStarts??-1)-(a.extraStarts??-1)||(b.impact?.score??-10)-(a.impact?.score??-10)||a.name.localeCompare(b.name));
 const impactCoverage=rows.filter(r=>r.impact).length;
 return {...waiverPlan,rows,impactCoverage,impactChecked:rows.length,impactStatus:impactCoverage?'Yahoo per-game season averages; estimated impact':'Yahoo performance unavailable — no category impact inferred',impactObservedAt:matchup?.observedAt??null};
}
