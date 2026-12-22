// Service worker of the platform's panel (/administracao): shows "loja nova" and "mensagem recebida"
// and opens the panel when one is tapped. Nothing is cached: the page always loads from the network.

const PANEL = "/administracao";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const text = (value, max, fallback) => (typeof value === "string" && value ? value.slice(0, max) : fallback);
  event.waitUntil(self.registration.showNotification(text(data.title, 80, "RpmDelivery"), {
    body: text(data.body, 240, ""),
    icon: "/courier/notify-192.png",
    badge: "/courier/badge-96.png",
    tag: text(data.tag, 60, "rpm-admin"),
    lang: "pt-BR",
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find(client => new URL(client.url).pathname === PANEL);
    return open ? open.focus() : self.clients.openWindow(PANEL);
  })());
});
