// Remember each issued link on this browser, independently of quote revisions.
// Neither the access token nor the client's name belongs in browser storage.
export function welcomeKey(quote) {
  if (!quote?._id || !['Sent', 'Accepted'].includes(quote.status)) return null;
  return 'studioxos.client.welcome.' + quote._id + '.' + (quote.sharedAt || 'original');
}

export function hasOpenedWelcome(key) {
  if (!key) return true;
  for (const store of ['localStorage', 'sessionStorage']) {
    try {
      if (window[store].getItem(key) === '1') return true;
    } catch { /* Private browsing may disable either store. */ }
  }
  return false;
}

export function rememberWelcome(key) {
  if (!key) return;
  for (const store of ['localStorage', 'sessionStorage']) {
    try {
      window[store].setItem(key, '1');
      return;
    } catch { /* Continue into the project even when storage is blocked. */ }
  }
}

// Only reference occasions named on the shared document. An invoice due date,
// quote expiry or production deadline says nothing about when an event happens.
const wishes = [
  [/\banniversary\b/i, 'Happy anniversary! Here’s to the memories you’ve made and the adventures still ahead.'],
  [/\bpre[- ]?wedding\b/i, 'Here’s to the days before “I do”. May the build-up be just as special as the wedding itself.'],
  [/\b(engagement|roka|ring ceremony)\b/i, 'Congratulations on your engagement! May this be the first of many wonderful celebrations together.'],
  [/\b(wedding|marriage|nikah|nikkah)\b/i, 'May your wedding day be filled with laughter, happy tears and a few quiet moments just for the two of you.'],
  [/\b(birthday|cake smash)\b/i, 'Wishing you a birthday full of laughter, big wishes and the people who make you smile.'],
  [/\b(baby shower|maternity)\b/i, 'Wishing you love, good health and all the joy that comes with a little one on the way.'],
  [/\b(newborn|naming ceremony)\b/i, 'Congratulations on your little one! May these first moments bring your family a lifetime of smiles.'],
  [/\b(graduation|convocation)\b/i, 'Congratulations on your graduation! May the next chapter be everything you’ve worked for.'],
  [/\b(conference|launch|corporate|summit)\b/i, 'Wishing you a successful event, great conversations and connections that last.'],
];

export function eventWish(title, finished = false) {
  if (finished) return 'May these memories bring you back to your favourite moments, every time you look at them.';
  return wishes.find(([pattern]) => pattern.test(title))?.[1]
    || 'Wishing you a wonderful day ahead, filled with moments you’ll love looking back on.';
}
