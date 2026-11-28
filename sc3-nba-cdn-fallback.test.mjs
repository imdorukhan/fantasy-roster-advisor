import test from 'node:test';
import assert from 'node:assert/strict';
import {cdnCandidates,discoverCdnReport,readOfficialInjuries} from './sc3-nba-official-injuries.mjs';
const now=new Date('2026-11-26T02:20:00Z');
const candidates=cdnCandidates(now), url=candidates[0].url;
const item=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
const pages=[{width:842,items:[item('Injury Report: 11/25/26 09:15 PM',289,533),item('Page 1 of 1',399,50),item('Game Date',23,480),item('Player Name',425,480),item('Current Status',586,480),item('11/25/2026',24,459),item('DET@ORL',200,459),item('Detroit Pistons',265,459),item('Fixture, Player',426,459),item('Out',587,459)]}];
const catalog=[{espnId:'1',name:'Player Fixture',team:'DET'}];
test('bounded candidates are official, unique and nonfuture',()=>{assert.equal(candidates.length,19);assert.equal(new Set(candidates.map(x=>x.url)).size,19);assert.ok(candidates.every(x=>x.url.startsWith('https://ak-static.cms.nba.com/')&&Date.parse(x.publishedAt)<=+now));assert.match(url,/2026-11-25_09_15PM/);});
test('fallback reads validated PDF and marks coverage incomplete',async()=>{const calls=[];const r=await discoverCdnReport({now,catalog,extract:async()=>pages,fetcher:async(u,o)=>{calls.push(u);assert.equal(o.redirect,'error');return u===url?new Response('%PDF-fixture'):new Response('',{status:404})}});assert.equal(r.matched,1);assert.equal(r.latestGuaranteed,false);assert.equal(r.indexCoverage,0);assert.equal(calls.length,3)});
test('index fallback is explicitly opt-in',async()=>{const fetcher=async u=>u===url?new Response('%PDF-fixture'):new Response('',{status:403});await assert.rejects(readOfficialInjuries({now,catalog,fetcher,extract:async()=>pages}),/index unavailable/);assert.equal((await readOfficialInjuries({now,catalog,fetcher,extract:async()=>pages,cdnFallback:true})).matched,1)});
test('HTML, oversized, and wrong title PDFs are rejected within request budget',async()=>{let n=0;await assert.rejects(discoverCdnReport({now,catalog,extract:async()=>[{...pages[0],items:pages[0].items.map(x=>x.str.startsWith('Injury Report:')?{...x,str:'Injury Report: 11/24/26 09:15 PM'}:x)}],fetcher:async()=>{n++;return n===1?new Response('<html>'):n===2?new Response('%PDF-',{headers:{'content-length':'4194305'}}):new Response('%PDF-fixture')}}),/sample unavailable/);assert.equal(n,19)});
test('DST ambiguous fall-back hour is excluded and spring-forward has no nonexistent hour',()=>{
 const fall=cdnCandidates(new Date('2026-11-01T07:15:00Z'));
 assert.ok(fall.every(x=>!x.url.includes('2026-11-01_01_')));
 const spring=cdnCandidates(new Date('2026-03-08T08:15:00Z'));
 assert.ok(spring.every(x=>!x.url.includes('2026-03-08_02_')));
});
test('redirected response and unexpected final URL never qualify',async()=>{
 let n=0;
 await assert.rejects(discoverCdnReport({now,catalog,extract:async()=>pages,fetcher:async()=>{n++;const r=new Response('%PDF-fixture');Object.defineProperty(r,'redirected',{value:true});return r}}),/sample unavailable/);
 assert.equal(n,19);
 await assert.rejects(discoverCdnReport({now,catalog,extract:async()=>pages,fetcher:async()=>{const r=new Response('%PDF-fixture');Object.defineProperty(r,'url',{value:'https://example.invalid/a.pdf'});return r}}),/sample unavailable/);
});
test('actual timeout signal aborts a pending request and total budget bounds new requests',async()=>{
 let n=0;const start=Date.now();
 await assert.rejects(discoverCdnReport({now,catalog,extract:async()=>pages,fetcher:async(u,{signal})=>{n++;if(n<=3)await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,2200);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason)},{once:true})});return new Response('',{status:404})}}),/sample unavailable/);
 assert.equal(n,19);assert.ok(Date.now()-start>=1600&&Date.now()-start<5000);
});
import {compareInjurySources} from './sc3-injury-consensus.mjs';
test('fallback evidence cannot authorize actions and is excluded next Eastern day or with ambiguous IDs',async()=>{
 const report=await discoverCdnReport({now,catalog,extract:async()=>pages,fetcher:async u=>u===url?new Response('%PDF-fixture'):new Response('',{status:404})});
 const player={yahooId:'fixture',name:'Player Fixture',nbaTeam:'DET',status:'A'};
 const ids=[{yahoo_id:'fixture',espn_id:'1',status:'verified'}];
 const same=compareInjurySources(player,ids,report,+now);assert.equal(same.status,'flagged');assert.equal(same.medicalClearance,false);assert.equal(same.executable,false);
 assert.equal(compareInjurySources(player,ids,report,Date.parse('2026-11-26T05:01:00Z')).officialReports.length,0);
 assert.equal(compareInjurySources(player,[...ids,{...ids[0],espn_id:'2'}],report,+now).officialReports.length,0);
});
