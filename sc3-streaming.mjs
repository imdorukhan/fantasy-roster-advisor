import {nativeYahooRecords} from './sc3-yahoo-native-performance.mjs';
import {readonlyDepthEnabled,attachCachedDepth} from './sc3-depth-cache-consumers.mjs';
import {withScopedTransaction} from './sc3-postgres.mjs';
import {buildStreamingPlan} from './sc3-streaming-plan.mjs';
import {attachVerifiedDepth} from './sc3-verified-depth.mjs';
import {stableLiveOwnership} from './sc3-ownership-check.mjs';

const leagueId = 85892;
const maxAgeMs = 30 * 60 * 60 * 1000;

function verifiedGroup(row, filter, now) {
  const seen = new Set();
  const payload = row?.payload;
  const age = now - Date.parse(row?.observed_at);
  if (!Number.isFinite(age) || age < 0 || age > maxAgeMs ||
      payload?.leagueId !== leagueId || payload.sourceFilter !== filter ||
      payload.complete !== true || payload.individualOwnershipVerified !== true ||
      !Array.isArray(payload.players) || payload.count !== payload.players.length) {
    throw Error('Verified Yahoo ownership snapshot unavailable');
  }
  const availability = filter === 'FA' ? 'FREE_AGENT' : 'WAIVERS';
  const players = payload.players.map(player => {
    if (!/^\d+$/.test(player?.yahooId) || typeof player.name !== 'string' || !player.name.trim() ||
        player.availability !== availability || seen.has(player.yahooId) ||
        (filter === 'FA' ? player.yahooRosterStatus !== 'FA' : !/^W \([A-Z][a-z]{2} \d{1,2}\)$/.test(player.yahooRosterStatus))) {
      throw Error('Invalid Yahoo ownership snapshot');
    }
    seen.add(player.yahooId);
    const metadata=/^[A-Z]{2,3}$/.test(player.nbaTeam)&&Array.isArray(player.eligiblePositions)&&player.eligiblePositions.length&&
      player.eligiblePositions.every(pos=>/^(PG|SG|SF|PF|C)$/.test(pos))
      ? {nbaTeam:player.nbaTeam,eligiblePositions:player.eligiblePositions} : {};
    return {yahooId: player.yahooId, name: player.name, availability, yahooRosterStatus: player.yahooRosterStatus, ...metadata};
  });
  return {observedAt: row.observed_at, count: players.length, players};
}

export function streamingAvailability(rows, now = Date.now()) {
  const freeAgents = verifiedGroup(rows.find(row => row.section === 'free_agents'), 'FA', now);
  const waivers = verifiedGroup(rows.find(row => row.section === 'waivers'), 'W', now);
  const freeIds = new Set(freeAgents.players.map(player => player.yahooId));
  if (waivers.players.some(player => freeIds.has(player.yahooId))) throw Error('Conflicting Yahoo ownership');
  return {mode: 'SC3_STREAMING_AVAILABILITY', leagueId, readOnly: true, freeAgents, waivers};
}

export async function readStreamingAvailability({includeWaiverImpact=false,nativeReader=null}={}, {transaction=withScopedTransaction,verifyOwnership=stableLiveOwnership,depthEnabled=readonlyDepthEnabled,planBuilder=buildStreamingPlan}={}) {
  const rows = await transaction(async client => (await client.query(
    `select section, payload, observed_at::text from sc3.yahoo_league_snapshots
     where league_id = $1 and (
       (section in ('free_agents', 'waivers') and source = 'Yahoo Fantasy Basketball league player list') or
       (section in ('settings', 'roster', 'scoreboard') and source = 'Yahoo Fantasy Sports API')
     )`, [leagueId]
  )).rows);
  const stored=streamingAvailability(rows);
  const check=await verifyOwnership(stored).catch(()=>({status:'UNAVAILABLE',readOnly:true}));
  const {live,...ownershipCheck}=check;
  const verified=check.status==='MATCH'||check.status==='LIVE_VERIFIED'?{...stored,...live}:stored;
  let depthRows=[], depthQueryAvailable=true;
  if(!depthEnabled()&&verified.freeAgents.count>0){
    try{
      const ids=verified.freeAgents.players.map(p=>p.yahooId);
      depthRows=await transaction(async c=>(await c.query(
        `select i.yahoo_id,i.espn_id,i.status,d.nba_team,d.position,d.rank,
                d.observed_at::text,d.injury_marker,d.source
         from sc3.sc3_player_identity i
         join sc3.nba_depth_chart d on d.espn_id=i.espn_id
         where i.status='verified' and i.yahoo_id=any($1::text[])
         order by i.yahoo_id,d.position,d.rank`,
        [ids]
      )).rows);
    }catch{depthQueryAvailable=false;}
  }
  const ranked=attachVerifiedDepth(verified,depthRows);
  const result={...ranked,depthCoverage:{...ranked.depthCoverage,queryAvailable:depthQueryAvailable}};
  const yahooRows=Object.fromEntries(rows.map(row=>[row.section,row]));
  const ids=verified.waivers.players.map(p=>p.yahooId);
  const nativePerformanceEnvelope=includeWaiverImpact&&nativeReader&&["MATCH","LIVE_VERIFIED"].includes(ownershipCheck.status)?await nativeReader(ids).catch(()=>null):null;
  const yahooRecords=nativeYahooRecords(nativePerformanceEnvelope,ids);
  const plan=['MATCH','LIVE_VERIFIED'].includes(ownershipCheck.status)?await planBuilder(result,yahooRows,{includeWaiverImpact,ownershipCheck,yahooRecords}):
    {available:false,reason:ownershipCheck.status==='UNSTABLE'?'Yahoo ownership changed during consecutive complete observations':'Live Yahoo ownership verification unavailable',waiverPlan:null};
  const display=depthEnabled()?await (async()=>{
 try{const ids=[...(verified.freeAgents.players??[]),...(verified.waivers.players??[])].map(p=>String(p.yahooId));const links=await transaction(async c=>(await c.query("select yahoo_id,espn_id,status from sc3.sc3_player_identity where status='verified' and yahoo_id=any($1::text[])",[ids])).rows);return await attachCachedDepth(result,links);}catch{return {...result,depthCoverage:{...result.depthCoverage,queryAvailable:false}};}
 })():result;
 return {...display,ownershipCheck,storedOwnership:{freeAgents:{count:stored.freeAgents.count,observedAt:stored.freeAgents.observedAt},waivers:{count:stored.waivers.count,observedAt:stored.waivers.observedAt}},plan};
}
