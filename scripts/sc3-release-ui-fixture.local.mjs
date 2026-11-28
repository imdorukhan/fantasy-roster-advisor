import assert from 'node:assert/strict';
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
const fixtureWaiver={yahooId:'20003',name:'Fixture Waiver',nbaTeam:'GSW',eligiblePositions:['SG'],availability:'WAIVERS',yahooRosterStatus:'W (Nov 27)'};
const linked=await attachCachedDepth({freeAgents:{count:2,observedAt:stamp,players:fixturePlayers},waivers:{count:1,observedAt:stamp,players:[fixtureWaiver]}},[{yahoo_id:'20001',espn_id:'123',status:'verified'},{yahoo_id:'20002',espn_id:'124',status:'verified'},{yahoo_id:'20003',espn_id:'125',status:'verified'}],{reader:fixtureReader,now});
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
   code=200;data={mode:'SC3_STREAMING_AVAILABILITY',leagueId:85892,readOnly:true,...linked,plan:{available:false,reason:'Schedule not checked'}};
  }else if(url.searchParams.get('sc3Player')==='1'){
   code=200;data={mode:'SC3_PLAYER_EVALUATION',profile:{...fixturePlayers[0],espnId:'123',observedAt:stamp,identityVerification:{source:'SC3_VERIFIED_LINK'},depth:await readCachedPlayerDepth(fixturePlayers[0],'123',{reader:fixtureReader,now}),analytics:null},week:{reason:'Fixture only'},season:null,dropOptions:[]};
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
   await page.locator('[data-view="freeagents"]').click();
   await page.waitForFunction(()=>document.querySelector('#fa-body')?.textContent.includes('Zeta Guard'),{},{timeout:12000});
   assert.match(await page.locator('#fa-status').textContent(),/Verified Yahoo–ESPN depth links: 2\/2/);
   assert.match(await page.locator('#fa-body').textContent(),/PG #1/);
   await page.locator('#fa-body [data-player-id="20001"]').click();
   await page.locator('#sc3-player-content summary').filter({hasText:'ESPN depth chart'}).click({timeout:10000});
   const content=await page.locator('#sc3-player-content').textContent();
   assert.match(content,/Unknown/);assert.ok(content.includes(depthJsonSource));assert.doesNotMatch(content,/No IL marker/);
   await page.locator('#sc3-player-dialog .player-card-close').click();
   await page.locator('[data-view="waiver"]').click();
   await page.waitForFunction(()=>document.querySelector('#waiver-body')?.textContent.includes('Fixture Waiver'),{},{timeout:12000});
   await page.locator('#waiver-results summary').click();
   assert.match(await page.locator('#waiver-body').innerText(),/SG #2/);
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({browser:name,faCoverage:'2/2',waiverRank:'SG #2',playerProvenance:'PASS',unknownIL:'PASS',jsErrors:0}));
  }catch(e){console.log(JSON.stringify({browser:name,result:'FAIL',error:e.message.slice(0,500)}));process.exitCode=1;}finally{await browser?.close()}
 }
}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
