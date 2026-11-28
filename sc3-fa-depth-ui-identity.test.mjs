import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('FA and waiver UI never infer depth identity from a matching name',()=>{
 const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
 const source=html.slice(html.indexOf('function faDepthFor('),html.indexOf('function faRank('));
 const context=vm.createContext({faDepthCache:new Map([['CLE',{fresh:true,rows:[{name:'Fixture',position:'PG',rank:1}]}]]),faNormalize:x=>x});
 vm.runInContext(source,context);
 const p={name:'Fixture',nbaTeam:'CLE'};
 assert.equal(context.faDepthFor(p).length,0);
 assert.equal(context.faDepthFor({...p,depthRanks:[]}).length,0);
 assert.equal(context.faDepthFor({...p,depthRanks:[{position:'PG',rank:1},{position:'C',rank:21}]}).length,1);
});
