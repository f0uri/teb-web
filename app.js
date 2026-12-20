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
      if (miniState && f === miniState.iframe) return;
      yt(f, 'pauseVideo');
      yt(f, 'mute');
    });
  }
  var miniState = null;
  var watchId = '';

  function closeMini() {
    if (!miniState) return;
    try { yt(miniState.iframe, 'pauseVideo'); } catch (e) {}
    if (miniState.el && miniState.el.parentNode) miniState.el.parentNode.removeChild(miniState.el);
    miniState = null;
  }

  function stashMini() {
    if (document.body.dataset.view !== 'watch') return;
    var f = document.querySelector('.player iframe');
    if (!f) return;
    var id = watchId;
    if (!id) return;
    var t = (document.querySelector('.wt') || {}).textContent || '';
    if (miniState && miniState.id === id) return;
    closeMini();
    var box = document.createElement('div');
    box.className = 'mini';
    box.innerHTML = '<div class="x">✕</div>';
    box.appendChild(f);
    document.body.appendChild(box);
    miniState = { id: id, title: t, el: box, iframe: f };
    activeFrame = f;
    box.addEventListener('click', function (e) {
      if (e.target && e.target.className === 'x') { closeMini(); return; }
      location.hash = '#/w/' + id;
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
      views: (function (v) {
        v = String(v || '').replace(/\u0645\u0634\u0627\u0647\u062f(\u0627\u062a|\u0629)/g, ' ').replace(/\s+/g, ' ').trim();
        return v ? v + ' \u0645\u0634\u0627\u0647\u062f\u0629' : '';
      })(it.views),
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
    var ch = v.channelId
      ? '<a class="cm ch" href="#/c/' + esc(v.channelId) + '">' + esc(v.channel || '') + '</a>'
      : (v.channel ? '<a class="cm ch" href="#/c?n=' + encodeURIComponent(v.channel) + '">' + esc(v.channel) + '</a>' : '');
    var vw = v.views ? '<span class="cm vw">' + esc(v.views) + '</span>' : '';
    return '<div class="card">' +
      '<a class="thumb" href="#/w/' + v.id + '"><img loading="lazy" decoding="async" width="320" height="180" src="' + esc(v.thumb) + '" alt="">' + d + '</a>' +
      '<a class="ct" href="#/w/' + v.id + '" dir="auto">' + esc(v.title) + '</a>' +
      '<div class="cmeta">' + ch + vw + '</div>' +
      '</div>';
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
    var html = CATS.map(function (c) {
      return '<button class="chip' + (c.n === cat ? ' on' : '') + '" data-cat="' + esc(c.n) + '">' + esc(c.n) + '</button>';
    }).join('');
    if (watchHistory().length) html += '<button class="chip" data-clear="1">✕ مسح السجل</button>';
    chips.innerHTML = html;
  }

  chips.addEventListener('click', function (e) {
    var b = e.target.closest('.chip');
    if (!b) return;
    if (b.getAttribute('data-clear')) { clearHistory(); return; }
    cat = b.getAttribute('data-cat');
    buildChips();
    if (location.hash.replace(/^#/, '') !== '/' && location.hash !== '') location.hash = '#/';
    else renderHome();
  });

  /* ---------------- watch history (local only) ---------------- */

  var HIST = 'teb:hist';
  var STOP = { 'the': 1, 'and': 1, 'for': 1, 'with': 1, 'official': 1, 'video': 1, 'music': 1, 'shorts': 1,
    'من': 1, 'على': 1, 'في': 1, 'عن': 1, 'إلى': 1, 'الى': 1, 'مع': 1, 'هذا': 1, 'هذه': 1,
    'التي': 1, 'الذي': 1, 'كل': 1, 'بعد': 1, 'قبل': 1, 'جديد': 1, 'أفضل': 1, 'فيديو': 1 };

  function watchHistory() {
    try { return JSON.parse(localStorage.getItem(HIST) || '[]'); } catch (e) { return []; }
  }
  function watchedIds() {
    var o = Object.create(null);
    watchHistory().forEach(function (h) { o[h.id] = 1; });
    return o;
  }
  function recordWatch(v) {
    if (!v || !v.id) return;
    var h = watchHistory().filter(function (x) { return x.id !== v.id; });
    h.unshift({ id: v.id, title: (v.title || '').slice(0, 120), channel: v.channel || '', at: Date.now() });
    try { localStorage.setItem(HIST, JSON.stringify(h.slice(0, 40))); } catch (e) {}
    buildChips();
  }
  function clearHistory() {
    try { localStorage.removeItem(HIST); } catch (e) {}
    mem = Object.create(null);
    buildChips();
    renderHome({ force: true });
  }
  function topKeyword() {
    var h = watchHistory().slice(0, 8);
    var counts = Object.create(null);
    h.forEach(function (x) {
      String(x.title || '').split(/[^\p{L}\p{N}]+/u).forEach(function (w) {
        if (!w || w.length < 4 || STOP[w]) return;
        counts[w] = (counts[w] || 0) + 1;
      });
    });
    var best = '', n = 0;
    for (var k in counts) if (counts[k] > n) { n = counts[k]; best = k; }
    return n >= 2 ? best : '';
  }

  function loadPersonal(seeds) {
    var jobs = [];
    seeds.forEach(function (sd) {
      jobs.push(worker('/api/related?id=' + encodeURIComponent(sd.id) + '&cv=2').then(function (j) {
        return (j.items || []).map(mapWorker);
      }).catch(function () { return []; }));
    });
    var ch = seeds[0] && seeds[0].channel;
    if (ch) jobs.push(loadFeed('/api/search?q=' + encodeURIComponent(ch), null).then(function (d) { return d.items; }).catch(function () { return []; }));
    var kw = topKeyword();
    if (kw) jobs.push(loadFeed('/api/search?q=' + encodeURIComponent(kw), null).then(function (d) { return d.items; }).catch(function () { return []; }));
    if (!jobs.length) return Promise.resolve([]);
    return Promise.all(jobs).then(function (lists) {
      var out = [], local = Object.create(null), watched = watchedIds();
      var max = 0;
      lists.forEach(function (l) { if (l.length > max) max = l.length; });
      for (var i = 0; i < max; i++) {
        for (var j = 0; j < lists.length; j++) {
          var v = lists[j][i];
          if (!v || watched[v.id] || local[v.id]) continue;
          local[v.id] = 1;
          out.push(v);
        }
      }
      return out.slice(0, 24);
    });
  }

  var bootForce = false;
  var bootForceUsed = false;
  try {
    var navEntry = performance.getEntriesByType('navigation')[0];
    bootForce = !!(navEntry && navEntry.type === 'reload');
  } catch (e) {}

  function renderHome(opts) {
    opts = opts || {};
    setView('home');
    chips.style.display = '';
    buildChips();

    var q = null;
    CATS.forEach(function (c) { if (c.n === cat) q = c.q; });

    var force = !!opts.force || (bootForce && !bootForceUsed);
    if (bootForce) bootForceUsed = true;
    var bust = force ? '&r=' + Date.now() : '';
    var seed = force ? Math.floor(Math.random() * 9) : 0;

    view.innerHTML = '<div class="grid" id="grid">' + skels(8) + '</div>';
    var grid = document.getElementById('grid');
    var seen = Object.create(null);
    var next = '';
    var loading = false;

    function append(items) {
      var html = '';
      (items || []).forEach(function (v) {
        if (!v || seen[v.id]) return;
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

    if (q) {
      loadFeed('/api/search?q=' + encodeURIComponent(q) + bust, '/search?q=' + encodeURIComponent(q) + '&filter=videos')
        .then(function (d) {
          grid.innerHTML = '';
          if (!append(d.items)) { grid.innerHTML = '<div class="empty">لا نتائج</div>'; return; }
          next = d.next || '';
          if (next) watchMore(grid, more);
        }).catch(function () { fail(grid, function () { renderHome(opts); }); });
      return;
    }

    var seeds = watchHistory().slice(0, 2);
    var personal = seeds.length ? loadPersonal(seeds) : Promise.resolve([]);
    var mix = loadFeed('/api/home?seed=' + seed + bust, '/trending?region=MA');

    Promise.all([personal, mix]).then(function (res) {
      grid.innerHTML = '';
      var any = append(res[0]);
      if (append(res[1].items)) any = true;
      if (!any) { grid.innerHTML = '<div class="empty">لا نتائج</div>'; return; }
      next = res[1].next || '';
      if (next) watchMore(grid, more);
    }).catch(function () { fail(grid, function () { renderHome(opts); }); });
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

    var F = { sort: 0, date: 0, dur: 0 };
    try {
      var st = JSON.parse(localStorage.getItem('teb:filters') || '{}');
      F.sort = st.sort || 0; F.date = st.date || 0; F.dur = st.dur || 0;
    } catch (e) {}

    view.innerHTML =
      '<div class="sbar glass">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.6 15.6 L20.5 20.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' +
        '<input id="q" type="search" inputmode="search" enterkeyhint="search" placeholder="بحث" autocomplete="off" value="' + esc(q || '') + '">' +
      '</div>' +
      (q ? '<div class="filters" id="filters"></div>' : '') +
      '<div id="results"></div>';

    var results = document.getElementById('results');
    var input = document.getElementById('q');
    var fbox = document.getElementById('filters');

    function drawFilters() {
      if (!fbox) return;
      var rows = [
        { k: 'date', opts: [[0, 'كل الوقت'], [2, 'اليوم'], [3, 'هذا الأسبوع'], [4, 'هذا الشهر'], [5, 'هذه السنة']] },
        { k: 'dur', opts: [[0, 'أي مدة'], [1, 'قصير'], [3, 'متوسط'], [2, 'طويل']] },
        { k: 'sort', opts: [[0, 'الأقرب'], [2, 'الأحدث'], [3, 'المشاهدات']] }
      ];
      fbox.innerHTML = rows.map(function (r) {
        return '<div class="frow">' + r.opts.map(function (o) {
          return '<button class="chip' + (F[r.k] === o[0] ? ' on' : '') + '" data-f="' + r.k + '" data-v="' + o[0] + '">' + o[1] + '</button>';
        }).join('') + '</div>';
      }).join('');
    }

    function runSearch() {
      var fq = '';
      if (F.sort) fq += '&sort=' + F.sort;
      if (F.date) fq += '&date=' + F.date;
      if (F.dur) fq += '&dur=' + F.dur;
      results.innerHTML = '<div class="grid" id="grid">' + skels(6) + '</div>';
      var grid = document.getElementById('grid');
      var seen = Object.create(null);
      var next = '';
      var loading = false;

      function append(items) {
        var html = '';
        items.forEach(function (v) {
          if (!v || seen[v.id]) return;
          seen[v.id] = 1;
          html += card(v);
        });
        if (html) grid.insertAdjacentHTML('beforeend', html);
        return !!html;
      }
      function more() {
        if (loading || !next) return;
        loading = true;
        loadFeed('/api/search?q=' + encodeURIComponent(q) + fq + '&cursor=' + encodeURIComponent(next), null).then(function (d) {
          next = d.next || '';
          append(d.items);
          loading = false;
          if (next) watchMore(grid, more); else unwatchMore();
        }).catch(function () { loading = false; });
      }

      loadFeed('/api/search?q=' + encodeURIComponent(q) + fq, '/search?q=' + encodeURIComponent(q) + '&filter=videos').then(function (d) {
        grid.innerHTML = '';
        if (!append(d.items)) { grid.innerHTML = '<div class="empty">لا نتائج</div>'; return; }
        next = d.next || '';
        if (next) watchMore(grid, more);
      }).catch(function () { fail(results, runSearch); });
    }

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
      drawFilters();
      runSearch();
    }

    if (fbox) fbox.addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      F[b.getAttribute('data-f')] = parseInt(b.getAttribute('data-v'), 10);
      try { localStorage.setItem('teb:filters', JSON.stringify(F)); } catch (err) {}
      drawFilters();
      runSearch();
    });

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
    watchId = id;
    setView('watch');
    chips.style.display = 'none';

    var reclaim = (miniState && miniState.id === id) ? miniState : null;
    if (miniState && !reclaim) closeMini();
    if (reclaim) {
      var mEl = reclaim.el;
      if (mEl && mEl.parentNode) mEl.parentNode.removeChild(mEl);
      miniState = null;
    }

    view.innerHTML =
      '<div class="player" id="playerbox"><iframe data-yt="1" src="' + embed(id) + '" title="TEB" allow="autoplay; encrypted-media; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>' +
      '<a class="back" href="#/" aria-label="رجوع"><svg viewBox="0 0 24 24"><path d="M9 5 L16 12 L9 19" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>' +
      '<div class="wbody" id="wbody"><div class="sk l" style="width:70%;height:11px"></div><div class="sk l" style="width:40%"></div></div>' +
      '<div id="wrel"></div>' +
      '<div id="wcom"></div>';

    var body = document.getElementById('wbody');
    var rel = document.getElementById('wrel');
    var com = document.getElementById('wcom');
    var wf = document.querySelector('.player iframe');
    if (reclaim && reclaim.iframe && wf) {
      var pb = document.getElementById('playerbox');
      if (pb) { pb.innerHTML = ''; pb.appendChild(reclaim.iframe); wf = reclaim.iframe; }
    }
    if (wf) {
      activeFrame = wf;
      pauseOthers(wf);
      wf.addEventListener('load', function () { activeFrame = wf; pauseOthers(wf); });
    }

    var comNext = '';
    var comLoading = false;
    function cboxHtml() {
      return '<div class="cbox"><input id="cinput" type="text" placeholder="أضف تعليقًا" autocomplete="off"><button id="csend">إرسال</button></div>';
    }
    function wireCbox() {
      var cs = document.getElementById('csend');
      if (!cs) return;
      cs.addEventListener('click', function () {
        var inp = document.getElementById('cinput');
        var txt = inp ? inp.value.trim() : '';
        if (!txt) return;
        cs.disabled = true;
        mePost('/api/me/comment', { video: id, text: txt }).then(function (r) {
          cs.disabled = false;
          if (r && r.ok) { inp.value = ''; comNext = ''; com.innerHTML = ''; loadComments(); }
          else { cs.textContent = 'تعذر'; }
        }).catch(function () { cs.disabled = false; cs.textContent = 'تعذر'; });
      });
    }
    function loadComments() {
      if (comLoading) return;
      comLoading = true;
      worker('/api/comments?id=' + encodeURIComponent(id) + (comNext ? '&cursor=' + encodeURIComponent(comNext) : ''))
        .then(function (j) {
          var items = j.items || [];
          comNext = j.next || '';
          if (!items.length && !comNext) {
            if (!com.querySelector('.citem')) {
              com.innerHTML = getSid() ? ('<div class="sec">التعليقات</div>' + cboxHtml()) : '';
              wireCbox();
            }
            comLoading = false;
            return;
          }
          var html = items.map(function (c) {
            return '<div class="citem">' +
              '<div class="cav">' + (c.avatar ? '<img loading="lazy" src="' + esc(c.avatar) + '" alt="">' : '') + '</div>' +
              '<div class="cbody"><div class="cauthor" dir="auto">' + esc(c.author || '') + '</div>' +
              '<div class="ctext" dir="auto">' + esc(c.text || '') + '</div>' +
              '<div class="cmeta2">' + esc([c.likes, c.when].filter(Boolean).join(' · ')) + '</div></div>' +
              '</div>';
          }).join('');
          if (!com.querySelector('.citem')) {
            com.innerHTML = '<div class="sec">التعليقات</div>' +
              (getSid() ? cboxHtml() : '') +
              '<div id="clist" style="padding:0 var(--pad)"></div><div style="padding:6px var(--pad) 0"><button class="act" id="cmore">المزيد</button></div>';
            wireCbox();
          }
          document.getElementById('clist').insertAdjacentHTML('beforeend', html);
          var more = document.getElementById('cmore');
          if (more) {
            more.style.display = comNext ? '' : 'none';
            if (comNext && !more.dataset.bound) {
              more.dataset.bound = '1';
              more.addEventListener('click', loadComments);
            }
          }
          comLoading = false;
        }).catch(function () { comLoading = false; });
    }

    var channelId = '';
    function paint(title, channel, meta, avatar) {
      body.innerHTML =
        '<div class="wt" dir="auto">' + esc(title) + '</div>' +
        '<div class="wrow">' +
          '<div class="av">' + (avatar ? '<img loading="lazy" src="' + esc(avatar) + '" alt="">' : '') + '</div>' +
          '<div style="min-width:0"><div class="wn" dir="auto">' + (channelId ? '<a href="#/c/' + esc(channelId) + '">' + esc(channel || '') + '</a>' : esc(channel || '')) + '</div>' +
          '<div class="wm2">' + esc(meta || '') + '</div></div>' +
        '</div>' +
        '<div class="acts">' +
          '<button class="act" id="like">أعجبني</button>' +
          '<button class="act" id="share"><svg viewBox="0 0 24 24"><path d="M12 3v12M12 3l-4 4M12 3l4 4M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>مشاركة</button>' +
          '<a class="act" href="https://www.youtube.com/watch?v=' + id + '" target="_blank" rel="noopener"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>يوتيوب</a>' +
        '</div>';

      setTimeout(function () {
        if (location.hash.indexOf(id) < 0) return;
        recordWatch({ id: id, title: title, channel: channel });
      }, 12000);

      loadComments();

      var lk = document.getElementById('like');
      if (lk) {
        var liked = false;
        lk.addEventListener('click', function () {
          if (!getSid()) { location.hash = '#/n'; return; }
          liked = !liked;
          lk.textContent = liked ? 'أعجبني ✓' : 'أعجبني';
          mePost('/api/me/like', { video: id, rating: liked ? 'like' : 'none' }).catch(function () {});
        });
      }

      var sh = document.getElementById('share');
      if (sh) sh.addEventListener('click', function () {
        var url = 'https://youtu.be/' + id;
        if (navigator.share) navigator.share({ title: title, url: url }).catch(function () {});
        else if (navigator.clipboard) navigator.clipboard.writeText(url);
      });
    }

    worker('/api/video?id=' + encodeURIComponent(id)).then(function (v) {
      var meta = [v.views, v.published, v.likes ? v.likes + ' إعجاب' : ''].filter(Boolean).join(' · ');
      channelId = v.channelId || '';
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
          if (en.isIntersecting && en.intersectionRatio >= 0.55) {
            active = f;
            activate(f);
            (function (sec, frame) {
              setTimeout(function () {
                if (active !== frame) return;
                var t = sec.querySelector('.st');
                var c = sec.querySelector('.sc');
                recordWatch({ id: sec.getAttribute('data-id'), title: t ? t.textContent : '', channel: c ? c.textContent : '' });
              }, 6000);
            })(en.target, f);
          }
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
    paintAcct();
    if (document.body.dataset.view === 'watch') stashMini();
    stopAll();
    unwatchMore();
    var h = location.hash.replace(/^#/, '') || '/';
    var qi = h.indexOf('?');
    var path = qi >= 0 ? h.slice(0, qi) : h;
    var params = new URLSearchParams(qi >= 0 ? h.slice(qi + 1) : '');

    if (path === '/' || path === '') return renderHome();
    if (path === '/auth') {
      var sidv = params.get('sid') || '';
      if (sidv) setSid(sidv);
      return renderAuthResult(params.get('error') || '');
    }
    if (path === '/n') return renderNotifs();
    if (path === '/me') return renderMe();
    var mp = /^\/p\/([\w-]{10,})$/.exec(path);
    if (mp) return renderPlaylist(mp[1], params.get('t') || '');
    var mc = /^\/c\/(UC[\w-]{20,})$/.exec(path);
    if (mc) return renderChannel(mc[1], '');
    if (path === '/c') return renderChannel('', params.get('n') || '');
    if (path === '/shorts') return renderShorts(params.get('q'));
    if (path === '/s') return renderSearch(params.get('q'));
    var m = /^\/w\/([A-Za-z0-9_-]{6,})$/.exec(path);
    if (m) return renderWatch(m[1]);
    location.hash = '#/';
  }

  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', function () { if (document.hidden) stopAll(); });
  window.addEventListener('pagehide', stopAll);

  /* ---------------- sign-in (Google, server-side tokens) ---------------- */

  var SIDKEY = 'teb:sid';

  function getSid() {
    try { return localStorage.getItem(SIDKEY) || ''; } catch (e) { return ''; }
  }
  function setSid(v) {
    try {
      if (v) localStorage.setItem(SIDKEY, v);
      else localStorage.removeItem(SIDKEY);
    } catch (e) {}
  }
  function signIn() {
    location.href = API + '/api/auth/start';
  }
  function signOut() {
    var sid = getSid();
    setSid('');
    setMe(null);
    paintAcct();
    if (sid) {
      fetch(API + '/api/auth/logout?sid=' + encodeURIComponent(sid), { credentials: 'omit' }).catch(function () {});
    }
    renderNotifs();
  }

  var MEKEY = 'teb:me';
  function getMe() {
    try { return JSON.parse(localStorage.getItem(MEKEY) || 'null'); } catch (e) { return null; }
  }
  function setMe(v) {
    try {
      if (v) localStorage.setItem(MEKEY, JSON.stringify({ title: v.title || '', avatar: v.avatar || '' }));
      else localStorage.removeItem(MEKEY);
    } catch (e) {}
  }
  function paintAcct() {
    var a = document.getElementById('acctbtn');
    if (!a) return;
    var sid = getSid();
    var me = getMe();
    var person = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.4" r="3.9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4.6 20.4c.5-3.6 3.7-5.7 7.4-5.7s6.9 2.1 7.4 5.7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    if (!sid) {
      a.classList.remove('has-av');
      a.innerHTML = person;
      a.setAttribute('href', '#/n');
      return;
    }
    a.setAttribute('href', '#/me');
    if (me && me.avatar) {
      a.classList.add('has-av');
      a.innerHTML = '<img src="' + esc(me.avatar) + '" alt="">';
    } else {
      a.classList.remove('has-av');
      a.innerHTML = person;
    }
  }

  /* ---------------- subscriptions (local) ---------------- */

  var SUBS = 'teb:subs';
  var SEEN = 'teb:seen';

  function getSubs() {
    try { return JSON.parse(localStorage.getItem(SUBS) || '[]'); } catch (e) { return []; }
  }
  function isSub(id) {
    return getSubs().some(function (x) { return x.id === id; });
  }
  function toggleSub(ch) {
    if (!ch || !ch.id) return false;
    var now = !isSub(ch.id);
    var list = getSubs().filter(function (x) { return x.id !== ch.id; });
    if (now) list.unshift({ id: ch.id, name: ch.title || '', avatar: ch.avatar || '', at: Date.now() });
    try { localStorage.setItem(SUBS, JSON.stringify(list.slice(0, 60))); } catch (e) {}
    return now;
  }
  function getSeen() {
    try { return JSON.parse(localStorage.getItem(SEEN) || '{}'); } catch (e) { return {}; }
  }
  function markSeen(ids) {
    var seen = getSeen();
    var now = Date.now();
    ids.forEach(function (id) { seen[id] = now; });
    try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch (e) {}
  }

  function renderNotifs() {
    setView('notifs');
    chips.style.display = 'none';
    var sid = getSid();
    var head = '<div class="acct" id="acct">' +
      (sid
        ? '<div class="spin" style="margin:6px auto"></div>'
        : '<button class="subbtn" id="signin">تسجيل الدخول بحساب Google</button>') +
      '</div>';
    var list = getSubs();
    view.innerHTML = head + '<div id="nlist"></div>';

    var acct = document.getElementById('acct');
    if (!sid) {
      var si = document.getElementById('signin');
      if (si) si.addEventListener('click', signIn);
    } else {
      worker('/api/auth/me?sid=' + encodeURIComponent(sid)).then(function (me) {
        if (!me || !me.signedIn) { setSid(''); renderNotifs(); return; }
        acct.innerHTML =
          '<div class="chrow">' +
            '<div class="av">' + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') + '</div>' +
            '<div style="flex:1;min-width:0"><div class="wn" dir="auto">' + esc(me.title || '') + '</div>' +
            '<div class="wm2" id="asub">' + esc(me.subs ? Number(me.subs).toLocaleString('ar') + ' مشترك' : '') + '</div></div>' +
            '<button class="subbtn on" id="signout">خروج</button>' +
          '</div>';
        var so = document.getElementById('signout');
        if (so) so.addEventListener('click', signOut);
      }).catch(function () {
        acct.innerHTML = '<button class="subbtn" id="signin2">تسجيل الدخول بحساب Google</button>';
        var si2 = document.getElementById('signin2');
        if (si2) si2.addEventListener('click', signIn);
      });
    }

    if (sid) {
      meGet('/api/me/subscriptions').then(function (j) {
        var chans = (j.items || []);
        var tot = j.total != null ? Number(j.total) : chans.length;
        var el = document.getElementById('asub');
        if (el && !j.error) el.textContent = Number(tot).toLocaleString('ar') + ' اشتراك';
        if (!chans.length) return;
        var strip = '<div class="sec">اشتراكاتك</div><div class="chips" style="position:static;height:auto;padding:0 var(--pad);margin-bottom:6px">' +
          chans.slice(0, 14).map(function (c) {
            return '<a class="chip" href="#/c/' + esc(c.id) + '"><img src="' + esc(c.avatar) + '" alt="" style="width:16px;height:16px;border-radius:50%;margin-inline-end:5px">' + esc(c.title) + '</a>';
          }).join('') + '</div>';
        document.getElementById('nlist').insertAdjacentHTML('beforebegin', strip);
        if (!getSubs().length) {
          Promise.all(chans.slice(0, 6).map(function (c) {
            return worker('/api/uploads?channel=' + encodeURIComponent(c.id)).then(function (u) { return u.items || []; }).catch(function () { return []; });
          })).then(function (lists) {
            var all = [];
            lists.forEach(function (l) { all = all.concat(l); });
            all.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
            var box = document.getElementById('nlist');
            box.innerHTML = '<div class="sec">جديد</div><div style="padding:0 var(--pad)">' + all.slice(0, 30).map(row).join('') + '</div>';
          });
        }
      }).catch(function () {});
    }

    if (!list.length) {
      document.getElementById('nlist').innerHTML = document.getElementById('nlist').innerHTML || '<div class="empty">لا اشتراكات</div>';
      return;
    }
    document.getElementById('nlist').innerHTML = '<div class="spin"></div>';
    var box = document.getElementById('nlist');
    var seen = getSeen();
    Promise.all(list.slice(0, 8).map(function (c) {
      return worker('/api/uploads?channel=' + encodeURIComponent(c.id))
        .then(function (j) { return (j.items || []); })
        .catch(function () { return []; });
    })).then(function (lists) {
      var all = [];
      lists.forEach(function (l) { all = all.concat(l); });
      all.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      var fresh = all.filter(function (v) { return !seen[v.channelId] || (v.at || 0) > seen[v.channelId]; });
      var html = '';
      if (fresh.length) {
        html += '<div class="sec">جديد</div><div style="padding:0 var(--pad)">' + fresh.map(row).join('') + '</div>';
      }
      var rest = all.filter(function (v) { return fresh.indexOf(v) < 0; }).slice(0, 40);
      if (rest.length) {
        html += '<div class="sec">من القنوات التي تتابعها</div><div style="padding:0 var(--pad)">' + rest.map(row).join('') + '</div>';
      }
      box.innerHTML = html || '<div class="empty">لا شيء جديد</div>';
      markSeen(list.map(function (c) { return c.id; }));
    }).catch(function () { fail(box, renderNotifs); });
  }

  /* ---------------- channel page ---------------- */

  function renderChannel(id, name) {
    setView('channel');
    chips.style.display = 'none';
    view.innerHTML = '<div class="chhead"><div class="sk" style="width:56px;height:56px;border-radius:50%"></div>' +
      '<div style="flex:1"><div class="sk l" style="width:60%;height:12px"></div><div class="sk l" style="width:40%"></div></div></div>' +
      '<div class="grid" id="grid">' + skels(6) + '</div>';

    var grid = document.getElementById('grid');
    var head = document.querySelector('.chhead');
    var next = '';
    var seen = Object.create(null);
    var loading = false;

    function append(items) {
      var html = '';
      (items || []).forEach(function (v) {
        if (!v || seen[v.id]) return;
        seen[v.id] = 1;
        html += card(v);
      });
      if (html) grid.insertAdjacentHTML('beforeend', html);
      return !!html;
    }

    function more() {
      if (loading || !next) return;
      loading = true;
      var q2 = '/api/channel?cursor=' + encodeURIComponent(next) + (id ? '&id=' + encodeURIComponent(id) : '&name=' + encodeURIComponent(name));
      worker(q2).then(function (j) {
        next = j.next || '';
        append((j.items || []).map(mapWorker));
        loading = false;
        if (next) watchMore(grid, more); else unwatchMore();
      }).catch(function () { loading = false; });
    }

    var q = '/api/channel?' + (id ? 'id=' + encodeURIComponent(id) : 'name=' + encodeURIComponent(name));
    worker(q).then(function (j) {
      var ch = j.channel || {};
      var subbed = isSub(ch.id);
      head.innerHTML =
        (ch.banner ? '<div class="banner"><img src="' + esc(ch.banner) + '" alt=""></div>' : '') +
        '<div class="chrow">' +
          '<div class="av big">' + (ch.avatar ? '<img src="' + esc(ch.avatar) + '" alt="">' : '') + '</div>' +
          '<div style="flex:1;min-width:0">' +
            '<div class="chname" dir="auto">' + esc(ch.title || name || '') + '</div>' +
            '<div class="chsub">' + esc([ch.handle, ch.subs].filter(Boolean).join(' · ')) + '</div>' +
          '</div>' +
          '<button class="subbtn' + (subbed ? ' on' : '') + '" id="subbtn">' + (subbed ? 'متابع' : 'متابعة') + '</button>' +
        '</div>' +
        (ch.description ? '<div class="chdesc" dir="auto">' + esc(ch.description.slice(0, 160)) + '</div>' : '');

      var btn = document.getElementById('subbtn');
      if (btn) btn.addEventListener('click', function () {
        var on = toggleSub(ch);
        btn.classList.toggle('on', on);
        btn.textContent = on ? 'متابع' : 'متابعة';
      });

      grid.innerHTML = '';
      if (!append((j.items || []).map(mapWorker))) grid.innerHTML = '<div class="empty">لا فيديوهات</div>';
      next = j.next || '';
      if (next) watchMore(grid, more);
    }).catch(function () { fail(grid, function () { renderChannel(id, name); }); });
  }

  /* ---------------- my account: playlists, watch later ---------------- */

  function meGet(path) {
    var sid = getSid();
    if (!sid) return Promise.reject(new Error('signed out'));
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    return worker(path + sep + 'sid=' + encodeURIComponent(sid));
  }
  function mePost(path, params) {
    var sid = getSid();
    if (!sid) return Promise.reject(new Error('signed out'));
    var qs = Object.keys(params || {}).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    return fetch(API + path + '?sid=' + encodeURIComponent(sid) + (qs ? '&' + qs : ''), { method: 'POST', credentials: 'omit' })
      .then(function (r) { return r.json(); });
  }

  function renderAuthResult(errCode) {
    setView('auth');
    chips.style.display = 'none';
    var sid = getSid();
    if (errCode) {
      var why;
      if (/state_expired|incomplete/i.test(errCode)) why = 'خلص الوقت قبل ما تكمل الدخول. عاود جرب، وخلي التليفون فإيدك.';
      else if (/access_denied|admin_policy|disallowed|blocked/i.test(errCode)) why = 'غوغل رفض الدخول لهاد الحساب. غالبًا التطبيق مازال قيد الاختبار فـGoogle Cloud وهاد الحساب ماشي مضاف فقائمة المختبرين، ولا الحساب ماشي هو اللي دار المشروع.';
      else why = 'غوغل رفض الدخول. عاود جرب.';
      view.innerHTML = '<div class="authres"><div class="acard">' +
        '<div class="anote" dir="auto">' + esc(why) + '</div>' +
        '<div class="anote" style="opacity:.6;font-size:9px" dir="ltr">' + esc(errCode) + '</div>' +
        '<div class="abtns"><button class="subbtn" id="again">عاود الدخول</button></div></div></div>';
      var ag0 = document.getElementById('again');
      if (ag0) ag0.addEventListener('click', signIn);
      return;
    }
    view.innerHTML = '<div class="authres"><div class="acard"><div class="spin" style="margin:22px auto"></div></div></div>';
    var box = view.querySelector('.acard');
    function again() {
      box.innerHTML = '<div class="anote">ما قدرناش ندخلو. عاود جرب.</div>' +
        '<div class="abtns"><button class="subbtn" id="again">عاود الدخول</button></div>';
      var a = document.getElementById('again');
      if (a) a.addEventListener('click', signIn);
    }
    if (!sid) { again(); return; }
    worker('/api/auth/me?sid=' + encodeURIComponent(sid)).then(function (me) {
      if (!me || !me.signedIn) { setSid(''); setMe(null); again(); return; }
      setMe(me); paintAcct();
      Promise.all([
        meGet('/api/me/subscriptions').catch(function () { return { error: 'net' }; }),
        meGet('/api/me/playlists').catch(function () { return { error: 'net' }; })
      ]).then(function (res) {
        var subs = res[0] || {}, pls = res[1] || {};
        var nSubs = subs.total != null ? Number(subs.total) : (subs.items || []).length;
        var nPls = pls.total != null ? Number(pls.total) : (pls.items || []).length;
        var subsTxt = subs.error ? 'تعذر' : Number(nSubs).toLocaleString('ar');
        var plsTxt = pls.error ? 'تعذر' : Number(nPls).toLocaleString('ar');
        var warn = (!subs.error && !nSubs)
          ? '<div class="awarn">هاد الحساب ما لقيناش فيه حتى اشتراك. يمكن ماشي هو الحساب اللي كتستعمل فـYouTube.</div>'
          : '';
        box.innerHTML =
          '<div class="chrow"><div class="av big">' + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') + '</div>' +
            '<div style="flex:1;min-width:0"><div class="chname" dir="auto">' + esc(me.title || '') + '</div>' +
            '<div class="chsub">تم الدخول</div></div></div>' +
          '<div class="astats">' +
            '<div class="ast"><div class="asn">' + esc(subsTxt) + '</div><div class="asl">اشتراك</div></div>' +
            '<div class="ast"><div class="asn">' + esc(plsTxt) + '</div><div class="asl">قائمة تشغيل</div></div>' +
          '</div>' + warn +
          '<div class="abtns"><button class="subbtn" id="goSubs">الاشتراكات</button>' +
          '<button class="subbtn on" id="goPl">قوائمي</button>' +
          '<button class="subbtn on" id="goHome">الرئيسية</button></div>';
        var gs = document.getElementById('goSubs');
        if (gs) gs.addEventListener('click', function () { location.hash = '#/n'; });
        var gp = document.getElementById('goPl');
        if (gp) gp.addEventListener('click', function () { location.hash = '#/me'; });
        var gh = document.getElementById('goHome');
        if (gh) gh.addEventListener('click', function () { location.hash = '#/'; });
      });
    }).catch(again);
  }

  function renderMe() {
    setView('me');
    chips.style.display = 'none';
    view.innerHTML = '<div class="acct" id="acct"><div class="spin" style="margin:10px auto"></div></div><div id="plist"></div>';
    var acct = document.getElementById('acct');
    var plist = document.getElementById('plist');
    var sid = getSid();
    if (!sid) {
      view.innerHTML = '<div class="empty">سجّل الدخول من الإشعارات</div>';
      return;
    }
    worker('/api/auth/me?sid=' + encodeURIComponent(sid)).then(function (me) {
      setMe(me); paintAcct();
      acct.innerHTML =
        '<div class="chrow">' +
          '<div class="av big">' + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : '') + '</div>' +
          '<div style="flex:1;min-width:0"><div class="chname" dir="auto">' + esc(me.title || '') + '</div>' +
          '<div class="chsub">' + esc(me.subs ? Number(me.subs).toLocaleString('ar') + ' مشترك' : '') + '</div></div>' +
        '</div>';
    }).catch(function () {});

    meGet('/api/me/playlists').then(function (j) {
      var items = j.items || [];
      if (!items.length) { plist.innerHTML = '<div class="empty">لا قوائم</div>'; return; }
      var html = items.map(function (p) {
        return '<a class="card" href="#/p/' + esc(p.id) + '?t=' + encodeURIComponent(p.title) + '">' +
          '<div class="thumb"><img loading="lazy" src="' + esc(p.thumb) + '" alt=""></div>' +
          '<div class="ct" dir="auto">' + esc(p.title) + '</div>' +
          '<div class="cmeta"><span class="cm vw">' + esc(String(p.count)) + ' فيديو</span></div>' +
          '</a>';
      }).join('');
      plist.innerHTML = '<div class="sec">قوائم التشغيل</div><div class="grid" style="padding:0 var(--pad)">' + html + '</div>';
    }).catch(function () { plist.innerHTML = '<div class="empty">تعذر تحميل القوائم</div>'; });
  }

  function renderPlaylist(id, title) {
    setView('me');
    chips.style.display = 'none';
    view.innerHTML = '<div class="sec" dir="auto">' + esc(title || '') + '</div><div class="grid" id="grid">' + skels(6) + '</div>';
    var grid = document.getElementById('grid');
    meGet('/api/me/playlist?id=' + encodeURIComponent(id)).then(function (j) {
      var items = (j.items || []).map(function (v) { return v; });
      if (!items.length) { grid.innerHTML = '<div class="empty">لا فيديوهات</div>'; return; }
      grid.innerHTML = items.map(function (v) {
        return card({
          id: v.id, title: v.title, channel: v.channel, channelId: v.channelId,
          views: '', published: '', duration: v.duration, thumb: v.thumb, live: false
        });
      }).join('');
    }).catch(function () { fail(grid, function () { renderPlaylist(id, title); }); });
  }

  /* ---------------- refresh ---------------- */

  function doRefresh() {
    if (document.body.dataset.view !== 'home') return;
    var pill = document.createElement('div');
    pill.className = 'install glass';
    pill.style.insetInlineStart = '50%';
    pill.style.transform = 'translateX(50%)';
    pill.style.background = 'rgba(255,255,255,.14)';
    pill.textContent = 'تحديث…';
    document.body.appendChild(pill);
    renderHome({ force: true });
    setTimeout(function () { if (pill.parentNode) pill.parentNode.removeChild(pill); }, 1600);
  }
  window.__tebRefresh = doRefresh;

  var pStart = 0, pActive = false;
  document.addEventListener('touchstart', function (e) {
    if (document.body.dataset.view !== 'home') return;
    if (window.scrollY <= 2) { pStart = e.touches[0].clientY; pActive = true; }
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!pActive) return;
    if (e.touches[0].clientY - pStart > 80) { pActive = false; doRefresh(); }
  }, { passive: true });
  document.addEventListener('touchend', function () { pActive = false; }, { passive: true });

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
