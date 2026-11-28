import {sc3ProductionEnabled} from './sc3-yahoo-bridge.mjs';
import {createOwnerBudgetProvider} from './sc3-yahoo-budget-provider.mjs';
// The production-only provider has a dedicated credential and a fixed session-pooler identity.
// No inherited general-purpose database password, preview authorization or request input.
export function makeProductionOwnerBudgetReservation(env=process.env,createProvider=createOwnerBudgetProvider){
 if(!sc3ProductionEnabled(env)||env.SC3_YAHOO_NATIVE_READ!=='1')return undefined;
 const password=env.SC3_YAHOO_BUDGET_PASSWORD;
 if(typeof password!=='string'||!password||/[\r\n\u0000]/.test(password))return undefined;
 const config={host:'aws-0-us-west-1.pooler.supabase.com',port:5432,database:'postgres',user:'sc3_budget_app.bmsfbcuausbfzheufjtc',password,application_name:'sc3_budget_native'};
 let provider;
 return async ({signal}={})=>{
  if(signal?.aborted)return false;
  try{
   provider??=createProvider(config);
   return await provider.reserve({signal})===true&&!signal?.aborted;
  }catch{return false;}
 };
}
// One lazy pool per warm process; no connection is opened before an authorized reservation.
export const productionOwnerBudgetReservation=makeProductionOwnerBudgetReservation();
