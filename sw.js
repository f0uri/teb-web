/* TEB service worker */
var CACHE = 'teb-v20';
var SHELL = ['./', './index.html', './app.css?v=21', './app.js?v=21', './manifest.webmanifest', './icons/icon-192.png'];

var BLOCK = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'google-analytics.com', 'googletagmanager.com', '2mdn.net',
  'scorecardresearch.com', 'moatads.com', 'adsafeprotected.com',
  'doubleverify.com', 'adservice.google.com', 'googletagservices.com'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (k) { return k === CACHE ? null : caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }

  for (var i = 0; i < BLOCK.length; i++) {
    if (url.hostname === BLOCK[i] || url.hostname.slice(-(BLOCK[i].length + 1)) === '.' + BLOCK[i]) {
      e.respondWith(Response.error());
      return;
    }
  }

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(function () { return caches.match('./index.html'); }));
    return;
  }

  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) caches.open(CACHE).then(function (c) { c.put(req, res.clone()); });
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    }));
  }
});
