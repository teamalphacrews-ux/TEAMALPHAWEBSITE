// Financial documents show paise even for whole rupees, matching the client preview.
const documentINR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const documentMoney = value => documentINR.format(Number(value) || 0);
