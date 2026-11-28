import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotHealth} from './sc3-snapshot-health.mjs';
import {sections} from './sc3-yahoo-full-sync.mjs';
const now=Date.parse('2026-11-26T00:00:00Z');
const rows=()=>sections.map(section=>({section,observed_at:new Date(now-3600000).toISOString(),source:['free_agents','waivers'].includes(section)?'Yahoo Fantasy Basketball league player list':'Yahoo Fantasy Sports API'}));
test('old legacy snapshot does not degrade active health',()=>{const a=rows();a.push({section:'available_players',observed_at:'2020-01-01'});const h=snapshotHealth(a,now);assert.equal(h.status,'ok');assert.equal(h.legacy[0].status,'excluded');assert.equal(h.active.length,8)});
test('missing, stale, future, wrong-source and duplicate active snapshots degrade',()=>{for(const change of [a=>a.pop(),a=>a[0].observed_at='2020-01-01',a=>a[0].observed_at='2030-01-01',a=>a[0].source='wrong',a=>a.push(a[0])]){const a=rows();change(a);assert.equal(snapshotHealth(a,now).status,'degraded')}});
test('legacy alone cannot satisfy active health',()=>assert.equal(snapshotHealth([{section:'available_players',observed_at:new Date(now).toISOString()}],now).status,'degraded'));
