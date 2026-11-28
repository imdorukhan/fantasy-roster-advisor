import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import {buildInjuryEvidence} from './sc3-injury-evidence.mjs';import {extractOfficialPages} from './sc3-nba-official-injuries.mjs';
test('empty NBA report explicitly shows pending team coverage without availability claim',()=>{
 const now=Date.parse('2026-11-26T11:30:00Z'),stamp=new Date(now).toISOString();
 const roster=[{yahooId:'1',name:'Fixture Player',nbaTeam:'CLE',status:'A',slot:'PG'}];
 const official={source:'NBA_OFFICIAL',url:'https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-11-26_06_15AM.pdf',publishedAt:'2026-11-26T11:15:00.000Z',observedAt:stamp,readOnly:true,rows:[],parsed:0,notSubmitted:[{gameDate:'2026-11-27',nbaTeam:'CLE'},{gameDate:'2026-11-27',nbaTeam:'CLE'},{gameDate:'2026-11-27',nbaTeam:'BOS'}]};
 const report=buildInjuryEvidence(roster,[],stamp,now,{official});assert.equal(report.players.length,0);
 const html=readFileSync(new URL('./index.html',import.meta.url),'utf8'),start=html.indexOf('function renderInjuryEvidence('),fn=html.slice(start,start+html.slice(start).indexOf('\n}\n')+3);
 const status={},body={};vm.runInNewContext(fn+'\nrenderInjuryEvidence(league)',{league:{injuryEvidence:report,rosterPlayers:roster},document:{querySelector:s=>s==='#injury-source-status'?status:body},Date});
 assert.match(status.textContent,/2026-11-27 — 2 teams NOT YET SUBMITTED/);assert.match(body.innerHTML,/availability is not established/);assert.doesNotMatch(body.innerHTML,/NBA official: Available/);
});
test('worker rejects oversized bytes before spawning',async()=>assert.rejects(extractOfficialPages(new Uint8Array(4194305)),/size limit/));
test('worker deadline terminates extraction',async()=>assert.rejects(extractOfficialPages(new TextEncoder().encode('%PDF-1.4'),{timeoutMs:1}),/timeout/));
test('malformed worker PDF fails closed',async()=>assert.rejects(extractOfficialPages(new TextEncoder().encode('%PDF-1.4\ninvalid')),/rejected document/));
test('bounded queue rejects seventh concurrent PDF and drains after failures',async()=>{
 const bytes=new TextEncoder().encode('%PDF-1.4\ninvalid');
 const results=await Promise.allSettled(Array.from({length:7},()=>extractOfficialPages(bytes)));
 assert.equal(results.filter(x=>x.status==='rejected'&&/queue full/.test(x.reason.message)).length,1);
 assert.equal(results.filter(x=>x.status==='rejected').length,7);
 await assert.rejects(extractOfficialPages(bytes),/rejected document/);
});
test('queued timeout expires without leaving an occupied slot',async()=>{
 const bytes=new TextEncoder().encode('%PDF-1.4\ninvalid');
 const a=extractOfficialPages(bytes),b=extractOfficialPages(bytes),c=extractOfficialPages(bytes,{timeoutMs:1});
 const r=await Promise.allSettled([a,b,c]);assert.match(r[2].reason.message,/timeout/);
 await assert.rejects(extractOfficialPages(bytes),/rejected document/);
});
