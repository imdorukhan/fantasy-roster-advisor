import {authorizedNativeReader} from './sc3-yahoo-authorized-read.mjs';
import {readStreamingAvailability} from './sc3-streaming.mjs';
// Only server-side dependencies, never query/header supplied provider configuration.
export async function streamingRoute(req,res,{requireRead,env,loadSession,createClient,findTeams,reserveOwnerBudget,readAvailability=readStreamingAvailability,readerOptions={}}){
 if(!await requireRead(req,res))return;
 const respond=(status,body)=>{res.setHeader('Cache-Control','private, no-store');return res.status(status).json(body)};
 try{
  const nativeReader=authorizedNativeReader({...readerOptions,req,env,loadSession,createClient,findTeams,reserveOwnerBudget});
  return respond(200,await readAvailability({includeWaiverImpact:req.query?.waiverImpact==='1',nativeReader}));
 }catch{return respond(503,{error:'Verified Yahoo availability unavailable'})}
}
