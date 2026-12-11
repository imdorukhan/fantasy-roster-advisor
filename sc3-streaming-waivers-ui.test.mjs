import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {attachVerifiedDepth} from './sc3-verified-depth.mjs';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
test('Streaming UI lists W players and never falls back to FA',()=>{
 const render=html.slice(html.indexOf('function renderFreeAgents(){'),html.indexOf('async function loadFreeAgents('));
 assert.match(render,/waivers\.players\.filter\(p=>p\.availability==='WAIVERS'/);
 assert.match(render,/esc\(p\.yahooRosterStatus\)/);
 assert.match(render,/streaming-waiver-plan/);
 assert.doesNotMatch(render,/freeAgents\.players|<td>Free agent/);
 assert.doesNotMatch(html,/live=1&freeAgents=1|plan\.shortlist/);
});
test('verified depth preserves waiver status',()=>{
 const p={yahooId:'10',name:'Test',nbaTeam:'GSW',availability:'WAIVERS',yahooRosterStatus:'W (Dec 12)'};
 const row={yahoo_id:'10',espn_id:'123',status:'verified',nba_team:'GS',position:'PG',rank:2,observed_at:'2026-12-11T12:00:00Z'};
 const out=attachVerifiedDepth({freeAgents:{count:1,players:[p]}},[row],Date.parse('2026-12-11T13:00:00Z'));
 assert.equal(out.freeAgents.players[0].yahooRosterStatus,p.yahooRosterStatus);
 assert.equal(out.freeAgents.players[0].depthRanks[0].rank,2);
});
