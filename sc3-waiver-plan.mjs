const alias={GS:'GSW',NO:'NOP',NY:'NYK',SA:'SAS',WSH:'WAS',BRK:'BKN',UTAH:'UTA',PHO:'PHX'};
const club=value=>alias[value]??value;
const hybrid={G:['PG','SG'],F:['SF','PF'],FC:['SF','PF','C'],Util:['PG','SG','SF','PF','C']};
function fits(player,slot){
 return player.eligiblePositions.includes(slot)||(hybrid[slot]??[]).some(pos=>player.eligiblePositions.includes(pos));
}
export function maxStarts(players,slots){
 const assigned=Array(slots.length).fill(null);
 function place(player,seen){
  for(let i=0;i<slots.length;i++){
   if(seen.has(i)||!fits(player,slots[i]))continue;
   seen.add(i);
   if(!assigned[i]||place(assigned[i],seen)){assigned[i]=player;return true;}
  }
  return false;
 }
 return players.reduce((count,player)=>count+Number(place(player,new Set())),0);
}
const dateLabel=date=>new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric'}).format(new Date(date+'T12:00:00Z'));

export function rankWaiverOpportunities(candidates,days,starters,{dropId=null}={}){
 const slots=starters.flatMap(slot=>Array(slot.count).fill(slot.position));
 const windows=days.map(({date,schedule,lineup})=>{
  if(!schedule||!lineup)return {date,verified:false,active:[]};
  const eligible=lineup.filter(p=>p.occupied&&p.yahooId!==dropId&&!/^(IL|IR)/.test(p.slot));
  const verified=eligible.every(p=>p.nbaTeam&&p.eligiblePositions?.length);
  const active=eligible.filter(p=>schedule.teams.has(club(p.nbaTeam)));
  return {date,verified,teams:schedule.teams,active,baseline:verified?maxStarts(active,slots):null};
 });
 return candidates.map(candidate=>{
  const clears=candidate.yahooRosterStatus===null?days[0]?.date??null:
   days.find(day=>'W ('+dateLabel(day.date)+')'===candidate.yahooRosterStatus)?.date??null;
  const metadata=typeof candidate.nbaTeam==='string'&&/^[A-Z]{2,3}$/.test(candidate.nbaTeam)&&Array.isArray(candidate.eligiblePositions)&&candidate.eligiblePositions.length>0&&candidate.eligiblePositions.every(p=>/^(PG|SG|SF|PF|C)$/.test(p));
  const dates=clears&&metadata?windows.filter(day=>day.date>clears&&day.verified&&day.teams.has(club(candidate.nbaTeam))&&
   maxStarts([...day.active,candidate],slots)>day.baseline).map(day=>day.date):[];
  return {yahooId:candidate.yahooId,name:candidate.name,nbaTeam:candidate.nbaTeam??null,eligiblePositions:metadata?candidate.eligiblePositions:[],yahooInjuryStatus:candidate.status??null,waiverStatus:candidate.yahooRosterStatus,clears,dates,
    scheduleStatus:metadata?'YAHOO_METADATA_AVAILABLE':'YAHOO_METADATA_UNAVAILABLE',extraStarts:metadata&&clears&&windows.filter(day=>day.date>clears).every(day=>day.verified)?dates.length:null};
 }).sort((a,b)=>(b.extraStarts??-1)-(a.extraStarts??-1)||a.name.localeCompare(b.name));
}

export async function readWaiverOpportunities(waivers,days,starters,budget){
 if(!Array.isArray(waivers.players)||waivers.players.length!==waivers.count||new Set(waivers.players.map(p=>p.yahooId)).size!==waivers.count||waivers.players.some(p=>!/^\d+$/.test(p.yahooId)))throw Error('Invalid Yahoo waiver pool');
 const ranked=rankWaiverOpportunities(waivers.players,days,starters);
 return {evaluated:ranked.length,rankable:ranked.filter(p=>p.extraStarts!==null).length,
  source:waivers.source||'Yahoo SC3 waiver snapshot',totalWaivers:waivers.count,remainingAdds:budget.remaining??null,fab:budget.fab??null,rows:ranked,readOnly:true};
}
