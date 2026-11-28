import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOfficialPages,officialPublication,selectOfficialReport,officialIndexUrls,discoverOfficialReport,readOfficialInjuries,extractOfficialPages} from './sc3-nba-official-injuries.mjs';
const url='https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-11-24_01_00PM.pdf';
const publishedAt='2026-11-24T18:00:00.000Z',observedAt='2026-11-24T18:15:00.000Z';
const item=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
const header=[item('Injury Report: 11/24/26 01:00 PM',289,533)];
const footer=i=>item('Page '+i+' of 2',399,50);
const page1={width:842,items:[...header,footer(1),item('Game Date',23,480),item('Game Time',120,480),item('Matchup',200,480),item('Team',264,480),item('Player Name',425,480),item('Current Status',586,480),item('Reason',666,480),item('11/24/2026',24,459),item('07:00 (ET)',120,459),item('DET@ORL',200,459),item('Detroit Pistons',265,459),item('Cunningham, Cade',426,459),item('Probable',587,459),item('Knee',667,459)]};
const page2={width:842,items:[...header,footer(2),item('Duren, Jalen',426,505),item('Out',587,505),item('Hamstring',667,505),item('Orlando Magic',265,475),item('NOT YET SUBMITTED',667,475)]};
const catalog=[{espnId:'1',name:'Cade Cunningham',team:'DET'},{espnId:'2',name:'Jalen Duren',team:'DET'}];
test('official PDF parser validates real-shaped continuation, publication, team, page count and non-submission',()=>{
 assert.equal(officialPublication(url),publishedAt);
 assert.equal(officialPublication('https://example.org/a.pdf'),null);
 const future=url.replace('01_00PM','02_00PM');
 assert.equal(selectOfficialReport(future+' '+url,new Date(observedAt)).url,url);
 const out=parseOfficialPages([page1,page2],catalog,{url,publishedAt,observedAt});
 assert.equal(out.parsed,2);assert.equal(out.matched,2);assert.equal(out.notSubmitted.length,1);assert.equal(out.rows[1].status,'Out');assert.equal(out.rows[1].nbaTeam,'DET');
 assert.equal(out.rows[0].kind,'GAME_STATUS_NOT_RETURN_ESTIMATE');
 assert.throws(()=>parseOfficialPages([page1],catalog,{url,publishedAt,observedAt}),/sequence/);
 assert.throws(()=>parseOfficialPages([page1,page2],catalog,{url,publishedAt,observedAt:'2026-11-24T17:00Z'}),/provenance/);
 assert.equal(parseOfficialPages([page1,page2],[...catalog,{...catalog[0],espnId:'3'}],{url,publishedAt,observedAt}).matched,1);
});
test('dual official indices choose newest published candidate and tolerate one unavailable source',async()=>{
 const now=new Date(observedAt);
 const [official,main]=officialIndexUrls(now);
 assert.equal(official,'https://official.nba.com/nba-injury-report-2026-27-season/');
 assert.equal(officialIndexUrls(new Date('2027-01-02T12:00Z'))[0],official);
 const older=url.replace('01_00PM','12_45PM'),future=url.replace('01_00PM','02_00PM');
 const calls=[];
 const fetcher=async u=>{calls.push(u);if(u===official)throw Error('network');if(u===main)return new Response(older+' '+url+' '+future);if(u===url)return new Response('%PDF-fixture');throw Error('unexpected URL');};
 const selected=await discoverOfficialReport({fetcher,now});
 assert.equal(selected.url,url);assert.equal(selected.indexCoverage,1);assert.equal(selected.indexUrl,main);
 const result=await readOfficialInjuries({fetcher,now,transaction:fn=>fn({query:async()=>({rows:catalog})}),extract:async()=>[page1,page2]});
 assert.equal(result.matched,2);assert.equal(result.indexCoverage,1);assert.match(result.documentDigest,/^[a-f0-9]{64}$/);assert.ok(calls.includes(url));
 const newer=url.replace('01_00PM','01_15PM');
 const latest=await discoverOfficialReport({now,fetcher:async u=>new Response(u===official?newer:url)});
 assert.equal(latest.url,newer);assert.equal(latest.indexCoverage,2);
 await assert.rejects(discoverOfficialReport({now,fetcher:async()=>new Response(future)}),/Fresh official report unavailable/);
 await assert.rejects(discoverOfficialReport({now,fetcher:async()=>new Response('x',{status:503})}),/NBA report index unavailable/);
});
test('serverless text extractor actually loads a minimal generated PDF without native rendering',async()=>{
 // Deterministic PDF fixture generated here, not a real NBA report or prediction.
 const stream='BT /F1 12 Tf 50 100 Td (Fixture PDF text) Tj ET';
 const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
 let pdf='%PDF-1.4\n',offsets=[0];
 for(const [i,obj] of objs.entries()){offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';}
 const start=pdf.length;pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
 const pages=await extractOfficialPages(new TextEncoder().encode(pdf));
 assert.equal(pages.length,1);assert.equal(pages[0].width,842);assert.ok(pages[0].items.some(i=>i.str==='Fixture PDF text'));
});
