// Monetary units are paise. A rate of 30.25% is stored as 3025 basis points.
// The eight-digit rupee limit keeps even six maximum costs × 10,000 within
// Number.MAX_SAFE_INTEGER. Never round individual costs or the target down.
export const pricingFields = [
  ['price', 'Package price', '150000'],
  ['margin', 'Target margin', '30'],
  ['crew', 'Freelance crew', '45000'],
  ['editing', 'Photo & film editing', '20000'],
  ['album', 'Album & prints', '12000'],
  ['travel', 'Travel & stay', '7000'],
  ['owner', 'Your own time', '15000'],
  ['overhead', 'Other costs', '6000'],
];

const fullMarginBasisPoints = 10_000;
function parse(input, percentage) {
  const text = String(input ?? '').trim();
  if (text.length > 18) return null;
  // Allow plain decimals and correctly grouped Indian or international amounts.
  const format = percentage ? /^\d{1,2}(?:\.\d{1,2})?$/
    : /^(?:₹\s*)?(?:\d{1,8}|\d{1,3}(?:,\d{3}){1,2}|\d{1,2}(?:,\d{2}){1,2},\d{3})(?:\.\d{1,2})?$/;
  if (!format.test(text)) return null;
  const [units, fraction = ''] = text.replace(/[₹,\s]/g, '').split('.');
  if (units.length > 8) return null;
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'));
}

export function estimatePackage(input) {
  const values = {}, errors = {};
  for (const [field] of pricingFields) {
    const percentage = field === 'margin';
    values[field] = parse(input[field], percentage);
    if (values[field] === null) {
      errors[field] = percentage
        ? 'Enter 0 to 99.99%.'
        : 'Enter ₹0 to ₹9,99,99,999.99 with up to two decimals.';
    } else if (field === 'price' && !values.price) {
      errors.price = 'Enter a price above ₹0.';
    }
  }
  if (Object.keys(errors).length) return { errors };
  const { price, margin, ...costs } = values;
  const total = Object.values(costs).reduce((sum, cost) => sum + cost, 0);
  const profit = price - total;
  const target = Math.ceil(total * fullMarginBasisPoints / (fullMarginBasisPoints - margin));
  return { price, total, profit, margin: Math.round(profit * fullMarginBasisPoints / price) / 100, target };
}
