self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    console.error('[push] Could not parse notification payload:', error);
  }

  const title = typeof payload.title === 'string' ? payload.title : 'Fuzz';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    icon: '/image/app.png',
    badge: '/image/app.png',
    tag: typeof payload.tag === 'string' ? payload.tag : 'fuzz-notification',
    silent: payload.silent === true,
    data: { url: typeof payload.url === 'string' ? payload.url : '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const requestedUrl = new URL(event.notification.data?.url || '/', self.location.origin);
  if (requestedUrl.origin !== self.location.origin) return;

  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.navigate(requestedUrl.href);
      return client.focus();
    }
    return self.clients.openWindow(requestedUrl.href);
  })());
});
