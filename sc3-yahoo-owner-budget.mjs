// Durable reservation: one whole 24-request batch per enrolled owner.
// 45s maximum flight + 60s quiet interval = 105s between grants.
// A lost acknowledgement consumes the grant; no refund or retry.
// Requires a separately approved, provisioned durable store. No DDL here.
// The transaction callback must return only after COMMIT is acknowledged.
export function ownerBudgetReservation(transaction){
 if(typeof transaction!=='function')throw Error('Budget store unavailable');
 return async ({signal}={})=>{
  if(signal?.aborted)return false;
  try{
   const granted=await transaction(async c=>{
    if(signal?.aborted)return false;
    const r=await c.query(
     'select sc3_native_budget.reserve_owner_budget() as granted');
    return r.rowCount===1&&r.rows[0]?.granted===true;
   },{signal});
   return granted===true&&!signal?.aborted;
  }catch{return false;}
 };
}
