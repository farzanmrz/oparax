import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {billingAction,billingConfig,billingWebhook,subscriptionStatus} from '../lib/stripe-billing.mjs';
import {GET,POST} from '../app/api/billing/route.js';
import {POST as webhookRoute} from '../app/api/billing/webhook/route.js';

const user={id:'57ff64ec-cb62-478f-843d-b30be7c44f8e'};
const config=billingConfig({STRIPE_SECRET_KEY:'rk_test_example',STRIPE_WEBHOOK_SECRET:'whsec_fixtures',STRIPE_PRICE_ID:'price_month'});
const stripeClient=new Stripe('sk_test_fixture');
const offered={id:config.price,type:'recurring',active:true,recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit',unit_amount:3500,currency:'usd'};
const sub=(status,id='sub_1')=>({id,customer:'cus_billing',status,cancel_at_period_end:false,created:12,items:{data:[{current_period_end:2000000000}]}});
function fixture(){
  const row={user_id:user.id,live:false,customer_id:null,checkout_nonce:'nonce-0',revision:0,checkout_id:null,subscription:null};
  const sessions=new Map(), calls=[], risks=new Set();
  const state={subs:[],price:offered,revisionConflict:false};
  const db=async (name,args)=>{
    assert.equal(args.live,false);
    if('uid' in args)assert.equal(args.uid,user.id);
    switch(name){
      case 'outreach_billing_read': return structuredClone(row);
      case 'outreach_billing_bind': row.customer_id=args.stripe_customer; return structuredClone(row);
      case 'outreach_billing_find': return args.stripe_customer===row.customer_id ? structuredClone(row) : null;
      case 'outreach_billing_checkout':
        if(args.nonce!==row.checkout_nonce)return false;
        if(!args.session_id)row.checkout_nonce='nonce-'+(sessions.size+1);
        row.checkout_id=args.session_id; return true;
      case 'outreach_billing_sync':
        if(state.revisionConflict){state.revisionConflict=false;row.revision++;state.subs=[sub('canceled')];}
        if(args.expected!==row.revision)return false;
        row.subscription=args.snapshot;row.revision++;return true;
      case 'outreach_billing_risk':risks.add(args.stripe_event+':'+args.sub_id);return true;
      default:throw Error('Unknown billing RPC: '+name);
    }
  };
  const stripe={
    prices:{retrieve:async id=>{assert.equal(id,config.price);return state.price;}},
    customers:{create:async (input,opts)=>{assert.equal(opts.idempotencyKey,'oparax-customer-'+user.id);return {id:'cus_billing'};}},
    subscriptions:{list:({customer})=>{assert.equal(customer,'cus_billing');return state.subs;},
      retrieve:async id=>state.subs.find(s=>s.id===id)},
    checkout:{sessions:{
      create:async (input,opts)=>{
        assert.equal(input.customer,'cus_billing');assert.equal(input.mode,'subscription');
        assert.deepEqual(input.line_items,[{price:offered.id,quantity:1}]);
        const id='cs_'+opts.idempotencyKey;
        if(!sessions.has(id)){calls.push(input);sessions.set(id,{id,url:'https://checkout.stripe.com/c/'+id,status:'open',metadata:input.metadata});}
        return sessions.get(id);
      },
      retrieve:async id=>sessions.get(id),expire:async id=>{sessions.get(id).status='expired';}
    }},
    billingPortal:{sessions:{create:async opts=>{assert.equal(opts.customer,'cus_billing');assert.equal(opts.return_url,'https://oparax.ai/?view=billing');return {url:'https://billing.stripe.com/test'};}}},
    webhooks:stripeClient.webhooks
  };
  function signed(type,object,overrides={}){
    const event={id:'evt_unit',type,livemode:false,created:1760000000,data:{object},...overrides};
    const body=JSON.stringify(event);
    const signature=stripe.webhooks.generateTestHeaderString({payload:body,secret:config.secret});
    return [Buffer.from(body),signature,config,stripe,db];
  }
  return {row,state,sessions,calls,risks,stripe,db,signed};
}

test('billing APIs require a verified user before returning status or accepting a redirect action',async()=>{
  for(const handler of [GET,POST]){
    const response=await handler(new Request('https://oparax.ai/api/billing'));
    assert.equal(response.status,401);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
  }
  assert.equal((await webhookRoute(new Request('https://oparax.ai/api/billing/webhook',{method:'POST'}))).status,400);
});

test('unconfigured billing requires no DB or Stripe, and cannot open checkout',async()=>{
  const missing=billingConfig({});
  const noDb=()=>{throw Error('unexpected DB call');};
  const result=await subscriptionStatus(user,missing,null,noDb);
  assert.equal(result.configured,false);assert.equal(result.status,'none');assert.equal(result.subscribed,false);
  await assert.rejects(billingAction(user,'checkout',missing,null,noDb),{status:503});
});

test('double checkout reuses one Stripe session and same owner, including concurrent starts',async()=>{
  const {stripe,db,row,calls}=fixture();
  const start=()=>billingAction(user,'checkout',config,stripe,db);
  const [a,b]=await Promise.all([start(),start()]);
  assert.deepEqual(a,b);assert.ok(row.checkout_id);assert.equal(calls.length,1);
  assert.equal(calls[0].success_url,'https://oparax.ai/?view=billing&checkout=success');
  assert.deepEqual(await start(),a);
  assert.deepEqual(await billingAction(user,'portal',config,stripe,db),{url:'https://billing.stripe.com/test'});
});
test('expired checkout rotates, canceled subscription can return, completed but settling checkout is held',async()=>{
  const {stripe,db,row,sessions,state}=fixture();
  const start=()=>billingAction(user,'checkout',config,stripe,db);
  const first=await start();
  sessions.get(row.checkout_id).status='expired';
  const second=await start();assert.notDeepEqual(second,first);
  sessions.get(row.checkout_id).status='complete';
  await assert.rejects(start(),{status:409});
  state.subs=[sub('canceled')];sessions.get(row.checkout_id).subscription='sub_1';
  assert.notDeepEqual(await start(),second);
});
test('managed subscription blocks repeat purchase, including payment remediation, and surfaces period and cancellation',async()=>{
  const {stripe,db,row,state}=fixture();
  row.customer_id='cus_billing';
  for(const status of ['active','trialing','past_due','unpaid','paused','incomplete']){
    state.subs=[sub('canceled','sub_old'),{...sub(status),cancel_at_period_end:true}];
    const view=await subscriptionStatus(user,config,stripe,db);
    assert.equal(view.status,status);assert.equal(view.subscribed,['active','trialing'].includes(status));assert.equal(view.canCheckout,false);
    assert.equal(view.canManage,true);assert.equal(view.periodEnd,'2033-05-18T03:33:20.000Z');assert.equal(view.cancelAtPeriodEnd,true);
    await assert.rejects(billingAction(user,'checkout',config,stripe,db),{status:409});
  }
});
test('scheduled cancellation shows the effective date when it differs from the usual billing period',async()=>{
  const {stripe,db,row,state}=fixture();
  row.customer_id='cus_billing';state.subs=[{...sub('active'),cancel_at:1900000000}];
  const result=await subscriptionStatus(user,config,stripe,db);
  assert.equal(result.cancelAtPeriodEnd,true);assert.equal(result.periodEnd,new Date(1900000000000).toISOString());
});
test('unavailable or metered prices are not offered, and no customer created for them',async()=>{
  const {stripe,db,row,state}=fixture();
  state.price={...offered,recurring:{...offered.recurring,usage_type:'metered'}};
  assert.equal((await subscriptionStatus(user,config,stripe,db)).canCheckout,false);
  await assert.rejects(billingAction(user,'checkout',config,stripe,db),{status:409});
  assert.equal(row.customer_id,null);
});
test('Stripe signatures must match the bytes and billing mode before any database lookup',async()=>{
  const {signed}=fixture();
  const params=signed('invoice.paid',{});
  params[0]=Buffer.from(params[0].toString()+' ');
  await assert.rejects(billingWebhook(...params),{status:400});
  await assert.rejects(billingWebhook(...signed('invoice.paid',{},{livemode:true})),{status:400});
});
test('late and replayed events reconcile current Stripe state for known customer, with retry after CAS race',async()=>{
  const {signed,state,row}=fixture();
  row.customer_id='cus_billing';state.subs=[sub('active')];state.revisionConflict=true;
  const event=signed('customer.subscription.created',sub('active'));
  await billingWebhook(...event);await billingWebhook(...event);
  assert.equal(row.subscription.status,'canceled');
  const revision=row.revision;
  await billingWebhook(...signed('customer.subscription.updated',{...sub('trialing'),customer:'cus_unrelated',metadata:{oparax_workspace:user.id}}));
  await billingWebhook(...signed('checkout.session.completed',{mode:'payment',customer:'cus_billing'}));
  assert.equal(row.revision,revision);
  state.subs=[sub('past_due')];
  await billingWebhook(...signed('invoice.payment_failed',{customer:'cus_billing',parent:{subscription_details:{subscription:'sub_1'}}}));
  assert.equal(row.subscription.status,'past_due');
});
test('risk events map invoice payments through workspace customer; repeating a delivery records one event per subscription',async()=>{
  const {signed,stripe,row,risks}=fixture();
  row.customer_id='cus_billing';
  stripe.charges={retrieve:async()=>({payment_intent:'pi_1'})};
  stripe.invoicePayments={list:args=>{assert.equal(args.payment.payment_intent,'pi_1');return [{invoice:'in_1'},{invoice:'in_other'}];}};
  stripe.invoices={retrieve:async id=>({customer:id==='in_1'?'cus_billing':'cus_other',parent:{subscription_details:{subscription:id==='in_1'?'sub_1':'sub_other'}}})};
  const event=signed('charge.dispute.created',{charge:'ch_1'});
  await billingWebhook(...event);await billingWebhook(...event);
  assert.deepEqual([...risks],['evt_unit:sub_1']);
});
