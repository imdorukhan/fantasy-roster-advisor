import {teamCode} from './sc3-depth-store.mjs';
import {officialPublication} from './sc3-nba-official-injuries.mjs';
const norm=s=>String(s??'').normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function compareInjurySources(player,identities,official,now=Date.now()){
 const ids=new Set(identities.filter(r=>r.status==='verified'&&String(r.yahoo_id)===String(player.yahooId)).map(r=>String(r.espn_id)));
 const pub=Date.parse(official?.publishedAt), seen=Date.parse(official?.observedAt);
 const valid=official?.source==='NBA_OFFICIAL'&&official.readOnly===true&&officialPublication(official.url)===official.publishedAt&&Number.isFinite(pub)&&Number.isFinite(seen)&&pub<=seen&&seen<=now&&now-pub<=86400000;
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));
 const day=parts.year+'-'+parts.month+'-'+parts.day;
 const officialReports=valid&&ids.size===1&&/^\d+$/.test([...ids][0])?(Array.isArray(official.rows)?official.rows:[]).filter(r=>r.espnId===[...ids][0]&&norm(r.name)===norm(player.name)&&r.nbaTeam===teamCode(player.nbaTeam)&&/^\d{4}-\d{2}-\d{2}$/.test(r.gameDate)&&r.gameDate===day&&['Out','Doubtful','Questionable','Probable','Available'].includes(r.status)).map(r=>({gameDate:r.gameDate,status:r.status,reasonExcerpt:r.reasonExcerpt??null,publishedAt:official.publishedAt})): [];
 const yahooFlag=Boolean(player.status&&player.status!=='A'||/^(IL|IL\+|IR|IR\+)$/.test(player.slot??''));
 const espnFlag=Boolean(player.depthRanks?.some(r=>r.injuryMarker==='IL')||['out','doubtful','questionable','day-to-day'].includes(String(player.espnReport?.status??'').toLowerCase()));
 const nbaFlag=officialReports.some(r=>r.status!=='Available');
 const nbaAvailable=officialReports.some(r=>r.status==='Available');
 return {status:(nbaAvailable&&(yahooFlag||espnFlag||nbaFlag)||nbaFlag&&String(player.espnReport?.status??'').toLowerCase()==='available')?'conflicting_evidence':nbaFlag||yahooFlag||espnFlag?'flagged':nbaAvailable?'game_available_only':'unknown',officialReports,yahooFlag,espnFlag,medicalClearance:false,executable:false};
}
