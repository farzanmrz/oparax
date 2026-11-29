const zeroDecimal = new Set('BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF'.split(' '));
const threeDecimal = new Set('BHD JOD KWD OMR TND'.split(' '));

export function recurringPrice(price, locale) {
  if (!price || !Number.isSafeInteger(price.amount) || price.amount < 0 ||
      !/^[A-Za-z]{3}$/.test(price.currency) || !['day', 'week', 'month', 'year'].includes(price.interval) ||
      !Number.isSafeInteger(price.intervalCount) || price.intervalCount < 1) return '';
  const currency = price.currency.toUpperCase();
  // Stripe charge units can differ from the currency's default display precision.
  const digits = zeroDecimal.has(currency) ? 0 : threeDecimal.has(currency) ? 3 : 2;
  const amount = new Intl.NumberFormat(locale, {
    style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: 0, maximumFractionDigits: digits
  }).format(price.amount / (10 ** digits));
  const interval = price.intervalCount === 1 ? price.interval : price.intervalCount + ' ' + price.interval + 's';
  return amount + ' / ' + interval;
}

export function stripeRedirect(action, value) {
  const origin = {checkout: 'https://checkout.stripe.com', portal: 'https://billing.stripe.com'}[action];
  let url;
  try { url = new URL(value); } catch { /* Invalid or missing session URL. */ }
  if (!origin || !url || url.origin !== origin || url.username || url.password)
    throw Error('Stripe returned an invalid session link. Try again.');
  return url.href;
}
