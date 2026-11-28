import {loadYahooNativePerformance} from './sc3-yahoo-native-performance.mjs';
import {sc3ProductionEnabled} from './sc3-yahoo-bridge.mjs';
import {createHash} from 'node:crypto';
// Process-local, owner/session scoped single-flight. No durable cache or token material.
const flights=new Map();
const teamPath='users;use_login=1/games;game_keys=nba/teams?format=json';
const catalogPath='game/478/stat_categories?format=json';
export function authorizedNativeReader({req,env,loadSession,createClient,findTeams,reserveOwnerBudget,now=()=>new Date(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),timeoutMs=45000}){
 // The enclosing route has already passed requireSc3Read. Never use preview bridge authorization.
 if(typeof reserveOwnerBudget!=='function'||!sc3ProductionEnabled(env)||env.SC3_YAHOO_NATIVE_READ!=='1'||req.method!=='GET')return null;
 const sessions=typeof req.headers?.cookie==='string'?req.headers.cookie.split(';').map(x=>x.trim()).filter(x=>x.startsWith('yahoo_session=')):[];
 const sid=sessions.length===1?sessions[0].slice('yahoo_session='.length):'';
 if(!/^[A-Za-z0-9_-]{43}$/.test(sid))return null;
 return async ids=>{
  if(!Array.isArray(ids)||!ids.length||ids.length>538||ids.some(id=>typeof id!=='string'||!/^\d{1,10}$/.test(id))||new Set(ids).size!==ids.length)return null;
  const key=createHash('sha256').update(sid).digest('hex');
  const sorted=[...ids].sort(),fingerprint=sorted.join(',');
  const existing=flights.get(key);
  if(existing)return existing.fingerprint===fingerprint?existing.promise:null;
  let deadlineResolve;
  const deadline=new Promise(resolve=>{deadlineResolve=resolve});
  const run=async()=>{
   const controller=new AbortController();
   const timer=setTimeout(()=>{controller.abort();deadlineResolve(null)},Math.min(45000,Math.max(1,timeoutMs)));
   let requests=0;
   try{
    const owner=await loadSession(sid);
    if(!owner||controller.signal.aborted)return null;
    // One enrolled owner/team scope, not a caller-controlled session key.
    // Reserve the whole batch durably before any upstream request. Never refund.
    if(await reserveOwnerBudget({signal:controller.signal})!==true||controller.signal.aborted)return null;
    const client=createClient(owner);
    if(typeof client?.readWithoutRefresh!=='function')return null;
    const allowed=new Set(sorted);
    const bounded=async path=>{
     if(controller.signal.aborted||requests>=24)throw Object.assign(Error('Read budget unavailable'),{status:429});
     const match=path.match(/^players;player_keys=([0-9.p,]+)\/stats;type=average_season\?format=json$/);
     if(path!==teamPath&&path!==catalogPath&&(!match||match[1].split(',').length>25||match[1].split(',').some(k=>!k.startsWith('478.p.')||!allowed.has(k.slice(6)))))throw Object.assign(Error('Read scope rejected'),{status:403});
     if(requests)await sleep(300);
     if(controller.signal.aborted)throw Object.assign(Error('Read deadline'),{status:429});
     requests++;
     return client.readWithoutRefresh(path,{signal:controller.signal});
    };
    const teams=findTeams(await bounded(teamPath)).filter(t=>/\.l\.85892\.t\.5$/.test(t.key));
    const keys=[...new Set(teams.map(t=>t.key))];
    if(keys.length!==1||keys[0]!=='478.l.85892.t.5'||controller.signal.aborted)return null;
    // Pacing is centralized in bounded(), including the authorization request.
    const envelope=await loadYahooNativePerformance({read:bounded,ids:sorted,now,sleep:async()=>{}});
    return controller.signal.aborted?null:{...envelope,authorizedRequests:requests};
   }catch{return null;}finally{clearTimeout(timer);}
  };
  const work=run().finally(()=>flights.delete(key));
  const promise=Promise.race([work,deadline]);
  flights.set(key,{fingerprint,promise});
  return promise;
 };
}
