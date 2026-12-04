// オフラインで遊べるように、必要なファイルをすべて保存しておく
// ファイルを更新したら CACHE_NAME の番号を上げる（v1 → v2）と、スマホ側も新しい版に切り替わる
const CACHE_NAME = 'kinfre-quiz-v4';
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './data.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './sounds/correct.mp3',
  './sounds/incorrect.mp3',
  './sounds/result.mp3',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(hit => hit || fetch(event.request))
  );
});
