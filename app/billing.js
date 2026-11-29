'use client';
import {useEffect, useRef, useState} from 'react';
import {recurringPrice, stripeRedirect} from './billing-details.mjs';

const statusLabels = {
  none: 'No subscription', active: 'Active', trialing: 'On trial', past_due: 'Past due',
  unpaid: 'Unpaid', canceled: 'Canceled', incomplete: 'Payment pending',
  incomplete_expired: 'Checkout expired', paused: 'Paused'
};

async function billingRequest(token, signal, action) {
  const options = {headers: {Authorization: 'Bearer ' + await token()}, cache: 'no-store', signal};
  if (action) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify({action});
  }
  const response = await fetch('/api/billing', options);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(data?.error || 'Billing details could not be loaded. Try again.');
  return data;
}

export default function Billing({getToken, isDemo, refreshKey}) {
  const [billing, setBilling] = useState(null), [error, setError] = useState('');
  const [waitElapsed, setWaitElapsed] = useState(false);
  const [revision, setRevision] = useState(0), [opening, setOpening] = useState('');
  const token = useRef(getToken), outgoing = useRef(null);
  token.current = getToken;

  useEffect(() => {
    if (isDemo) return;
    const controller = new AbortController();
    let timer;
    const onReturn = new URLSearchParams(window.location.search).get('checkout') === 'success';
    const delays = [2000, 5000, 10000];
    async function load(attempt = 0) {
      try {
        const data = await billingRequest(token.current, controller.signal);
        if (controller.signal.aborted) return;
        if (typeof data.configured !== 'boolean' || typeof data.status !== 'string')
          throw Error('Billing details could not be loaded. Try again.');
        setError(''); setBilling(data);
        if (onReturn && data.configured && ['none', 'incomplete'].includes(data.status) && attempt < delays.length)
          timer = setTimeout(() => load(attempt + 1), delays[attempt]);
        else if (attempt === delays.length) setWaitElapsed(true);
      } catch (e) {
        if (!controller.signal.aborted) { setBilling(null); setError(e.message); }
      }
    }
    setError(''); setBilling(null); setWaitElapsed(false);
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [isDemo, revision, refreshKey]);

  useEffect(() => {
    function onShow(event) {
      if (!event.persisted) return;
      outgoing.current = null; setOpening(''); setRevision(n => n + 1);
    }
    window.addEventListener('pageshow', onShow);
    return () => { outgoing.current?.abort(); window.removeEventListener('pageshow', onShow); };
  }, []);

  async function openStripe(action) {
    if (outgoing.current || isDemo) return;
    const controller = new AbortController();
    outgoing.current = controller; setOpening(action); setError('');
    try {
      const data = await billingRequest(token.current, controller.signal, action);
      if (!controller.signal.aborted) window.location.assign(stripeRedirect(action, data.url));
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e.message); setOpening(''); outgoing.current = null;
      }
    }
  }

  if (isDemo) return <section className="panel account-settings"><h2>Workspace subscription</h2>
    <p><a href="/?view=billing">Sign in to view billing</a>.</p></section>;

  const checkout = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('checkout');
  const returnedPending = billing?.configured && checkout === 'success' && ['none', 'incomplete'].includes(billing.status);
  const confirming = returnedPending && !waitElapsed;
  const offeredPrice = billing?.canCheckout && recurringPrice(billing.price);
  const date = billing?.periodEnd && new Date(billing.periodEnd);
  return <section className="panel account-settings" aria-label="Workspace subscription">
    <div className="row"><h2>Workspace subscription</h2>
      {billing && (billing.configured || billing.status !== 'none') &&
        <span className={'pill' + (billing.subscribed ? ' on' : '')}>{statusLabels[billing.status] || 'Status unavailable'}</span>}
    </div>
    {!billing && !error && <p role="status">Checking subscription…</p>}
    {billing && <>
      {(!billing.configured || (!billing.price && billing.status === 'none')) &&
        <p>Subscriptions are currently unavailable for purchase.</p>}
      {returnedPending && <p role="status">{waitElapsed ? 'Your subscription is awaiting confirmation. Check its status again in a moment.' : 'Waiting for Stripe to confirm your subscription.'}</p>}
      {checkout === 'canceled' && <p role="status">Checkout was canceled.</p>}
      {billing.cancelAtPeriodEnd && date && Number.isFinite(+date) &&
        <p>Your subscription ends on {date.toLocaleDateString(undefined, {dateStyle:'long'})}.</p>}
      {billing.status === 'past_due' && billing.canManage && <p>Open the billing portal to review your outstanding invoice.</p>}
      {offeredPrice && !confirming && <p><strong>{offeredPrice}</strong></p>}
      <div className="settings-actions">
        {billing.configured && billing.canCheckout && offeredPrice && !confirming &&
          <button className="primary" type="button" disabled={!!opening} onClick={() => openStripe('checkout')}>{opening === 'checkout' ? 'Opening checkout…' : 'Subscribe'}</button>}
        {billing.canManage &&
          <button type="button" disabled={!!opening} onClick={() => openStripe('portal')}>{opening === 'portal' ? 'Opening portal…' : 'Manage billing'}</button>}
        {returnedPending && <button type="button" onClick={() => setRevision(n => n + 1)}>Check status</button>}
      </div>
    </>}
    {error && <><p className="error" role="alert">{error}</p>{!billing &&
      <button type="button" onClick={() => setRevision(n => n + 1)}>Retry billing</button>}</>}
  </section>;
}
