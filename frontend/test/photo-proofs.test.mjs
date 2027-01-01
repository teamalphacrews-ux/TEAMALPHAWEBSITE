import test from 'node:test';
import assert from 'node:assert/strict';
import { proofHost, proofMessage, proofNumber, proofStep, swipeStep, toggleProof } from '../src/utils/photoProofs.js';

test('the gallery accepts only the published set on the delivery origin without changing signed links', () => {
  const folder = 'https://proofs.example.test/wedding';
  const originals = Object.freeze([folder + '/01.jpeg', folder + '/02.webp?expires=123', folder + '/03.avif']);
  assert.equal(proofHost(folder, originals), 'proofs.example.test');
  assert.equal(originals[1], folder + '/02.webp?expires=123');
  for (const invalid of [null, [], [originals[0], originals[0]], ['http://proofs.example.test/1.jpg'],
    [originals[0], 'https://other.example.test/1.jpg'], ['https://user@proofs.example.test/a.jpg'],
    [folder + '/image.svg'], [folder + '/image.jpg#fragment'], Array.from({ length: 25 }, (_, i) => folder + '/' + i + '.png')])
    assert.equal(proofHost(folder, invalid), '');
  assert.equal(proofHost('invalid', originals), '');
  assert.equal(proofHost('https://127.0.0.1/', ['https://127.0.0.1/private.jpg']), '');
});

test('picks sort by studio order and draft text uses stable numbers only', () => {
  let state = { current: 22, picked: [], reviewing: false };
  for (const current of [22, 0, 8]) state = toggleProof({ ...state, current });
  assert.deepEqual(state.picked, [0, 8, 22]);
  assert.equal(proofMessage('Wedding', state.picked), 'My photo selection for Wedding · 01, 09, 23');
  assert.equal(proofNumber(23), '24');
});

test('selected-only review wraps and drops back to the full gallery on removing the last pick', () => {
  let state = { current: 12, picked: [1, 5, 12], reviewing: true };
  assert.equal(proofStep(state.picked, 12, 1), 1);
  assert.equal(proofStep(state.picked, 1, -1), 12);
  state = toggleProof(state);
  assert.deepEqual(state, { current: 1, picked: [1, 5], reviewing: true });
  state = toggleProof(state);
  assert.equal(proofStep(state.picked, state.current, -1), 5);
  assert.deepEqual(toggleProof(state), { current: 5, picked: [], reviewing: false });
  assert.deepEqual(toggleProof({ ...state, current: 1, picked: [1, 5], reviewing: false }),
    { current: 1, picked: [5], reviewing: false });
});

test('horizontal swipes move one photo, while taps and page scrolling leave it unchanged', () => {
  assert.equal(swipeStep(4, 1), 0);
  assert.equal(swipeStep(-60, 90), 0);
  assert.equal(swipeStep(-120, -20), 1);
  assert.equal(swipeStep(90, 12), -1);
});
