/* global chrome */
import origin from './origin.mjs';
import { alarmName, approvedSender, createBlocker } from './focus.mjs';

const dispatch = createBlocker(chrome);

chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (!approvedSender(sender, origin)) {
    respond({ ok: false, error: 'unsupported-page' });
    return false;
  }
  dispatch(message).then(respond);
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('popup.html') || !['status', 'stop'].includes(message?.type)) return false;
  dispatch(message).then(respond);
  return true;
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === alarmName) dispatch({ type: 'status' });
});

// Reconcile state whenever Chrome wakes the worker, including after sleep.
dispatch({ type: 'status' });
