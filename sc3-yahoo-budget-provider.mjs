import {Pool} from 'pg';
import {ownerBudgetReservation} from './sc3-yahoo-owner-budget.mjs';
import {supabaseRoots} from './sc3-supabase-ca.mjs';
const ref='bmsfbcuausbfzheufjtc', role='sc3_budget_app';
const hosted=new Map([['db.'+ref+'.supabase.co',role],['aws-0-us-west-1.pooler.supabase.com',role+'.'+ref]]);
// No arbitrary pg options, connection strings, inherited SSL options or role override.
export function ownerBudgetPoolConfig(config,{fixture=false}={}){
 if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).some(k=>!['host','port','database','user','password','application_name'].includes(k)))throw Error('Explicit budget configuration required');
 const {host,port,database,user,password,application_name}=config;
 if(typeof password!=='string'||!password||/[\r\n\u0000]/.test(password))throw Error('Budget credential required');
 if(application_name!==undefined&&(typeof application_name!=='string'||!/^sc3_budget_[A-Za-z0-9_]{1,40}$/.test(application_name)))throw Error('Invalid budget application name');
 const local=fixture===true&&host==='127.0.0.1'&&port===55432&&/^sc3_budget_\d+$/.test(database)&&user===role;
 const remote=fixture===false&&port===5432&&database==='postgres'&&hosted.get(host)===user&&typeof user==='string';
 if(!local&&!remote)throw Error('Budget database scope rejected');
 return {host,port,database,user,password,application_name:application_name||'sc3_budget_provider',ssl:local?false:{ca:supabaseRoots,rejectUnauthorized:true,minVersion:'TLSv1.2'},options:'',statement_timeout:1500,lock_timeout:750,idle_in_transaction_session_timeout:2500};
}
const roleSQL="select current_user as role,session_user as login, r.rolsuper,r.rolbypassrls,r.rolcreaterole,r.rolcreatedb,pg_has_role(current_user,'sc3_budget_owner','MEMBER') as owner_member,pg_has_role(current_user,'sc3_app','MEMBER') as app_member,has_function_privilege(current_user,'sc3_native_budget.reserve_owner_budget()','EXECUTE') as can_reserve,exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p','v','m','f') and n.nspname in ('sc3','public','sc3_native_budget') and (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE'))) as table_access from pg_roles r where r.rolname=current_user";
async function verifyBudgetRole(c){
 const r=(await c.query(roleSQL)).rows[0];
 if(r?.role!==role||r.login!==role||r.rolsuper!==false||r.rolbypassrls!==false||r.rolcreaterole!==false||r.rolcreatedb!==false||r.owner_member!==false||r.app_member!==false||r.can_reserve!==true||r.table_access!==false)throw Error('Budget role verification failed');
}
// Dedicated pool, supplied configuration only. No environment lookup or fallback.
// The caller must supply an independently approved, least-privilege database login.
export function createOwnerBudgetProvider(config,{timeoutMs=3000,fixture=false}={}){
 const scoped=ownerBudgetPoolConfig(config,{fixture});
 if(!Number.isInteger(timeoutMs)||timeoutMs<50||timeoutMs>3000)throw Error('Invalid budget transaction timeout');
 const pool=new Pool({...scoped,max:2,connectionTimeoutMillis:timeoutMs,idleTimeoutMillis:10000,allowExitOnIdle:true});
 pool.on('error',()=>{}); // idle connection errors must not expose details or crash the process
 let closed=false;
 const transaction=async(fn,{signal}={})=>{
  if(closed||signal?.aborted)throw Error('Budget unavailable');
  let client,expired=false,releaseDone=false,timer;
  const clientError=()=>{expired=true};
  const release=(destroy=false)=>{if(client&&!releaseDone){releaseDone=true;try{client.release(destroy)}finally{client.removeListener('error',clientError)}}};
  let rejectDeadline;
  const deadline=new Promise((_,reject)=>{rejectDeadline=reject});
  const stop=()=>{if(expired)return;expired=true;release(true);rejectDeadline(Error('Budget transaction aborted'))};
  const check=()=>{if(expired||signal?.aborted||closed)throw Error('Budget unavailable')};
  const work=async()=>{
   client=await pool.connect();client.on('error',clientError);
   try{
    check();
    // Install the server-side guard before BEGIN; serverless freezes may stop JS timers.
    await client.query("SET idle_in_transaction_session_timeout = '2500ms'");check();
    await client.query('BEGIN');check();
    await client.query("set local statement_timeout = '1500ms'; set local lock_timeout = '750ms'; set local idle_in_transaction_session_timeout = '2500ms'");check();
    await verifyBudgetRole(client);check();
    const result=await fn(client);check();
    if(result!==true){await client.query('ROLLBACK');return false}
    const committed=await client.query('COMMIT');check();
    if(committed.command!=='COMMIT')throw Error('Commit not acknowledged');
    return true;
   }catch(e){release(true);throw e}finally{release(expired)}
  };
  signal?.addEventListener('abort',stop,{once:true});
  timer=setTimeout(stop,timeoutMs);
  try{return await Promise.race([work(),deadline])}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',stop)}
 };
 const reserve=ownerBudgetReservation(transaction);
 return {reserve,close:async()=>{closed=true;await pool.end()}};
}
