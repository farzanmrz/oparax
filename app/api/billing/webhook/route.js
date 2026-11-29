import {billingWebhook} from '../../../../lib/stripe-billing.mjs';
import {Fault,failure} from '../../../../lib/store.mjs';

export const runtime='nodejs',dynamic='force-dynamic',maxDuration=60;

export async function POST(request) {
  try {
    const signature=request.headers.get('stripe-signature');
    if(!signature)throw new Fault('Missing Stripe signature.',400);
    const payload=Buffer.from(await request.arrayBuffer());
    if(payload.byteLength>512000)throw new Fault('Stripe event is too large.',413);
    await billingWebhook(payload,signature);
    return Response.json({received:true});
  } catch(error){return failure(error);}
}
