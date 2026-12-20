/* TEB — YouTube front-end PWA */
(function () {
  'use strict';

  var API = 'https://teb-api.mansouriyoussef070.workers.dev';
  var PIPED = [
    'https://api.piped.private.coffee',
    'https://pipedapi.ducks.party'
  ];
  var TTL = 5 * 60 * 1000;
  var mem = Object.create(null);

  var view = document.getElementById('view');
  var chips = document.getElementById('chips');
  var tabs = document.getElementById('tabs');

  /* ---------------- helpers ---------------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function vidOf(u) {
    if (!u) return '';
    var m = /[?&]v=([A-Za-z0-9_-]{6,})/.exec(u);
    if (m) return m[1];
    m = /\/shorts\/([A-Za-z0-9_-]{6,})/.exec(u);
    return m ? m[1] : '';
  }
  function thumb(id) { return 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg'; }
  function dur(s) {
    if (s == null || s < 0) return 'مباشر';
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  }
  function num(n) {
    if (n == null || n < 0) return '';
    if (n >= 1e9) return (Math.round(n / 1e8) / 10).toString().replace('.0', '') + ' مليار مشاهدة';
    if (n >= 1e6) return (Math.round(n / 1e5) / 10).toString().replace('.0', '') + ' مليون مشاهدة';
    if (n >= 1e3) return Math.round(n / 1e3) + ' ألف مشاهدة';
    return n + ' مشاهدة';
  }
  function ago(ts) {
    if (!ts || ts < 0) return '';
    var d = (Date.now() - ts) / 1000;
    var y = d / 31536000, mo = d / 2592000, w = d / 604800, dd = d / 86400, h = d / 3600, mi = d / 60;
    if (y >= 1) return 'قبل ' + Math.floor(y) + ' سنة';
    if (mo >= 1) return 'قبل ' + Math.floor(mo) + ' شهر';
    if (w >= 1) return 'قبل ' + Math.floor(w) + ' أسبوع';
    if (dd >= 1) return 'قبل ' + Math.floor(dd) + ' يوم';
    if (h >= 1) return 'قبل ' + Math.floor(h) + ' ساعة';
    if (mi >= 1) return 'قبل ' + Math.floor(mi) + ' دقيقة';
    return 'الآن';
  }
  function embed(id, extra) {
    return 'https://www.youtube-nocookie.com/embed/' + id +
      '?autoplay=1&playsinline=1&rel=0&modestbranding=1&iv_load_policy=3&fs=1&color=white' +
      '&enablejsapi=1&origin=' + encodeURIComponent(location.origin) + (extra || '');
  }

  /* ---------------- audio: one player at a time ---------------- */

  function yt(iframe, func) {
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: func, args: [] }), '*');
    } catch (e) {}
  }
  function players() {
    return Array.prototype.slice.call(document.querySelectorAll('iframe[data-yt]'));
  }
  var activeFrame = null;
  function pauseOthers(keep) {
    players().forEach(function (f) {
      if (f === keep) return;
      yt(f, 'pauseVideo');
      yt(f, 'mute');
    });
  }
  function stopAll() {
    activeFrame = null;
    players().forEach(function (f) {
      yt(f, 'pauseVideo');
      yt(f, 'mute');
    });
  }
  function activate(f) {
    if (!f) return;
    if (!f.src && f.dataset.src) f.src = f.dataset.src;
    activeFrame = f;
    pauseOthers(f);
    yt(f, 'unMute');
    yt(f, 'playVideo');
    [400, 1200, 2600].forEach(function (ms) {
      setTimeout(function () {
        if (activeFrame !== f) return;
        yt(f, 'unMute');
        yt(f, 'playVideo');
      }, ms);
    });
  }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch (err) { return; }
    }
    if (!d || (d.event !== 'onReady' && d.event !== 'initialDelivery')) return;
    players().forEach(function (f) {
      if (f.contentWindow !== e.source) return;
      if (f === activeFrame) { yt(f, 'unMute'); yt(f, 'playVideo'); }
      else { yt(f, 'pauseVideo'); yt(f, 'mute'); }
    });
  });

  /* ---------------- data ---------------- */

  function readCache(key) {
    if (mem[key]) return mem[key];
    try {
      var raw = localStorage.getItem('teb:c:' + key);
      if (!raw) return null;
      var rec = JSON.parse(raw);
      mem[key] = rec;
      return rec;
    } catch (e) { return null; }
  }
  function writeCache(key, v) {
    var rec = { t: Date.now(), v: v };
    mem[key] = rec;
    try { localStorage.setItem('teb:c:' + key, JSON.stringify(rec)); } catch (e) {}
  }

  function worker(path) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 9000) : null;
    return fetch(API + path, {
      signal: ctrl ? ctrl.signal : undefined,
      credentials: 'omit',
      headers: { 'Accept': 'application/json' }
    }).then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error('api ' + r.status);
      return r.json();
    }).then(function (j) {
      if (j && j.error) throw new Error(j.error);
      return j;
    });
  }

  function piped(path) {
    var i = 0;
    function attempt() {
      if (i >= PIPED.length) return Promise.reject(new Error('offline'));
      var base = PIPED[i++];
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 9000) : null;
      return fetch(base + path, { signal: ctrl ? ctrl.signal : undefined, credentials: 'omit' })
        .then(function (r) {
          if (timer) clearTimeout(timer);
          if (!r.ok) throw new Error('http ' + r.status);
          return r.json();
        })
        .then(function (v) {
          if (v && v.error) throw new Error(v.error);
          return v;
        })
        .catch(function () { if (timer) clearTimeout(timer); return attempt(); });
    }
    return attempt();
  }

  function mapWorker(it) {
    return {
      id: it.id,
      title: it.title || '',
      channel: it.channel || '',
      views: (it.views || '').split(' مشاهدة')[0].trim() ? ((it.views || '').split(' مشاهدة')[0].trim() + ' مشاهدة') : '',
      published: it.published || '',
      duration: typeof it.duration === 'number' ? it.duration : -1,
      thumb: it.thumb || thumb(it.id),
      live: !!it.live
    };
  }
  function mapPiped(v) {
    var id = vidOf(v.url);
    return {
      id: id,
      title: v.title || '',
      channel: v.uploaderName || '',
      views: v.views >= 0 ? num(v.views) : '',
      published: v.uploaded > 0 ? ago(v.uploaded) : '',
      duration: v.duration,
      thumb: thumb(id),
      live: v.duration === -1
    };
  }

  function loadFeed(path, pipedPath) {
    return worker(path).then(function (j) {
      return { items: (j.items || []).map(mapWorker), next: j.next || '' };
    }).catch(function () {
      if (!pipedPath) return { items: [], next: '' };
      return piped(pipedPath).then(function (j) {
        var list = Array.isArray(j) ? j : (j.items || []);
        return { items: list.map(mapPiped), next: '' };
      });
    });
  }

  /* ---------------- views: pieces ---------------- */

  function card(v) {
    var d = v.live
      ? '<span class="dur live">مباشر</span>'
      : (v.duration > 0 ? '<span class="dur">' + esc(dur(v.duration)) + '</span>' : '');
    var meta = [v.channel, v.views, v.published].filter(Boolean).join(' · ');
    return '<a class="card" href="#/w/' + v.id + '">' +
      '<div class="thumb"><img loading="lazy" decoding="async" width="320" height="180" src="' + esc(v.thumb) + '" alt="">' + d + '</div>' +
      '<div class="ct" dir="auto">' + esc(v.title) + '</div>' +
      '<div class="cm">' + esc(meta) + '</div>' +
      '</a>';
  }

  function row(v) {
    var meta = [v.channel, v.views].filter(Boolean).join(' · ');
    return '<a class="row" href="#/w/' + v.id + '">' +
      '<div class="thumb"><img loading="lazy" decoding="async" width="320" height="180" src="' + esc(v.thumb) + '" alt=""></div>' +
      '<div class="rt"><div class="ct" dir="auto">' + esc(v.title) + '</div><div class="cm">' + esc(meta) + '</div></div>' +
      '</a>';
  }

  function skels(n) {
    var s = '';
    for (var i = 0; i < n; i++) {
      s += '<div><div class="sk t"></div><div class="sk l" style="width:88%"></div><div class="sk l" style="width:52%"></div></div>';
    }
    return s;
  }

  function fail(el, retry) {
    el.innerHTML = '<div class="empty">تعذر الاتصال' +
      '<div><button class="retry">إعادة المحاولة</button></div></div>';
    var b = el.querySelector('.retry');
    if (b) b.addEventListener('click', retry);
  }

  /* infinite scroll: one sentinel per list */
  var sentinel = null;
  var sentinelObs = null;
  function watchMore(el, onMore) {
    if (sentinelObs) sentinelObs.disconnect();
    sentinel = document.createElement('div');
    sentinel.style.height = '1px';
    el.appendChild(sentinel);
    if (!('IntersectionObserver' in window)) return;
    sentinelObs = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) onMore();
    }, { rootMargin: '600px 0px' });
    sentinelObs.observe(sentinel);
  }
  function unwatchMore() {
    if (sentinelObs) { sentinelObs.disconnect(); sentinelObs = null; }
    if (sentinel && sentinel.parentNode) sentinel.parentNode.removeChild(sentinel);
    sentinel = null;
  }

  /* ---------------- home ---------------- */

  var CATS = [
    { n: 'الكل', q: null },
    { n: 'موسيقى', q: 'أغاني عربية' },
    { n: 'ألعاب', q: 'ألعاب' },
    { n: 'تقنية', q: 'تقنية' },
    { n: 'رياضة', q: 'رياضة' },
    { n: 'قرآن', q: 'قرآن كريم' },
    { n: 'طبخ', q: 'وصفات طبخ' },
    { n: 'كوميديا', q: 'كوميديا' },
    { n: 'أفلام', q: 'أفلام' }
  ];
  var cat = 'الكل';

  function buildChips() {
    chips.innerHTML = CATS.map(function (c) {
      return '<button class="chip' + (c.n === cat ? ' on' : '') + '" data-cat="' + esc(c.n) + '">' + esc(c.n) + '</button>';
    }).join('');
  }

  chips.addEventListener('click', function (e) {
    var b = e.target.closest('.chip');
    if (!b) return;
    cat = b.getAttribute('data-cat');
    buildChips();
    if (location.hash.replace(/^#/, '') !== '/' && location.hash !== '') location.hash = '#/';
    else renderHome();
  });

  function renderHome() {
    setView('home');
    chips.style.display = '';
    var q = null;
    CATS.forEach(function (c) { if (c.n === cat) q = c.q; });

    view.innerHTML = '<div class="grid" id="grid">' + skels(8) + '</div>';
    var grid = document.getElementById('grid');
    var seen = Object.create(null);
    var next = '';
    var loading = false;

    function append(items) {
      var html = '';
      items.forEach(function (v) {
        if (seen[v.id]) return;
        seen[v.id] = 1;
        html += card(v);
      });
      if (html) grid.insertAdjacentHTML('beforeend', html);
      return !!html;
    }

    function more() {
      if (loading || !next) return;
      loading = true;
      var path = q ? '/api/search?q=' + encodeURIComponent(q) + '&cursor=' + encodeURIComponent(next)
                   : '/api/home?cursor=' + encodeURIComponent(next);
      loadFeed(path, null).then(function (d) {
        next = d.next || '';
        append(d.items);
        loading = false;
        if (next) watchMore(grid, more); else unwatchMore();
      }).catch(function () { loading = false; });
    }

    var first = q
      ? loadFeed('/api/search?q=' + encodeURIComponent(q), '/search?q=' + encodeURIComponent(q) + '&filter=videos')
      : loadFeed('/api/home', '/trending?region=MA');

    first.then(function (d) {
      grid.innerHTML = '';
      if (!append(d.items)) { grid.innerHTML = '<div class="empty">لا نتائج</div>'; return; }
      next = d.next || '';
      if (next) watchMore(grid, more);
    }).catch(function () { fail(grid, renderHome); });
  }

  /* ---------------- search ---------------- */

  var RECENT_KEY = 'teb:recent';
  function recent() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { return []; }
  }
  function pushRecent(q) {
    var r = recent().filter(function (x) { return x !== q; });
    r.unshift(q);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(r.slice(0, 10))); } catch (e) {}
  }

  function renderSearch(q) {
    setView('search');
    chips.style.display = 'none';

    view.innerHTML =
      '<div class="sbar glass">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.6 15.6 L20.5 20.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' +
        '<input id="q" type="search" inputmode="search" enterkeyhint="search" placeholder="بحث" autocomplete="off" value="' + esc(q || '') + '">' +
      '</div>' +
      '<div id="results"></div>';

    var results = document.getElementById('results');
    var input = document.getElementById('q');

    if (!q) {
      var r = recent();
      results.innerHTML = r.length
        ? '<div class="chips" style="position:static;height:auto;flex-wrap:wrap;padding:0;margin-top:4px">' +
            r.map(function (x) { return '<button class="chip" data-q="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') +
          '</div>'
        : '';
      results.addEventListener('click', function (e) {
        var b = e.target.closest('.chip');
        if (b) { input.value = b.getAttribute('data-q'); submit(); }
      });
      setTimeout(function () { input.focus(); }, 120);
    } else {
      results.innerHTML = '<div class="grid" id="grid">' + skels(6) + '</div>';
      var grid = document.getElementById('grid');
      var seen = Object.create(null);
      var next = '';
      var loading = false;

      function append(items) {
        var html = '';
        items.forEach(function (v) {
          if (seen[v.id]) return;
          seen[v.id] = 1;
          html += card(v);
        });
        if (html) grid.insertAdjacentHTML('beforeend', html);
        return !!html;
      }
      function more() {
        if (loading || !next) return;
        loading = true;
        loadFeed('/api/search?q=' + encodeURIComponent(q) + '&cursor=' + encodeURIComponent(next), null).then(function (d) {
          next = d.next || '';
          append(d.items);
          loading = false;
          if (next) watchMore(grid, more); else unwatchMore();
        }).catch(function () { loading = false; });
      }

      loadFeed('/api/search?q=' + encodeURIComponent(q), '/search?q=' + encodeURIComponent(q) + '&filter=videos').then(function (d) {
        grid.innerHTML = '';
        if (!append(d.items)) { grid.innerHTML = '<div class="empty">لا نتائج</div>'; return; }
        next = d.next || '';
        if (next) watchMore(grid, more);
      }).catch(function () { fail(results, function () { renderSearch(q); }); });
    }

    function submit() {
      var v = input.value.trim();
      if (!v) return;
      pushRecent(v);
      input.blur();
      location.hash = '#/s?q=' + encodeURIComponent(v);
    }
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    input.addEventListener('search', submit);
  }

  /* ---------------- watch ---------------- */

  function oembed(id) {
    var key = 'oe:' + id;
    var c = readCache(key);
    if (c && Date.now() - c.t < 86400000) return Promise.resolve(c.v);
    return fetch('https://www.youtube.com/oembed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id) + '&format=json', {
      credentials: 'omit'
    }).then(function (r) {
      if (!r.ok) throw new Error('oembed ' + r.status);
      return r.json();
    }).then(function (v) { writeCache(key, v); return v; });
  }

  function renderWatch(id) {
    setView('watch');
    chips.style.display = 'none';

    view.innerHTML =
      '<div class="player"><iframe data-yt="1" src="' + embed(id) + '" title="TEB" allow="autoplay; encrypted-media; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>' +
      '<a class="back" href="#/" aria-label="رجوع"><svg viewBox="0 0 24 24"><path d="M9 5 L16 12 L9 19" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>' +
      '<div class="wbody" id="wbody"><div class="sk l" style="width:70%;height:11px"></div><div class="sk l" style="width:40%"></div></div>' +
      '<div id="wrel"></div>';

    var body = document.getElementById('wbody');
    var rel = document.getElementById('wrel');
    var wf = document.querySelector('.player iframe');
    if (wf) {
      activeFrame = wf;
      pauseOthers(wf);
      wf.addEventListener('load', function () { activeFrame = wf; pauseOthers(wf); });
    }

    function paint(title, channel, meta, avatar) {
      body.innerHTML =
        '<div class="wt" dir="auto">' + esc(title) + '</div>' +
        '<div class="wrow">' +
          '<div class="av">' + (avatar ? '<img loading="lazy" src="' + esc(avatar) + '" alt="">' : '') + '</div>' +
          '<div style="min-width:0"><div class="wn" dir="auto">' + esc(channel || '') + '</div>' +
          '<div class="wm2">' + esc(meta || '') + '</div></div>' +
        '</div>' +
        '<div class="acts">' +
          '<button class="act" id="share"><svg viewBox="0 0 24 24"><path d="M12 3v12M12 3l-4 4M12 3l4 4M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>مشاركة</button>' +
          '<a class="act" href="https://www.youtube.com/watch?v=' + id + '" target="_blank" rel="noopener"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>يوتيوب</a>' +
        '</div>';

      var sh = document.getElementById('share');
      if (sh) sh.addEventListener('click', function () {
        var url = 'https://youtu.be/' + id;
        if (navigator.share) navigator.share({ title: title, url: url }).catch(function () {});
        else if (navigator.clipboard) navigator.clipboard.writeText(url);
      });
    }

    worker('/api/video?id=' + encodeURIComponent(id)).then(function (v) {
      var meta = [v.views, v.published, v.likes ? v.likes + ' إعجاب' : ''].filter(Boolean).join(' · ');
      paint(v.title || id, v.channel, meta, v.avatar);
      var list = (v.related || []).map(mapWorker).slice(0, 20);
      if (list.length) {
        rel.innerHTML = '<div class="sec">التالي</div><div style="padding:0 var(--pad)">' + list.map(row).join('') + '</div>';
      }
    }).catch(function () {
      oembed(id).then(function (m) {
        paint(m.title, m.author_name, '');
        return loadFeed('/api/search?q=' + encodeURIComponent(m.author_name || m.title || '') + '', '/search?q=' + encodeURIComponent(m.author_name || '') + '&filter=videos').then(function (d) {
          var list = d.items.filter(function (x) { return x.id !== id; }).slice(0, 12);
          if (list.length) rel.innerHTML = '<div class="sec">التالي</div><div style="padding:0 var(--pad)">' + list.map(row).join('') + '</div>';
        });
      }).catch(function () { paint(id, '', ''); });
    });
  }

  /* ---------------- shorts ---------------- */

  function renderShorts(q) {
    setView('shorts');
    chips.style.display = 'none';
    view.innerHTML = '<div class="shorts" id="shorts"><div class="spin"></div></div>';
    var box = document.getElementById('shorts');
    var next = '';
    var loading = false;
    var seen = Object.create(null);
    var active = null;
    var io = null;

    function observe() {
      if (!('IntersectionObserver' in window)) return;
      if (io) io.disconnect();
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var f = en.target.querySelector('iframe');
          if (!f) return;
          if (en.isIntersecting && en.intersectionRatio >= 0.55) { active = f; activate(f); }
          else if (en.intersectionRatio < 0.1) {
            yt(f, 'pauseVideo'); yt(f, 'mute');
            if (active === f) active = null;
          }
        });
      }, { root: box, threshold: [0, 0.1, 0.55] });
      Array.prototype.forEach.call(box.querySelectorAll('.short'), function (s) { io.observe(s); });
    }

    function add(items) {
      var html = '';
      items.forEach(function (v) {
        if (seen[v.id]) return;
        seen[v.id] = 1;
        html += '<section class="short" data-id="' + v.id + '">' +
          '<iframe data-yt="1" data-src="' + embed(v.id) + '" title="TEB" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>' +
          '<div class="sinfo"><div class="st" dir="auto">' + esc(v.title) + '</div>' +
          '<div class="sc">' + esc([v.channel, v.views].filter(Boolean).join(' · ')) + '</div></div>' +
          '</section>';
      });
      if (!html) return false;
      var spin = box.querySelector('.spin');
      if (spin) box.innerHTML = '';
      box.insertAdjacentHTML('beforeend', html);
      return true;
    }

    function more() {
      if (loading || !next) return;
      loading = true;
      loadFeed('/api/shorts?cursor=' + encodeURIComponent(next), null).then(function (d) {
        next = d.next || '';
        add(d.items);
        loading = false;
        observe();
        if (next) watchMore(box, more);
      }).catch(function () { loading = false; });
    }

    var firstPath = q ? '/api/search?q=' + encodeURIComponent(q) : '/api/shorts';
    loadFeed(firstPath, null).then(function (d) {
      var items = d.items.filter(function (v) { return q || v.duration < 0 || v.duration <= 200; });
      if (!items.length) { box.innerHTML = '<div class="empty">لا نتائج</div>'; return; }
      next = d.next || '';
      add(items);
      observe();
      if (next) watchMore(box, more);
    }).catch(function () { fail(box, function () { renderShorts(q); }); });
  }

  /* ---------------- router ---------------- */

  function setView(name) {
    document.body.dataset.view = name;
    Array.prototype.forEach.call(tabs.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('on', t.getAttribute('data-tab') === name);
    });
    window.scrollTo(0, 0);
  }

  function route() {
    stopAll();
    unwatchMore();
    var h = location.hash.replace(/^#/, '') || '/';
    var qi = h.indexOf('?');
    var path = qi >= 0 ? h.slice(0, qi) : h;
    var params = new URLSearchParams(qi >= 0 ? h.slice(qi + 1) : '');

    if (path === '/' || path === '') return renderHome();
    if (path === '/shorts') return renderShorts(params.get('q'));
    if (path === '/s') return renderSearch(params.get('q'));
    var m = /^\/w\/([A-Za-z0-9_-]{6,})$/.exec(path);
    if (m) return renderWatch(m[1]);
    location.hash = '#/';
  }

  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', function () { if (document.hidden) stopAll(); });
  window.addEventListener('pagehide', stopAll);

  /* ---------------- pwa ---------------- */

  var installBtn = document.getElementById('install');
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    installBtn.hidden = false;
  });
  installBtn.addEventListener('click', function () {
    installBtn.hidden = true;
    if (deferred) { deferred.prompt(); deferred = null; }
  });
  window.addEventListener('appinstalled', function () { installBtn.hidden = true; });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }

  buildChips();
  route();
})();
