import Stripe from 'stripe';
import {Fault,rpc} from './store.mjs';

const terminal = new Set(['canceled','incomplete_expired']);
const entitled = new Set(['active','trialing']);
const riskEvents = new Set(['charge.refunded','charge.dispute.created','radar.early_fraud_warning.created']);
const checkoutEvents = new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed']);
const invoiceEvents = new Set(['invoice.paid','invoice.payment_failed']);
const objectId = object => typeof object === 'string' ? object : object?.id;

export function billingConfig(env=process.env) {
  const key=env.STRIPE_SECRET_KEY, price=env.STRIPE_PRICE_ID, secret=env.STRIPE_WEBHOOK_SECRET;
  const validKey=/^(rk|sk)_(test|live)_/.test(key||'');
  const configured=validKey && /^price_[a-zA-Z0-9]+$/.test(price||'') && /^whsec_\S+$/.test(secret||'');
  const origin=new URL(env.BILLING_APP_URL || 'https://oparax.ai');
  if(origin.protocol!=='https:' && !(origin.protocol==='http:' && ['localhost','127.0.0.1'].includes(origin.hostname)))throw new Fault('Billing return address is misconfigured.',503);
  return {configured,live:validKey&&key.includes('_live_'),key,price,secret,returnUrl:origin.origin+'/?view=billing'};
}
export const billingStripe = config => new Stripe(config.key,{timeout:10000,maxNetworkRetries:1});

function priceDetails(price) {
  if(price?.type!=='recurring' || !price.recurring || price.recurring.usage_type!=='licensed' ||
     price.billing_scheme!=='per_unit' || !Number.isSafeInteger(price.unit_amount))return null;
  return {amount:price.unit_amount,currency:price.currency,interval:price.recurring.interval,intervalCount:price.recurring.interval_count};
}

export function billingView(configured,account,price) {
  const state=account?.subscription, status=state?.status||'none';
  const offered=price?.active && priceDetails(price);
  return {
    configured,status,subscribed:entitled.has(status),canManage:!!account?.customer_id,
    canCheckout:!!(configured && offered && (!state || terminal.has(status))),
    price:offered || null,cancelAtPeriodEnd:!!state?.cancelAtPeriodEnd,periodEnd:state?.periodEnd || null
  };
}
const billingAccount=(db,uid,live)=>db('outreach_billing_read',{uid,live});
const customerAccount=(db,stripe_customer,live)=>db('outreach_billing_find',{stripe_customer,live});

function subscriptionSnapshot(subscription) {
  const ends=subscription.items.data.map(item=>item.current_period_end).filter(Number.isSafeInteger);
  const effectiveEnd=subscription.cancel_at || (ends.length ? Math.min(...ends) : null);
  return {id:subscription.id,status:subscription.status,created:subscription.created,
    periodEnd:effectiveEnd ? new Date(effectiveEnd*1000).toISOString() : null,
    cancelAtPeriodEnd:!!(subscription.cancel_at_period_end || subscription.cancel_at)};
}
function priority(status) {
  if(entitled.has(status))return 2;
  return terminal.has(status) ? 0 : 1;
}

// Each customer is created exclusively for this workspace and mode. Read the current
// subscription from Stripe even for late or duplicate events. A CAS protects against
// a later-completing reconciliation overwriting a more recent snapshot.
async function reconcile(config,stripe,db,account) {
  for(let i=0;i<5;i++){
    let snapshot=null;
    for await (const sub of stripe.subscriptions.list({customer:account.customer_id,status:'all',limit:100})) {
      if(objectId(sub.customer)!==account.customer_id)continue;
      const next=subscriptionSnapshot(sub);
      if(!snapshot || priority(next.status)>priority(snapshot.status) ||
        (priority(next.status)===priority(snapshot.status) && next.created>snapshot.created))snapshot=next;
    }
    const saved=await db('outreach_billing_sync',{uid:account.user_id,live:config.live,expected:account.revision,snapshot});
    if(saved)return {...account,subscription:snapshot};
    account=await billingAccount(db,account.user_id,config.live);
  }
  throw new Fault('Subscription status changed. Try again.',503);
}

export async function subscriptionStatus(user,config=billingConfig(),stripe=null,db=rpc) {
  if(!config.configured)return billingView(false,null,null);
  stripe??=billingStripe(config);
  const [account,price]=await Promise.all([billingAccount(db,user.id,config.live),stripe.prices.retrieve(config.price)]);
  const current=account.customer_id ? await reconcile(config,stripe,db,account) : account;
  return billingView(true,current,price);
}

async function ensureCustomer(user,config,stripe,db,account) {
  if(account.customer_id)return account;
  // Workspace ID is stable if a user's email changes between attempts.
  const customer=await stripe.customers.create({metadata:{oparax_workspace:user.id}},
    {idempotencyKey:'oparax-customer-'+user.id});
  const bound=await db('outreach_billing_bind',{uid:user.id,live:config.live,stripe_customer:customer.id});
  if(!bound)throw new Fault('Could not link this billing account. Please contact support.',409);
  return bound;
}
async function openCheckout(user,config,stripe,db,account) {
  const price=await stripe.prices.retrieve(config.price);
  if(!price.active || !priceDetails(price))throw new Fault('This subscription is not available for purchase.',409);
  account=await ensureCustomer(user,config,stripe,db,account);
  const keys={uid:user.id,live:config.live};
  for(let i=0;i<4;i++){
    account=await reconcile(config,stripe,db,account);
    if(account.subscription && !terminal.has(account.subscription.status))throw new Fault('This workspace already has a subscription. Open Manage billing.',409);
    const nonce=account.checkout_nonce;
    if(account.checkout_id){
      const previous=await stripe.checkout.sessions.retrieve(account.checkout_id);
      if(previous.status==='open' && previous.url && previous.metadata?.oparax_price===config.price)return {url:previous.url};
      if(previous.status==='open')await stripe.checkout.sessions.expire(previous.id);
      if(previous.status==='complete'){
        // A completed Checkout may still be provisioning. A canceled earlier
        // subscription can start again after its terminal state is visible.
        const previousSub=objectId(previous.subscription);
        if(!previousSub)throw new Fault('Your payment is processing. Check billing again shortly.',409);
        const subscription=await stripe.subscriptions.retrieve(previousSub);
        if(!terminal.has(subscription.status))throw new Fault('Your subscription is already being processed. Open Manage billing.',409);
      }
      await db('outreach_billing_checkout',{...keys,nonce,session_id:null});
      account=await billingAccount(db,user.id,config.live);
      continue;
    }
    const session=await stripe.checkout.sessions.create({
      mode:'subscription',customer:account.customer_id,line_items:[{price:config.price,quantity:1}],
      client_reference_id:user.id,integration_identifier:'oparax_workspace_wgmqzvjb',
      metadata:{oparax_price:config.price},subscription_data:{metadata:{oparax_workspace:user.id}},
      success_url:config.returnUrl+'&checkout=success',cancel_url:config.returnUrl+'&checkout=canceled'
    },{idempotencyKey:'oparax-checkout-'+nonce});
    if(await db('outreach_billing_checkout',{...keys,nonce,session_id:session.id})){
      if(!session.url)throw new Fault('Stripe Checkout did not return a payment page.',503);
      return {url:session.url};
    }
    account=await billingAccount(db,user.id,config.live);
  }
  throw new Fault('Another billing request is in progress. Try again.',409);
}
export async function billingAction(user,action,config=billingConfig(),stripe=null,db=rpc) {
  if(!['checkout','portal'].includes(action))throw new Fault('Choose a billing action.');
  if(!config.configured)throw new Fault('Subscriptions are not open for this workspace yet.',503);
  stripe??=billingStripe(config);
  const account=await billingAccount(db,user.id,config.live);
  if(action==='checkout')return openCheckout(user,config,stripe,db,account);
  if(!account.customer_id)throw new Fault('There is no billing account to manage yet.',409);
  const portal=await stripe.billingPortal.sessions.create({customer:account.customer_id,return_url:config.returnUrl});
  return {url:portal.url};
}

function invoiceSubscription(invoice) {
  return objectId(invoice.parent?.subscription_details?.subscription) || objectId(invoice.subscription);
}
async function storeRisk(event,config,stripe,db) {
  const subject=event.data.object;
  let intent=objectId(subject.payment_intent);
  if(!intent && subject.charge)intent=objectId((await stripe.charges.retrieve(objectId(subject.charge))).payment_intent);
  if(!intent)return;
  const payments=stripe.invoicePayments.list({payment:{type:'payment_intent',payment_intent:intent},status:'paid',limit:100});
  for await(const payment of payments){
    const invoice=await stripe.invoices.retrieve(objectId(payment.invoice));
    const subId=invoiceSubscription(invoice), customer=objectId(invoice.customer);
    if(!subId || !customer)continue;
    const account=await customerAccount(db,customer,config.live);
    if(account)await db('outreach_billing_risk',{uid:account.user_id,live:config.live,stripe_event:event.id,event_kind:event.type,
      sub_id:subId,event_at:new Date(event.created*1000).toISOString()});
  }
}

export async function billingWebhook(payload,signature,config=billingConfig(),stripe=null,db=rpc) {
  if(!config.configured)throw new Fault('Subscription webhooks are not configured.',503);
  stripe??=billingStripe(config);
  let event;
  try {event=stripe.webhooks.constructEvent(payload,signature,config.secret);}
  catch {throw new Fault('Invalid Stripe signature.',400);}
  if(event.livemode!==config.live)throw new Fault('Billing mode does not match.',400);
  if(riskEvents.has(event.type)){await storeRisk(event,config,stripe,db);return;}
  const object=event.data.object;
  if(checkoutEvents.has(event.type)){if(object.mode!=='subscription')return;}
  else if(invoiceEvents.has(event.type)){if(!invoiceSubscription(object))return;}
  else if(!event.type.startsWith('customer.subscription.'))return;
  const customer=objectId(object.customer);
  if(!customer)return;
  const account=await customerAccount(db,customer,config.live);
  if(account)await reconcile(config,stripe,db,account);
}
