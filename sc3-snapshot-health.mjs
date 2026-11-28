import {sections} from './sc3-yahoo-full-sync.mjs';
export function snapshotHealth(rows,now=Date.now()){
 const active=sections.map(section=>{
  const matches=rows.filter(r=>r.section===section);
  const row=matches[0], age=now-Date.parse(row?.observed_at);
  const source=['free_agents','waivers'].includes(section)?'Yahoo Fantasy Basketball league player list':'Yahoo Fantasy Sports API';
  const status=matches.length!==1?'unverified':row.source!==source||!Number.isFinite(age)||age<0?'unverified':age>30*3600000?'stale':'fresh';
  return {section,observedAt:row?.observed_at??null,status};
 });
 return {status:active.every(r=>r.status==='fresh')?'ok':'degraded',active,legacy:rows.filter(r=>r.section==='available_players').map(r=>({section:r.section,observedAt:r.observed_at,status:'excluded'}))};
}
