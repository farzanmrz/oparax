import {billingAction,subscriptionStatus} from '../../../lib/stripe-billing.mjs';
import {Fault,failure,verifiedUser} from '../../../lib/store.mjs';

export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;

async function respond(request,run) {
  let response;
  try {
    const user=await verifiedUser(request);
    response=Response.json(await run(user));
  } catch(error){response=failure(error);}
  response.headers.set('Cache-Control','private, no-store');
  return response;
}
export const GET=request=>respond(request,user=>subscriptionStatus(user));
export const POST=request=>respond(request,async user=>{
  const raw=await request.text();
  if(raw.length>512)throw new Fault('Billing request is too large.',413);
  let input;
  try {input=JSON.parse(raw);} catch {throw new Fault('Invalid billing request.');}
  return billingAction(user,input?.action);
});
