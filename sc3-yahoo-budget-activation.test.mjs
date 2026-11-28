import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProductionOwnerBudgetReservation} from './sc3-yahoo-budget-activation.mjs';
const enabled={VERCEL_ENV:'production',SC3_SHARED_DB:'1',SC3_PRODUCTION_READS:'1',SC3_YAHOO_NATIVE_READ:'1',SC3_YAHOO_BUDGET_PASSWORD:'synthetic-only'};
test('activation remains closed outside explicitly enabled production and without a dedicated credential',()=>{
 for(const override of [{VERCEL_ENV:'preview'},{VERCEL_ENV:'development'},{SC3_ISOLATED:'1'},{SC3_SHARED_DB:'0'},{SC3_PRODUCTION_READS:'0'},{SC3_YAHOO_NATIVE_READ:'0'},{SC3_YAHOO_BUDGET_PASSWORD:undefined},{SC3_YAHOO_BUDGET_PASSWORD:''},{SC3_YAHOO_BUDGET_PASSWORD:'invalid\nvalue'}]){
  assert.equal(makeProductionOwnerBudgetReservation({...enabled,...override},()=>assert.fail('must not instantiate')),undefined);
 }
});
test('lazy dedicated session pooler configuration is fixed and shared across reservations',async()=>{
 let created=0,reserved=0;
 const ac=new AbortController();
 const reserve=makeProductionOwnerBudgetReservation({...enabled,PGHOST:'unexpected',PGUSER:'postgres'},config=>{
  created++;
  assert.deepEqual(config,{host:'aws-0-us-west-1.pooler.supabase.com',port:5432,database:'postgres',user:'sc3_budget_app.bmsfbcuausbfzheufjtc',password:'synthetic-only',application_name:'sc3_budget_native'});
  return {reserve:async ({signal})=>{assert.equal(signal,ac.signal);reserved++;return true}};
 });
 assert.equal(created,0);
 assert.equal(await reserve({signal:ac.signal}),true);
 assert.equal(await reserve({signal:ac.signal}),true);
 assert.equal(created,1);assert.equal(reserved,2);
 ac.abort();
 assert.equal(await reserve({signal:ac.signal}),false);assert.equal(reserved,2);
});
test('provider initialization, denied reservation, error and abort fail closed',async()=>{
 for(const factory of [()=>{throw Error('synthetic failure')},()=>({reserve:async()=>false}),()=>({reserve:async()=>{throw Error('synthetic failure')}}),()=>({reserve:async()=>1})]){
  assert.equal(await makeProductionOwnerBudgetReservation(enabled,factory)(),false);
 }
 const ac=new AbortController();
 const reserve=makeProductionOwnerBudgetReservation(enabled,()=>({reserve:async()=>{ac.abort();return true}}));
 assert.equal(await reserve({signal:ac.signal}),false);
});
