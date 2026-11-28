import assert from 'node:assert/strict';
import {readWaiverOpportunities} from '../sc3-waiver-plan.mjs';
import {enrichWaiverImpact} from '../sc3-waiver-impact.mjs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,join} from 'node:path';
import {chromium,firefox} from '/tmp/sc3-accept.cnyFq1/pw/node_modules/playwright/index.mjs';
import {attachCachedDepth,readCachedPlayerDepth} from '../sc3-depth-cache-consumers.mjs';
import {depthJsonSource} from '../sc3-depth-store.mjs';
const root=resolve(import.meta.dirname,'..');
const stamp='2026-11-23T12:00:00.000Z';
const now=Date.parse(stamp);
const fixtureReader={read:async team=>({status:'FRESH',source:depthJsonSource,observedAt:stamp,rows:[{espnAthleteId:'123',position:'PG',rank:1},{espnAthleteId:'124',position:'C',rank:3},{espnAthleteId:'125',position:'SG',rank:2}].map(r=>({...r,source:depthJsonSource,sourceTimestamp:stamp,injuryMarker:null,injuryMarkerVerified:false}))})};
const fixturePlayers=[{yahooId:'20001',name:'Zeta Guard',nbaTeam:'GSW',eligiblePositions:['PG'],availability:'FREE_AGENT'},{yahooId:'20002',name:'Alpha Center',nbaTeam:'LAL',eligiblePositions:['C'],availability:'FREE_AGENT'}];
const waiverPlayers=Array.from({length:538},(_,i)=>({yahooId:String(30000+i),name:'Waiver '+String(i).padStart(3,'0'),availability:'WAIVERS',yahooRosterStatus:'W (Nov 23)',...(i%2===0?{nbaTeam:'GSW',eligiblePositions:['SG'],status:'GTD'}:{})}));
const snapshotInput={freeAgents:{count:0,observedAt:stamp,players:[]},waivers:{count:538,observedAt:stamp,players:waiverPlayers}};
const days=['2026-11-23','2026-11-24'].map(date=>({date,lineup:[],schedule:{teams:new Set(['GSW'])}}));
const plan=await enrichWaiverImpact(await readWaiverOpportunities(snapshotInput.waivers,days,[{position:'SG',count:1}],{remaining:4,fab:37}),null,{now:new Date(stamp)});
assert.equal(plan.rows.length,538);
const links=[{yahoo_id:'20001',espn_id:'123',status:'verified'},{yahoo_id:'20002',espn_id:'124',status:'verified'},{yahoo_id:'20003',espn_id:'125',status:'verified'}];
let scenario='cold';
let clockTime=now;
const later=new Date(now+2000).toISOString();
const coldReader={read:async team=>{clockTime=now+2000;const r=await fixtureReader.read(team);return {...r,observedAt:later,rows:r.rows.map(x=>({...x,sourceTimestamp:later}))}}};
async function currentSnapshot(){
 if(scenario==='cold'){clockTime=now;return attachCachedDepth(snapshotInput,links,{reader:coldReader,clock:()=>clockTime});}
 const reader={read:async team=>({...await fixtureReader.read(team),status:scenario==='stale'?'STALE_FALLBACK':'UNAVAILABLE',...(scenario==='unavailable'?{rows:[]}: {})})};
 return attachCachedDepth(snapshotInput,links,{reader,now});
}
const season={complete:true,games:14,values:{PTS:25,REB:7,AST:5,STL:1.1,BLK:1,TO:2,'FG%':.51,'FT%':.8,MPG:31}};
let leagueReads=0;
const players=[
 {yahooId:'10001',name:'Verified ESPN Player',slot:'PG',nbaTeam:'GSW',status:'A'},
 {yahooId:'10002',name:'Unmapped Player',slot:'IL',nbaTeam:'LAL',status:'GTD'}
];
const sections=Object.fromEntries(['settings','teams','standings','scoreboard','roster'].map(k=>[k,{}]));
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/api/auto-data'){
  let data={error:'Owner sign-in required'},code=401;
  if(url.searchParams.get('leagueData')==='1'){
   leagueReads++;
   code=200;
   data={mode:'YAHOO_LEAGUE_DATA',rosterPlayers:players,leagueTeams:[{name:'My Team',key:'478.l.85892.t.5'}],
    observedAt:stamp,sections,staleSections:[],readOnly:true,
    injuryEvidence:{mode:'SC3_INJURY_EVIDENCE',status:'verified',yahooObservedAt:stamp,readOnly:true,players:[
      {yahooId:'10001',name:'Verified ESPN Player',rosterSlot:'PG',yahooStatus:'A',espnDepthVerified:true,espnDepthIL:true,consensus:{status:'conflicting_evidence',officialReports:[{status:'Available',gameDate:'2026-11-23',reasonExcerpt:'<fixture>'}]},returnDate:null},
      {yahooId:'10002',name:'Unmapped Player',rosterSlot:'IL',yahooStatus:'GTD',espnDepthVerified:false,espnDepthIL:false,returnDate:null}
    ]}};
  }else if(url.searchParams.get('performance')==='1'){
   code=200;
   data={mode:'YAHOO_LINKED_PERFORMANCE',historyEnd:'2026-11-22',expectedEnd:'2026-11-22',fresh:true,
    source:'ESPN completed regular-season box scores',
    players:[{yahooId:'10001',performance:{season,windows:{3:{complete:true,games:3,values:{PTS:25}}},z:{rank:1},signal:{type:'STABLE'}}},{yahooId:'10002',performance:null}]};
  }else if(url.searchParams.get('playerStats')==='1'){
   code=200;data={mode:'YAHOO_PLAYER_STATS',players:players.map(p=>({yahooId:p.yahooId,stats:null}))};
  }else if(url.searchParams.get('sc3Streaming')==='1'){
   code=200;data={mode:'SC3_STREAMING_AVAILABILITY',leagueId:85892,readOnly:true,...snapshotInput,depthCoverage:{linked:0,total:538,queryAvailable:false},plan:{available:true,acquisitions:{remaining:4,limit:7,used:3,fab:37},days:[],waiverPlan:plan}};
  }else if(url.searchParams.get('freeAgents')==='1'){
   code=200;data={mode:'YAHOO_FREE_AGENTS',players:url.searchParams.get('start')==='0'?[fixturePlayers[0]]:[]};
  }else if(url.searchParams.has('depthTeam')){
   code=200;data={fresh:true,source:depthJsonSource,rows:[{name:'Zeta Guard',position:'PG',rank:1,espnAthleteId:'999'}]};
  }else if(url.searchParams.get('sc3Player')==='1'){
   code=200;data={mode:'SC3_PLAYER_EVALUATION',profile:{...fixturePlayers[0],espnId:'123',observedAt:stamp,identityVerification:{source:'SC3_VERIFIED_LINK'},depth:await readCachedPlayerDepth(fixturePlayers[0],'123',{reader:coldReader,clock:()=>clockTime}),analytics:null},week:{reason:'Fixture only'},season:null,dropOptions:[]};
  }
  res.writeHead(code,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));return;
 }
 const path=url.pathname==='/'?'index.html':url.pathname.slice(1);
 if(!['index.html','player-dialog.mjs','league-data.js','sc3-roster-stat-source.mjs','sc3-keepcut-evidence.mjs','sc3-acquisition-summary.mjs'].includes(path)){
  res.writeHead(404);res.end();return;
 }
 const bytes=await readFile(join(root,path));
 res.writeHead(200,{'content-type':path.endsWith('.html')?'text/html':'text/javascript'});res.end(bytes);
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));

try{
 for(const [name,engine,opts] of [['Chrome',chromium,{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}],['Firefox',firefox,{}]]){
  let browser;
  try{
   browser=await engine.launch({headless:true,...opts});
   const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   const origin='http://127.0.0.1:'+server.address().port;
   await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
   await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
   await page.locator('[data-view="waiver"]').click();
   await page.waitForFunction(()=>document.querySelectorAll('#waiver-plan tbody tr').length===538,{},{timeout:15000});
   const panel=page.locator('#waiver-plan');
   assert.equal(await panel.locator('tbody tr').count(),538);
   assert.equal(await page.locator('#waiver-body tr').count(),538);
   const ids=await panel.locator('tbody tr [data-player-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.playerId));
   assert.equal(new Set(ids).size,538);
   assert.ok(waiverPlayers.every(p=>ids.includes(p.yahooId)));
   assert.match(await panel.innerText(),/538 of 538 waiver players evaluated/);
   assert.match(await panel.innerText(),/4 weekly adds remaining · FAB 37/);
   const missing=panel.locator('tbody tr').filter({has:page.locator('[data-player-id="30001"]')});
   assert.match(await missing.innerText(),/Positions unavailable/);
   assert.match(await missing.innerText(),/Injury status unavailable/);
   assert.match(await missing.innerText(),/Unavailable — Yahoo performance or schedule missing/);
   assert.equal(await missing.locator('td').nth(2).innerText(),'Unavailable');
   const present=panel.locator('tbody tr').filter({has:page.locator('[data-player-id="30000"]')});
   assert.match(await present.innerText(),/SG · GTD/);
   assert.equal(await present.locator('td').nth(2).innerText(),'1');
   assert.equal(await panel.locator('tbody tr').filter({hasText:'Unavailable — Yahoo performance or schedule missing'}).count(),538);
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({browser:name,rows:538,uniqueIds:ids.length,missingMetadata:269,performanceUnavailable:538,fab:37,remainingAdds:4,jsErrors:0,result:'PASS'}));
  }catch(e){console.log(JSON.stringify({browser:name,result:'FAIL',error:e.message.slice(0,500)}));process.exitCode=1;}finally{await browser?.close()}
 }
}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
