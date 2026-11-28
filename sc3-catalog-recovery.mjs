import {teamCode,depthSource} from './sc3-depth-store.mjs';
const normalize=s=>String(s??'').normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const key=(name,team)=>normalize(name)+'|'+teamCode(team??'');
export async function missingHistoryCatalog(c,through){
 if(!through)return [];
 return (await c.query(
  "select distinct on (g.espn_id) g.espn_id as \"espnId\",g.player_name as name,g.nba_team as team,count(*) over (partition by g.espn_id)::int as games from sc3.sc3_nba_game_logs g join sc3.sc3_nba_sync_days d using(game_day) where d.status='complete' and g.game_day<=$1::date and not exists(select 1 from sc3.espn_player_identity e where e.espn_id=g.espn_id) order by g.espn_id,g.game_day desc,g.tipoff desc",[through])).rows;
}
export function espnAthleteUrl(id){
 if(!/^\d{1,12}$/.test(String(id??'')))throw Error('Invalid ESPN athlete ID');
 return 'https://site.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/'+id+'?lang=en&region=us';
}
export function parseEspnCatalogProfile(json,seed){
 const a=json?.athlete;
 if(!a||String(a.id)!==String(seed.espnId)||key(a.displayName,a.team?.abbreviation)!==key(seed.name,seed.team))return null;
 const m=String(a.displayDOB??'').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 if(!m)return null;
 const birthDate=m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0');
 const stamp=Date.parse(birthDate+'T12:00:00Z');
 if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==birthDate)return null;
 if(typeof a.active!=='boolean')return null;
 return {...seed,birthDate,jersey:a.jersey??null,active:a.active,source:'ESPN live athlete profile + completed game logs'};
}
export async function recoverHistoryCatalog(players,seeds,fetcher=fetch,{limit=12}={}){
 const candidates=new Set(players.map(p=>key(p.name,p.nbaTeam)));
 const pending=seeds.filter(s=>/^\d{1,12}$/.test(String(s.espnId))&&candidates.has(key(s.name,s.team))).sort((a,b)=>b.games-a.games).slice(0,limit);
 const recovered=[];
 for(let i=0;i<pending.length;i+=4){
  const batch=await Promise.allSettled(pending.slice(i,i+4).map(async seed=>{
   const url=espnAthleteUrl(seed.espnId);
   const r=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(5000),cache:'no-store'});
   return r.ok&&!r.redirected?parseEspnCatalogProfile(await r.json(),seed):null;
  }));
  recovered.push(...batch.filter(r=>r.status==='fulfilled'&&r.value).map(r=>r.value));
 }
 return {attempted:pending.length,profiles:recovered};
}

export async function readDepthAliases(c){
 return (await c.query("select distinct espn_id,player_name,nba_team,source,observed_at::text from sc3.nba_depth_chart where source=$1",[depthSource])).rows;
}
// A display alias is allowed only when the same ESPN athlete ID is explicitly
// present in a fresh official depth row and the current catalog. It still needs
// independent Yahoo profile DOB confirmation before a link can be accepted.
export function canonicalizeDepthAliases(players,catalog,depth,now=new Date()){
 const byId=new Map(catalog.map(p=>[String(p.espnId),p]));
 const exact=new Set(catalog.map(p=>key(p.name,p.team)));
 return players.map(p=>{
  if(exact.has(key(p.name,p.nbaTeam)))return p;
  const hits=new Map();
  for(const d of depth){
   const age=+now-Date.parse(d.observed_at),entry=byId.get(String(d.espn_id));
   if(d.source!==depthSource||!Number.isFinite(age)||age<0||age>26*3600_000||!entry?.birthDate||
     key(d.player_name,d.nba_team)!==key(p.name,p.nbaTeam)||teamCode(entry.team)!==teamCode(p.nbaTeam))continue;
   hits.set(String(entry.espnId),entry);
  }
  if(hits.size!==1)return p;
  return {...p,name:[...hits.values()][0].name,depthAlias:p.name,depthAliasEspnId:[...hits.keys()][0]};
 });
}

// Read-only recovery for new roster members without completed game logs.
// Candidates must match both the official team roster and the athlete profile.
export async function recoverRosterCatalog(players,catalog,fetcher=fetch){
 const existing=new Set(catalog.map(p=>key(p.name,p.team)));
 const ids=new Set(catalog.map(p=>String(p.espnId)));
 const teams=new Map();
 const supported=new Set(['ATL','BOS','BKN','CHA','CHI','CLE','DAL','DEN','DET','GS','HOU','IND','LAC','LAL','MEM','MIA','MIL','MIN','NO','NY','OKC','ORL','PHI','PHX','POR','SAC','SA','TOR','UTA','WSH']);
 for(const p of players){
  const team=teamCode(p.nbaTeam??p.team),k=key(p.name,team);
  if(!supported.has(team)||!normalize(p.name)||existing.has(k))continue;
  if(!teams.has(team))teams.set(team,new Map());
  teams.get(team).set(k,p);
 }
 const profiles=[],deadline=AbortSignal.timeout(12000);
 let requests=0;
 const get=async url=>{
  if(deadline.aborted||requests>=12)throw Error('Roster recovery budget exhausted');
  requests++;
  const r=await fetcher(url,{redirect:'error',cache:'no-store',signal:AbortSignal.any([deadline,AbortSignal.timeout(2500)])});
  if(!r.ok||r.redirected||(r.url&&r.url!==url))throw Error('Roster source unavailable');
  return r.json();
 };
 for(const [team,wanted] of [...teams].slice(0,4)){
  try{
   const slug=({GS:'gs',NO:'no',NY:'ny',SA:'sa',WSH:'wsh'})[team]??team.toLowerCase();
   const roster=await get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/'+slug+'/roster');
   if(teamCode(roster.team?.abbreviation)!==team||!Array.isArray(roster.athletes))continue;
   const rows=roster.athletes.flatMap(x=>Array.isArray(x.items)?x.items:[x]);
   for(const [k,p] of wanted){
    const matches=rows.filter(x=>key(x.fullName??x.displayName,team)===k);
    if(matches.length!==1)continue;
    const id=String(matches[0].id);
    if(!/^\d{1,12}$/.test(id)||ids.has(id)||rows.filter(x=>String(x.id)===id).length!==1)continue;
    try{
     const bio=await get(espnAthleteUrl(id));
     const profile=parseEspnCatalogProfile(bio,{espnId:id,name:p.name,team});
     if(!profile||!profile.active)continue;
     ids.add(id);profiles.push({...profile,source:'ESPN team roster + athlete profile'});
    }catch{}
   }
  }catch{}
 }
 return {requests,profiles,readOnly:true};
}
