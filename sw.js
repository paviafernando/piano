const CACHE = 'piano-v9';
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(["./", "index.html", "style.css", "js/app.js", "js/songs.js", "pf-lang.js", "pf-lang-dict.js", "js/vendor/qrcode.js", "js/vendor/peerjs.min.js", "manifest.json", "icon.svg", "music/menu.mp3", "img/ballet.webp", "img/balloon.webp", "img/bell.webp", "img/blossom.webp", "img/butterfly.webp", "img/cake.webp", "img/cat.webp", "img/chick.webp", "img/coin.webp", "img/crown.webp", "img/crystal.webp", "img/dog.webp", "img/drum.webp", "img/film.webp", "img/fire.webp", "img/fireworks.webp", "img/folder.webp", "img/fox.webp", "img/frog.webp", "img/gem.webp", "img/gift.webp", "img/glowstar.webp", "img/heartribbon.webp", "img/horse.webp", "img/koala.webp", "img/ladder.webp", "img/learn.webp", "img/lion.webp", "img/maracas.webp", "img/moon.webp", "img/mountain.webp", "img/note.webp", "img/notes.webp", "img/panda.webp", "img/party.webp", "img/pencil.webp", "img/penguin.webp", "img/phone.webp", "img/piano.webp", "img/plus.webp", "img/rabbit.webp", "img/rainbow.webp", "img/ribbon.webp", "img/rocket.webp", "img/rose.webp", "img/seedling.webp", "img/sheep.webp", "img/snowflake.webp", "img/sparkles.webp", "img/speaker.webp", "img/star.webp", "img/sunrise.webp", "img/swan.webp", "img/target.webp", "img/teddy.webp", "img/trophy.webp", "img/turtle.webp", "img/tv.webp", "img/unicorn.webp", "img/violin.webp", "img/water.webp", "img/xmas.webp", "sfx/appear.mp3", "sfx/applause.mp3", "sfx/coin.mp3", "sfx/combo.mp3", "sfx/confetti.mp3", "sfx/fail.mp3", "sfx/fireworks.mp3", "sfx/pop.mp3", "sfx/popper.mp3", "sfx/popsmall.mp3", "sfx/sparkle.mp3", "sfx/sparklebig.mp3", "sfx/star.mp3", "sfx/start.mp3", "sfx/sting.mp3", "sfx/tap.mp3", "sfx/toggle.mp3", "sfx/whoosh.mp3", "sfx/whooshbig.mp3", "fonts/fredoka-500.woff2", "fonts/fredoka-600.woff2", "fonts/fredoka-700.woff2", "fonts/luckiest-guy.woff2"])));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/samples/')) {
    // muestras: primero caché
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
  } else {
    // app: primero red, caché si no hay conexión
    e.respondWith(fetch(e.request).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res;
    }).catch(() => caches.match(e.request)));
  }
});
