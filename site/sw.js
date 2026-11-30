"use strict";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let payload = { title: "Twinimy", body: "زنگ آزمایشی", tag: "twinimy-spike" };
  try {
    if (event.data) {
      const text = event.data.text();
      try {
        payload = Object.assign(payload, JSON.parse(text));
      } catch (_) {
        payload.body = text;
      }
    }
  } catch (_) {
    /* keep defaults */
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || "Twinimy", {
      body: payload.body || "",
      icon: "./icon-192.png",
      badge: "./icon-192.png",
      tag: payload.tag || "twinimy-spike",
      renotify: true,
      requireInteraction: true,
      silent: false,
      data: { url: payload.url || self.registration.scope },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.registration.scope)) return client.focus();
      }
      return self.clients.openWindow(target);
    })
  );
});
