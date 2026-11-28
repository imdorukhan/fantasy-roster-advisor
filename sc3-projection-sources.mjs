import {parseMatchup} from './matchup-data.mjs';
import {matchPlayers} from './player-identity.mjs';

const yahoo = 'https://basketball.fantasysports.yahoo.com/nba/85892/matchup';
const profiles = 'https://sports.yahoo.com/nba/players/';
const normalize = value => value.normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');

export function verifiedYahooPage(html, official, observedAt) {
 const selected = [...html.matchAll(/<option\b[^>]*value=['"]([^'"]+)['"][^>]*\bselected\s*>\s*Week\s+(\d+)\s*<\/option>/gi)];
 if (selected.length!==1 || Number(selected[0][2])!==official.week) throw Error('Yahoo page week not verified');
 const url=new URL(selected[0][1].replaceAll('&amp;','&'),yahoo);
 if(url.searchParams.get('week')!==String(official.week)||url.searchParams.get('mid1')!=='5') throw Error('Yahoo page matchup not verified');
 const {ours,opponent}=parseMatchup(html);
 if(ours.id!==official.ourTeam.id||opponent.id!==official.opponent.id) throw Error('Yahoo opponent changed');
 function team(source, identity){
  function pair(raw, category){
   const match=raw.match(/^(\d+)\s*\/\s*(\d+)$/);
   if(!match)throw Error('Yahoo page shooting attempts missing');
   const made=Number(match[1]),attempts=Number(match[2]);
   if(!Number.isSafeInteger(made)||!Number.isSafeInteger(attempts)||made>attempts||
      Math.abs((attempts?made/attempts:0)-source.stats[category])>0.00051)throw Error('Yahoo page shooting counts differ from percentage');
   return [made,attempts];
  }
  const [FGM,FGA]=pair(source.fieldGoals,'FG%');
  const [FTM,FTA]=pair(source.freeThrows,'FT%');
  return {...identity,stats:source.stats,shooting:{FGM,FGA,FTM,FTA}};
 }
 return {...official,observedAt,source:'Yahoo Fantasy Basketball matchup page',ourTeam:team(ours,official.ourTeam),opponent:team(opponent,official.opponent)};
}

export async function readYahooPageBaseline(official, now, fetcher=fetch) {
 const url=new URL(yahoo);
 for(const [key,value] of Object.entries({mid1:5,mid2:official.opponent.id,week:official.week}))url.searchParams.set(key,String(value));
 const response=await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(6500),redirect:'error'});
 if(!response.ok||Number(response.headers.get('age')||0)>300)throw Error('Yahoo matchup page unavailable');
 return verifiedYahooPage(await response.text(),official,now.toISOString());
}

// Decode only inert JSON arguments in Next flight scripts; never execute script text.
export function yahooProfileBirth(html,name,yahooId){
 if(!/^\d{1,12}$/.test(String(yahooId??''))||typeof html!=='string'||html.length>8*1024*1024||typeof name!=='string'||!normalize(name))return null;
 const title=html.match(/<title>([^<]+)<\/title>/i)?.[1]?.split(' (')[0]
  ?.replace(/&#(x[0-9a-f]+|\d+);/gi,(_,value)=>String.fromCodePoint(value[0].toLowerCase()==='x'?parseInt(value.slice(1),16):Number(value)))
  .replace(/&apos;|&#39;/g,"'");
 if(!title||normalize(title)!==normalize(name))return null;
 const chunks=[];
 for(const m of html.matchAll(/<script[^>]*>\s*self\.__next_f\.push\((\[[\s\S]*?\])\)\s*;?\s*<\/script>/g)){
  try{const a=JSON.parse(m[1]);if(a[0]===1&&typeof a[1]==='string')chunks.push(a[1]);}catch{return null;}
 }
 const flight=chunks.join(''),dates=new Set();let found=0;
 // Find the complete playerData object, respecting JSON strings and nesting.
 for(const m of flight.matchAll(/"playerData"\s*:\s*\{/g)){
  const start=m.index+m[0].length-1;let depth=0,quoted=false,escaped=false,end=-1;
  for(let i=start;i<flight.length&&i-start<500000;i++){
   const c=flight[i];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
   if(c==='"')quoted=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break;}
  }
  if(end<0)return null;
  let p;try{p=JSON.parse(flight.slice(start,end));}catch{return null;}
  if(p.playerId!=='nba.p.'+yahooId)continue;
  found++;
  if(typeof p.displayName!=='string'||normalize(p.displayName)!==normalize(name)||p.alias?.url!=='https://sports.yahoo.com/nba/players/'+yahooId+'/'||typeof p.birthDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(p.birthDate))return null;
  const t=Date.parse(p.birthDate+'T12:00:00Z');
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==p.birthDate)return null;
  dates.add(p.birthDate);
 }
 return found>0&&dates.size===1?[...dates][0]:null;
}

export async function verifyMissingYahooPlayers(players,catalog,fetcher=fetch){
 const candidates=new Set(catalog.map(player=>normalize(player.name)));
 const pending=players.filter(player=>/^\d+$/.test(player.yahooId)&&candidates.has(normalize(player.name)));
 const evidence=[];
 for(let index=0;index<pending.length;index+=5){
  const batch=await Promise.allSettled(pending.slice(index,index+5).map(async player=>{
   const url=profiles+player.yahooId+'/';
   const response=await fetcher(url,{signal:AbortSignal.timeout(4800),redirect:'error'});
   if(!response.ok||response.redirected||(response.url&&response.url!==url))return null;
   const birthDate=yahooProfileBirth(await response.text(),player.name,player.yahooId);
   return birthDate?{...player,birthDate}:null;
  }));
  evidence.push(...batch.filter(x=>x.status==='fulfilled'&&x.value).map(x=>x.value));
 }
 return matchPlayers(evidence,catalog).filter(row=>row.status==='verified');
}
