import test from 'node:test';
import assert from 'node:assert/strict';
import {recurringPrice, stripeRedirect} from '../app/billing-details.mjs';

test('the offered recurring charge uses Stripe charge units and the actual cadence', () => {
  const show = (currency, amount, intervalCount = 1) =>
    recurringPrice({currency, amount, interval:'month', intervalCount}, 'en-US').replaceAll('\u00a0', ' ');
  assert.equal(show('usd', 1250), 'USD 12.5 / month');
  assert.equal(show('jpy', 1200, 3), 'JPY 1,200 / 3 months');
  assert.equal(show('huf', 1045), 'HUF 10.45 / month');
  assert.equal(show('isk', 500), 'ISK 5 / month');
  assert.equal(show('kwd', 1500), 'KWD 1.5 / month');
  assert.equal(recurringPrice({amount:null,currency:'usd',interval:'month',intervalCount:1}), '');
  assert.equal(recurringPrice(null), '');
});

test('billing navigation accepts only Stripe HTTPS destinations for the requested action', () => {
  for (const [action, link] of [['portal', 'https://billing.stripe.com/p/session?test'],
    ['checkout', 'https://checkout.stripe.com/c/pay/example#details']])
    assert.equal(stripeRedirect(action, link), link);
  for (const link of [undefined, '//checkout.stripe.com', 'https://checkout.stripe.com.example.test/pay',
    'http://checkout.stripe.com/', 'https://checkout.stripe.com@example.test/', 'https://a@checkout.stripe.com/',
    'https://checkout.stripe.com:8080/', 'https://billing.stripe.com/p/session'])
    assert.throws(() => stripeRedirect('checkout', link), /invalid session/);
});
