import { estimatePackage, pricingFields } from './pricingMath.mjs';

const calculator = document.getElementById('pricing-calculator');
const fields = pricingFields.map(([id]) => document.getElementById('price-' + id));
const result = document.getElementById('price-results');
const notice = document.getElementById('pricing-notice');
const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const rupees = value => currency.format(value / 100);

function refresh() {
  const input = Object.fromEntries(pricingFields.map(([id], i) => [id, fields[i].value]));
  const { errors, price, total, profit, margin, target } = estimatePackage(input);
  for (const [id] of pricingFields) {
    const field = document.getElementById('price-' + id);
    const error = document.getElementById(field.id + '-error');
    error.textContent = errors?.[id] ?? '';
    field.setAttribute('aria-invalid', String(Boolean(errors?.[id])));
  }
  result.hidden = Boolean(errors);
  notice.hidden = !errors;
  document.getElementById('price-quick').textContent = errors
    ? 'Check your entries'
    : 'Profit ' + rupees(profit);
  if (errors) return;
  const set = (selector, value) => { result.querySelector('[data-value="' + selector + '"]').textContent = value; };
  set('profit', rupees(profit));
  set('margin', margin.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '%');
  set('cost', rupees(total));
  set('target', total ? rupees(target) : '—');
  const difference = price - target;
  set('outcome', !total ? 'Add costs to calculate your target price.'
    : difference === 0 ? 'This package meets your target exactly.'
    : difference > 0 ? 'Your package is ' + rupees(difference) + ' above the target price.'
    : 'You need ' + rupees(-difference) + ' more to reach your target margin.');
  result.dataset.loss = String(profit < 0);
}

calculator.addEventListener('input', refresh);
calculator.addEventListener('click', event => {
  const action = event.target.closest('[data-reset]')?.dataset.reset;
  if (!action) return;
  fields.forEach((input, i) => {
    input.value = action === 'sample' ? input.defaultValue : (i === 0 ? '' : '0');
  });
  refresh();
  fields[0].focus();
  fields[0].select();
});
refresh();
calculator.hidden = false;
document.getElementById('price-fallback').hidden = true;
