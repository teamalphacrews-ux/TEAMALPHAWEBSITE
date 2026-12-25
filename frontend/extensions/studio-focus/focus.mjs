export const alarmName = 'studio-focus-end';
const limit = 240 * 60000 + 5000;
const rule = {
  id: 1,
  action: { type: 'block' },
  condition: {
    resourceTypes: ['main_frame'],
    requestDomains: [
      'youtube.com', 'youtu.be', 'instagram.com', 'snapchat.com', 'tiktok.com',
      'facebook.com', 'messenger.com', 'x.com', 'twitter.com', 'threads.net',
      'threads.com', 'reddit.com', 'web.whatsapp.com', 'discord.com',
    ],
  },
};

export function approvedSender(sender, origin) {
  if (sender.id || sender.frameId !== 0 || sender.origin !== origin || sender.tab?.incognito) return false;
  try {
    const url = new URL(sender.url);
    return url.origin === origin && /^\/admin(?:\/|$)/.test(url.pathname);
  } catch { return false; }
}

function validSession(session) {
  if (!Number.isSafeInteger(session?.endsAt)) return false;
  const remaining = session.endsAt - Date.now();
  return typeof session?.sessionId === 'string' && /^[a-zA-Z0-9_:-]{1,128}$/.test(session.sessionId)
    && remaining > 0 && remaining <= limit;
}

export function createBlocker({ alarms, declarativeNetRequest: network, storage }) {
  async function release() {
    await network.updateSessionRules({ removeRuleIds: [rule.id] });
    await storage.session.remove('focus');
    await alarms.clear(alarmName);
    return null;
  }

  async function current() {
    const { focus } = await storage.session.get('focus');
    const rules = await network.getSessionRules();
    const installed = rules.some(item => item.id === rule.id);
    if (!focus && !installed) return null;
    if (!installed || !validSession(focus)) return release();
    if (!await alarms.get(alarmName)) await alarms.create(alarmName, { when: focus.endsAt });
    return focus;
  }

  function response(session, error) {
    return {
      ok: !error,
      active: Boolean(session),
      sessionId: session?.sessionId ?? null,
      endsAt: session?.endsAt ?? null,
      ...(error && { error }),
    };
  }

  async function handle(message) {
    try {
      const active = await current();
      if (message?.type === 'status') return response(active);
      if (message?.type === 'stop') {
        if (active && active.sessionId !== message.sessionId) return response(active, 'session-mismatch');
        return response(active && await release());
      }
      if (message?.type !== 'start' || !validSession(message)) return response(active, 'invalid-request');
      if (active) {
        if (active.sessionId === message.sessionId && active.endsAt === message.endsAt) return response(active);
        return response(active, 'session-busy');
      }
      const focus = { sessionId: message.sessionId, endsAt: message.endsAt };
      // Arm expiry before applying the rule. Neither the rule nor its state survives a browser restart.
      await alarms.create(alarmName, { when: focus.endsAt });
      await storage.session.set({ focus });
      await network.updateSessionRules({ removeRuleIds: [rule.id], addRules: [rule] });
      return response(await current());
    } catch {
      try {
        await release();
        return response(null, 'unavailable');
      } catch {
        // Keep a retry scheduled if the browser temporarily refused to remove the rule.
        await alarms.create(alarmName, { when: Date.now() + 30000 }).catch(() => {});
        return { ok: false, error: 'unavailable' };
      }
    }
  }

  // Popup, alarm and independent Studio tabs can issue overlapping messages.
  let queue = Promise.resolve();
  return message => (queue = queue.then(() => handle(message)));
}
