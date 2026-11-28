import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ownerBudgetReservation} from './sc3-yahoo-owner-budget.mjs';
import {createOwnerBudgetProvider,ownerBudgetPoolConfig} from './sc3-yahoo-budget-provider.mjs';
import {streamingRoute} from './sc3-streaming-route.mjs';
import {readStreamingAvailability} from './sc3-streaming.mjs';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
const url=process.env.YAHOO_REFRESH_TEST_DATABASE_URL;
test('least privilege durable budget with real PostgreSQL and independent pools', {skip:!url},async t=>{
 const u=new URL(url);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname,'/sc3_refresh_test');assert.equal(u.port,'55432');
 const {Pool}=await import('pg');const a=new Pool({connectionString:url,max:2}),b=new Pool({connectionString:url,max:2});
 // Separate database keeps parallel regression files from touching this fixture.
 const db='sc3_budget_'+process.pid;
 await a.query('create database '+db);
 const fixtureUrl=new URL(url);fixtureUrl.pathname='/'+db;
 const x=new Pool({connectionString:fixtureUrl.href,max:4}),y=new Pool({connectionString:fixtureUrl.href,max:4});
 const roles=['sc3_app','anon','authenticated'];
 const created=[];
 t.after(async()=>{await Promise.all([x.end(),y.end()]);await a.query('drop database '+db);for(const r of ['sc3_budget_app','sc3_budget_owner',...created])await a.query('drop role if exists '+r);await Promise.all([a.end(),b.end()])});
 for(const r of roles){const exists=await a.query('select 1 from pg_roles where rolname=$1',[r]);if(!exists.rowCount){await a.query('create role '+r+' nologin nosuperuser nocreatedb nocreaterole nobypassrls');created.push(r)}}
 await x.query(await readFile(new URL('./supabase/development/sc3_native_budget.sql',import.meta.url),'utf8'));
 const tx=(pool,role='sc3_budget_app',mode='normal')=>async fn=>{
  const c=await pool.connect();
  try{await c.query('begin');await c.query('set local role '+role);const r=await fn(c);await c.query('commit');if(mode==='lostAck')throw Error('synthetic lost commit acknowledgement');return r}catch(e){await c.query('rollback');throw e}finally{c.release()}
 };
 const ra=ownerBudgetReservation(tx(x)),rb=ownerBudgetReservation(tx(y));
 const reset=()=>x.query("update sc3_native_budget.owner_budget set next_allowed=clock_timestamp()-interval '1 second'");
 await t.test('cross instance atomic grant: one of four; restart retains cooldown',async()=>{
  const results=await Promise.all([ra(),rb(),ra(),rb()]);assert.equal(results.filter(Boolean).length,1);
  assert.equal(await ownerBudgetReservation(tx(y))(),false);
  const {rows}=await x.query("select count(*)::int n,min(extract(epoch from next_allowed-clock_timestamp())) seconds from sc3_native_budget.owner_budget");
  assert.equal(rows[0].n,1);assert.ok(Number(rows[0].seconds)>100);
 });
 await t.test('application role has no direct DML, read, truncate, or ownership escalation',async()=>{
  for(const q of ["update sc3_native_budget.owner_budget set next_allowed=now()","insert into sc3_native_budget.owner_budget values ('other',now())","delete from sc3_native_budget.owner_budget","truncate sc3_native_budget.owner_budget","select * from sc3_native_budget.owner_budget","alter table sc3_native_budget.owner_budget disable row level security","create table sc3_native_budget.unwanted(x int)"])
   await assert.rejects(tx(x)(c=>c.query(q)),e=>e.code==='42501');
  const {rows}=await x.query("select pg_has_role('sc3_budget_app','sc3_budget_owner','MEMBER') as member, rolcanlogin,rolsuper,rolbypassrls from pg_roles where rolname='sc3_budget_owner'");
  assert.deepEqual(rows[0],{member:false,rolcanlogin:false,rolsuper:false,rolbypassrls:false});
  assert.equal(await ra(),false);
 });
 await t.test('anon and authenticated cannot invoke or read',async()=>{
  for(const r of ['anon','authenticated','sc3_app']){
   assert.equal(await ownerBudgetReservation(tx(x,r))(),false);
   await assert.rejects(tx(x,r)(c=>c.query('select sc3_native_budget.reserve_owner_budget()')),e=>e.code==='42501');
   await assert.rejects(tx(x,r)(c=>c.query('select * from sc3_native_budget.owner_budget')),e=>e.code==='42501');
  }
 });
 await t.test('fixed owner scope and pinned search path',async()=>{
  await assert.rejects(tx(x)(c=>c.query("select sc3_native_budget.reserve_owner_budget('other')")),e=>e.code==='42883');
  await assert.rejects(x.query("insert into sc3_native_budget.owner_budget values ('other',now())"),e=>e.code==='23514');
  const {rows}=await x.query("select prosecdef,proconfig,pg_get_userbyid(proowner) as owner from pg_proc where oid='sc3_native_budget.reserve_owner_budget()'::regprocedure");
  assert.equal(rows[0].prosecdef,true);assert.deepEqual(rows[0].proconfig,['search_path=pg_catalog']);assert.equal(rows[0].owner,'sc3_budget_owner');
  await reset();assert.equal(await rb(),true);assert.equal(await ra(),false);
 });
 await t.test('lost commit acknowledgement consumes grant and never retries',async()=>{
  await reset();let calls=0;const uncertain=ownerBudgetReservation(async fn=>{calls++;return tx(x,'sc3_budget_app','lostAck')(fn)});
  assert.equal(await uncertain(),false);assert.equal(calls,1);assert.equal(await rb(),false);
  const {rows}=await x.query("select extract(epoch from next_allowed-clock_timestamp()) seconds from sc3_native_budget.owner_budget");assert.ok(Number(rows[0].seconds)>100);
 });
 await t.test('abort, unavailable store and malformed grant fail closed',async()=>{
  const ac=new AbortController();ac.abort();assert.equal(await ra({signal:ac.signal}),false);
  assert.equal(await ownerBudgetReservation(async()=>{throw Error('down')})(),false);
  for(const r of [{rowCount:1,rows:[{granted:'true'}]},{rowCount:0,rows:[]},{rowCount:2,rows:[{granted:true}]}])assert.equal(await ownerBudgetReservation(fn=>fn({query:async()=>r}))(),false);
 });
 await x.query("alter role sc3_budget_app login password 'fixture-budget-ci-only'");
 const config={host:'127.0.0.1',port:55432,database:db,user:'sc3_budget_app',password:'fixture-budget-ci-only'};
 const providerA=createOwnerBudgetProvider({...config,application_name:'sc3_budget_fixture_A'},{fixture:true});
 const providerB=createOwnerBudgetProvider({...config,application_name:'sc3_budget_fixture_B'},{fixture:true});
 try{
 await t.test('dedicated actual pools commit before success; durable 105 second cooldown',async()=>{
  await reset();
  const results=await Promise.all([providerA.reserve(),providerB.reserve(),providerA.reserve(),providerB.reserve()]);
  assert.equal(results.filter(Boolean).length,1);
  const {rows}=await x.query("select extract(epoch from next_allowed-clock_timestamp()) seconds from sc3_native_budget.owner_budget");
  assert.ok(Number(rows[0].seconds)>103&&Number(rows[0].seconds)<=105);
  assert.equal(await providerB.reserve(),false);
  const direct=new Pool({...config,max:1});
  try{await assert.rejects(direct.query('update sc3_native_budget.owner_budget set next_allowed=now()'),e=>e.code==='42501')}finally{await direct.end()}
 });
 await t.test('unexpected direct privileges deny budget reservation before upstream',async()=>{
  await reset();await x.query('grant select on sc3_native_budget.owner_budget to sc3_budget_app');
  try{assert.equal(await providerA.reserve(),false)}finally{await x.query('revoke select on sc3_native_budget.owner_budget from sc3_budget_app')}
  assert.equal(await providerB.reserve(),true);
 });
 await t.test('real database lock timeout and connection termination deny; pool recovers',async()=>{
  await reset();
  const locker=await x.connect();
  const short=createOwnerBudgetProvider({...config,application_name:'sc3_budget_fixture_short'},{timeoutMs:100,fixture:true});
  try{
   await locker.query('begin');await locker.query('lock table sc3_native_budget.owner_budget in access exclusive mode');
   let start=performance.now();assert.equal(await short.reserve(),false);assert.ok(performance.now()-start<1000);
   const pending=providerA.reserve();
   let pid;
   for(let i=0;i<80&&!pid;i++){const r=await y.query("select pid from pg_stat_activity where application_name='sc3_budget_fixture_A' and wait_event_type='Lock'");pid=r.rows[0]?.pid;if(!pid)await delay(5)}
   assert.ok(pid);await y.query('select pg_terminate_backend($1)',[pid]);assert.equal(await pending,false);
   await locker.query('rollback');
   assert.equal(await providerB.reserve(),true);assert.equal(await providerA.reserve(),false);
  }finally{await locker.query('rollback').catch(()=>{});locker.release();await short.close()}
 });
 await t.test('caller abort while database locked prevents grant and upstream',async()=>{
  await reset();const locker=await x.connect();const ac=new AbortController();
  try{await locker.query('begin');await locker.query('lock table sc3_native_budget.owner_budget in access exclusive mode');
   const pending=providerA.reserve({signal:ac.signal});await delay(50);ac.abort();assert.equal(await pending,false);
   await locker.query('rollback');assert.equal(await providerB.reserve(),true);
  }finally{await locker.query('rollback').catch(()=>{});locker.release()}
 });
 const ids=Array.from({length:538},(_,i)=>String(30000+i));
 const values={'FG%':.5,'FT%':.8,'3PM':1,PTS:12,REB:3,AST:4,STL:1,BLK:1,TO:2,FGM:4,FGA:8,FTM:4,FTA:5,GP:8,MPG:25};
 const cats=Object.keys(values).map((name,i)=>({stat:{stat_id:i+1,name}}));
 const env={VERCEL_ENV:'production',SC3_SHARED_DB:'1',SC3_PRODUCTION_READS:'1',SC3_YAHOO_NATIVE_READ:'1'};
 const stamp=new Date().toISOString();
 const rows=[{section:'free_agents',observed_at:stamp,payload:{leagueId:85892,sourceFilter:'FA',complete:true,individualOwnershipVerified:true,count:0,players:[]}},{section:'waivers',observed_at:stamp,payload:{leagueId:85892,sourceFilter:'W',complete:true,individualOwnershipVerified:true,count:ids.length,players:ids.map(yahooId=>({yahooId,name:'Synthetic '+yahooId,availability:'WAIVERS',yahooRosterStatus:'W (Nov 28)'}))}}];
 const counts={reads:0,refresh:0,loads:0};
 const mockRead=async path=>{
  counts.reads++;
  if(path.startsWith('users;'))return [{key:'478.l.85892.t.5'}];
  if(path.startsWith('game/'))return cats;
  return path.match(/player_keys=([^/]+)/)[1].split(',').map(key=>({player:[[{player_id:key.split('.').at(-1)},{player_key:key}],{player_stats:{coverage_type:'average_season',stats:Object.values(values).map((value,i)=>({stat:{stat_id:i+1,value}}))}}]}));
 };
 const makeDeps=(provider,overrides={})=>({requireRead:async(req,res)=>{if(req.headers['x-fixture-owner']!=='yes'){res.status(401).json({error:'fixture denied'});return false}return true},env,loadSession:async()=>{counts.loads++;return {fixture:true}},findTeams:r=>r,
  createClient:()=>({readWithoutRefresh:mockRead,read:()=>{counts.refresh++;throw Error('forbidden')}}),reserveOwnerBudget:provider?.reserve,
  readerOptions:{sleep:async()=>{}},readAvailability:opts=>readStreamingAvailability(opts,{transaction:async fn=>fn({query:async()=>({rows})}),verifyOwnership:async()=>({status:'MATCH'}),depthEnabled:()=>false,planBuilder:async(_r,_rows,{yahooRecords})=>({coverage:yahooRecords.size})}),...overrides});
 const request=async(deps,headers={},query='waiverImpact=1')=>{
  const server=createServer((req,res)=>{req.query=Object.fromEntries(new URL(req.url,'http://127.0.0.1').searchParams);res.status=n=>{res.statusCode=n;return res};res.json=o=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(o));return res};streamingRoute(req,res,deps).catch(()=>{res.statusCode=500;res.end()})});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{const r=await fetch('http://127.0.0.1:'+server.address().port+'/?'+query,{headers:{cookie:'yahoo_session='+'z'.repeat(43),...headers}});return {status:r.status,cache:r.headers.get('cache-control'),body:await r.json()}}
  finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
 };
 await t.test('real streaming route with synthetic upstream, 538 IDs and 24 calls; cooldown denies second request',async()=>{
  await reset();const denied=await request(makeDeps(providerA));assert.equal(denied.status,401);assert.equal(counts.reads,0);
  const a=await request(makeDeps(providerA),{'x-fixture-owner':'yes'});assert.equal(a.status,200);assert.equal(a.cache,'private, no-store');assert.equal(a.body.waivers.count,538);assert.equal(a.body.plan.coverage,538);assert.equal(counts.reads,24);
  const b=await request(makeDeps(providerB),{'x-fixture-owner':'yes'});assert.equal(b.body.plan.coverage,0);assert.equal(counts.reads,24);assert.equal(counts.refresh,0);
  const noProvider=await request(makeDeps(null),{'x-fixture-owner':'yes'});assert.equal(noProvider.body.plan.coverage,0);assert.equal(counts.reads,24);
 });
 await t.test('actual 45 second deadline clamps 60 second override; late upstream cannot continue',async()=>{
  await reset();let unblock,reads=0;const start=performance.now();
  const deps=makeDeps(providerA,{readerOptions:{timeoutMs:60000,sleep:async()=>{}},createClient:()=>({readWithoutRefresh:()=>{reads++;return new Promise(r=>{unblock=r})}})});
  const r=await request(deps,{'x-fixture-owner':'yes'});
  const elapsed=performance.now()-start;assert.ok(elapsed>=44500&&elapsed<48000,'elapsed '+elapsed);assert.equal(r.body.plan.coverage,0);assert.equal(reads,1);
  unblock([{key:'478.l.85892.t.5'}]);await delay(50);assert.equal(reads,1);assert.equal(await providerB.reserve(),false);
  console.log('REAL_DEADLINE_MS='+Math.round(elapsed));
 });
 }finally{await Promise.all([providerA.close(),providerB.close()])}
});
test('redirect errors are enforced in shared transport',async()=>{
 const {read}=await import('./api/auto-data.js');
 const original=globalThis.fetch;let calls=0;
 try{globalThis.fetch=async(_url,opts)=>{calls++;assert.equal(opts.redirect,'error');throw Error('redirect rejected')};await assert.rejects(read('synthetic','fixture'));assert.equal(calls,1)}finally{globalThis.fetch=original}
});

test('budget deployment configuration rejects role, host, TLS and connection option overrides',()=>{
 const valid={host:'db.bmsfbcuausbfzheufjtc.supabase.co',port:5432,database:'postgres',user:'sc3_budget_app',password:'synthetic'};
 const c=ownerBudgetPoolConfig(valid);assert.equal(c.ssl.rejectUnauthorized,true);assert.equal(c.ssl.minVersion,'TLSv1.2');assert.equal(c.ssl.ca.length,2);
 const pooler=ownerBudgetPoolConfig({...valid,host:'aws-0-us-west-1.pooler.supabase.com',user:'sc3_budget_app.bmsfbcuausbfzheufjtc'});assert.equal(pooler.port,5432);
 for(const bad of [{host:'example.com'},{user:'sc3_app'},{port:6543},{database:'other'},{ssl:false},{connectionString:'synthetic'},{options:'-c role=postgres'},{password:''}])assert.throws(()=>ownerBudgetPoolConfig({...valid,...bad}));
 assert.throws(()=>ownerBudgetPoolConfig({...valid,host:'127.0.0.1',port:55432,database:'sc3_budget_1'}));
 assert.equal(ownerBudgetPoolConfig({...valid,host:'127.0.0.1',port:55432,database:'sc3_budget_1'},{fixture:true}).ssl,false);
});
