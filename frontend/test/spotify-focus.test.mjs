import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { spotifyAuthorization, spotifyPlaylistUrl, spotifyPlaylists, spotifyToken } from '../src/admin/focus/spotify.js';

const id = 'a1bcD2efghi34jklMNoP56';
const playlist = 'https://open.spotify.com/playlist/' + id;

test('Spotify links accept only playlist identifiers and remove tracking information', () => {
  for (const input of [playlist, playlist + '?si=test', playlist + '/#shared', 'spotify:playlist:' + id,
    ' https://open.spotify.com/intl-en/playlist/' + id + '?si=test ']) {
    assert.equal(spotifyPlaylistUrl(input), playlist);
  }
  for (const input of [null, '', 'javascript:' + playlist, playlist + 'n', playlist + '/extra',
    'http://open.spotify.com/playlist/' + id, 'https://open.spotify.com.example.net/playlist/' + id,
    'https://open.spotify.com/track/' + id, 'https://open.spotify.com@evil.test/playlist/' + id,
    'https://open.spotify.com/playlist/nope', 'https://spotify.link/x']) {
    assert.equal(spotifyPlaylistUrl(input), '');
  }
});

test('Spotify authorization uses random state, PKCE S256 and only playlist metadata access', async () => {
  const request = await spotifyAuthorization('test-client', 'http://127.0.0.1:5324');
  const second = await spotifyAuthorization('test-client', 'http://127.0.0.1:5324');
  const { origin, pathname, searchParams } = new URL(request.url);
  assert.equal(origin + pathname, 'https://accounts.spotify.com/authorize');
  assert.equal(searchParams.get('client_id'), 'test-client');
  assert.equal(searchParams.get('scope'), 'playlist-read-private');
  assert.equal(searchParams.get('redirect_uri'), 'http://127.0.0.1:5324/spotify-callback.html');
  assert.equal(searchParams.get('state'), request.state);
  assert.match(request.state, /^[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(request.state, second.state);
  assert.notEqual(request.verifier, second.verifier);
  assert.equal(searchParams.get('code_challenge_method'), 'S256');
  assert.equal(searchParams.get('code_challenge'), createHash('sha256').update(request.verifier).digest('base64url'));
  assert.equal(request.url.includes(request.verifier), false);
});

test('Spotify rejects cancelled or mismatched callbacks before exchanging a code', async t => {
  const mock = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  const request = await spotifyAuthorization('test-client', 'https://studioxos.com');
  await assert.rejects(spotifyToken(request, { state: 'wrong', code: 'code' }), /verify/);
  await assert.rejects(spotifyToken(request, { state: request.state, error: 'access_denied' }), /cancelled/);
  await assert.rejects(spotifyToken(request, { state: request.state }), /cancelled/);
  assert.equal(mock.mock.callCount(), 0);
});

test('Spotify only reads playlist metadata, keeps credentials off URLs and pins subsequent pages', async t => {
  const request = await spotifyAuthorization('test-client', 'https://studioxos.com');
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://accounts.spotify.com/api/token') return Response.json({
      access_token: 'session-access', refresh_token: 'do-not-retain', scope: 'playlist-read-private', expires_in: 3600,
    });
    assert.equal(options.headers.Authorization, 'Bearer session-access');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.match(url, /^https:\/\/api\.spotify\.com\/v1\/me\/playlists\?limit=50&offset=(0|2)$/);
    return Response.json({ items: [{ id, name: 'My playlist', external_urls: { spotify: 'https://bad.example' } }, null], next: 'https://bad.example' });
  });
  const auth = await spotifyToken(request, { state: request.state, code: 'test-code' });
  const options = mock.mock.calls[0].arguments[1];
  assert.equal(options.method, 'POST');
  assert.deepEqual(Object.fromEntries(options.body), {
    grant_type: 'authorization_code', code: 'test-code', redirect_uri: 'https://studioxos.com/spotify-callback.html',
    client_id: 'test-client', code_verifier: request.verifier,
  });
  assert.deepEqual(Object.keys(auth), ['token', 'expires']);
  const page = await spotifyPlaylists(auth, 0);
  assert.deepEqual(page, { items: [{ url: playlist, name: 'My playlist' }], next: 2 });
  await spotifyPlaylists(auth, page.next);
  assert.equal(mock.mock.callCount(), 3);
});

test('Spotify scope errors, expired sessions and rate limits leave manual linking available', async t => {
  const request = await spotifyAuthorization('test-client', 'https://studioxos.com');
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    access_token: 'token', expires_in: 3600, scope: 'different',
  }));
  await assert.rejects(spotifyToken(request, { state: request.state, code: 'test-code' }), /playlist access/);
  await assert.rejects(spotifyPlaylists({ token: 'stale', expires: Date.now() - 1 }, 0), /expired/);
  assert.equal(mock.mock.callCount(), 1);
  mock.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  await assert.rejects(spotifyPlaylists({ token: 'fresh', expires: Date.now() + 60000 }, 0), /paste a playlist link/);
  assert.equal(spotifyPlaylistUrl(playlist), playlist);
});
