/**
 * The phone's service worker (registered by public/phonepush.js on the phone's page only). A knock from the push
 * service carries nothing; woken by it, this asks Flaude, through the tunnel and with the phone's own cookie,
 * what happened, and shows that. A tap on the notice opens that conversation.
 */
/* eslint-env serviceworker */
const FALLBACK = { title: 'Flaude', body: '有新消息', conv: '' };

async function latest() {
  try {
    const res = await fetch('/api/push/latest', { credentials: 'same-origin', cache: 'no-store' });
    const data = res.ok ? await res.json() : null;
    return data && data.note ? data.note : FALLBACK;
  } catch { return FALLBACK; }
}

self.addEventListener('push', (event) => {
  event.waitUntil(latest().then((note) => self.registration.showNotification(note.title, {
    body: note.body, tag: note.conv || 'flaude', renotify: true, icon: '/icons/192.png', badge: '/icons/192.png', data: { conv: note.conv, app: note.app || '' },
  })));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const conv = event.notification.data && event.notification.data.conv;
  const app = event.notification.data && event.notification.data.app;
  // A Claude App conversation: straight to it in the app, where it is answered.
  if (app) { event.waitUntil(self.clients.openWindow(app)); return; }
  // One of Flaude's: open at it, the line to answer ready.
  const target = conv ? `/#c=${encodeURIComponent(conv)}` : '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => {
    const page = open.find((one) => new URL(one.url).origin === self.location.origin);
    if (!page) return self.clients.openWindow(target);
    page.postMessage({ open: conv });
    return page.focus();
  }));
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
