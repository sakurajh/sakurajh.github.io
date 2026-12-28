/*!
 * 赵华的个人博客 · 核心交互脚本
 * 纯原生 JS，零外部依赖
 */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------- 主题切换 ------------------------- */
  var themeBtn = $('#themeBtn');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var r = themeBtn.getBoundingClientRect();
      root.style.setProperty('--tx', ((r.left + r.width / 2) / window.innerWidth * 100) + '%');
      root.style.setProperty('--ty', ((r.top + r.height / 2) / window.innerHeight * 100) + '%');
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      var apply = function () {
        root.setAttribute('data-theme', next);
        try { localStorage.setItem('sakura-theme-v3', next); } catch (e) {}
      };
      if (document.startViewTransition && !reduceMotion) document.startViewTransition(apply);
      else apply();
    });
  }

  /* ------------------------- 顶栏滚动边框 ------------------------- */
  var header = $('#siteHeader');
  if (header) {
    var onScrollNav = function () {
      header.classList.toggle('is-scrolled', window.scrollY > 8);
    };
    onScrollNav();
    window.addEventListener('scroll', onScrollNav, { passive: true });
  }

  /* ------------------------- 移动端菜单 ------------------------- */
  var navToggle = $('#navToggle');
  var nav = $('#nav');
  if (navToggle && nav) {
    var closeNav = function () {
      nav.classList.remove('is-open');
      navToggle.setAttribute('aria-expanded', 'false');
    };
    navToggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', function (e) {
      if (!nav.contains(e.target) && !navToggle.contains(e.target)) closeNav();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeNav();
    });
  }

  /* ------------------------- 环形滚动进度回到顶部 ------------------------- */
  var toTop = $('#toTop');
  var toTopRing = $('#toTopRing');
  var ringLen = 2 * Math.PI * 19;
  if (toTop) {
    var syncToTop = function () {
      var y = window.scrollY;
      toTop.hidden = y < 320;
      if (toTopRing) {
        var max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        var p = Math.min(Math.max(y / max, 0), 1);
        toTopRing.style.strokeDasharray = ringLen.toFixed(2);
        toTopRing.style.strokeDashoffset = (ringLen * (1 - p)).toFixed(2);
      }
    };
    syncToTop();
    window.addEventListener('scroll', syncToTop, { passive: true });
    toTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }

  /* ------------------------- 增强版 Spotlight 站内搜索（热门词/最近搜索/高亮片段/↑↓Enter） ------------------------- */
  var modal = $('#searchModal');
  var input = $('#searchInput');
  var resultsBox = $('#searchResults');
  var searchBtn = $('#searchBtn');
  var searchRecentBox = $('#searchRecent');
  var searchHotBox = $('#searchHot');
  var cache = null;
  var activeIndex = -1;
  var pending = null;
  var RECENT_KEY = 'sakura-recent-search-v1';

  function getRecents() {
    try {
      var arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 5) : [];
    } catch (e) { return []; }
  }

  function saveRecent(kw) {
    kw = (kw || '').trim();
    if (!kw || kw.length > 40) return;
    var list = getRecents().filter(function (x) { return x.toLowerCase() !== kw.toLowerCase(); });
    list.unshift(kw);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 5))); } catch (e) {}
    renderRecents();
  }

  function renderRecents() {
    if (!searchRecentBox) return;
    var list = getRecents();
    if (!list.length) {
      searchRecentBox.hidden = true;
      searchRecentBox.innerHTML = '';
      return;
    }
    searchRecentBox.hidden = false;
    searchRecentBox.innerHTML =
      '<span class="search-chip-label">最近</span>' +
      list.map(function (kw) {
        return '<button type="button" class="search-chip" data-hot-kw="' + escapeHtml(kw) + '">' + escapeHtml(kw) + '</button>';
      }).join('') +
      '<button type="button" class="search-recent-clear" id="clearRecentSearch">清空</button>';
  }

  function openSearch(prefill) {
    if (!modal) return;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    renderRecents();
    loadIndex();
    if (input) {
      input.value = typeof prefill === 'string' ? prefill : '';
      input.focus();
      if (input.value.trim()) search(input.value);
      else renderTip('输入关键词开始搜索，支持文章标题与正文内容高亮片段');
    }
    activeIndex = -1;
  }

  function closeSearch() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    if (pending) { pending.abort(); pending = null; }
  }

  function loadIndex() {
    if (cache || pending) return;
    pending = new AbortController();
    fetch('/search.json', { signal: pending.signal })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        cache = data;
        pending = null;
        if (input && input.value.trim()) search(input.value);
      })
      .catch(function () { pending = null; });
  }

  function renderTip(text) {
    if (resultsBox) resultsBox.innerHTML = '<p class="search-tip">' + text + '</p>';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function highlight(text, kw) {
    var safe = escapeHtml(text);
    if (!kw) return safe;
    try {
      return safe.replace(new RegExp('(' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>');
    } catch (e) { return safe; }
  }

  function makeSnippet(text, kw) {
    if (!text) return '';
    var idx = text.toLowerCase().indexOf(kw.toLowerCase());
    if (idx < 0) return text.slice(0, 88) + (text.length > 88 ? '…' : '');
    var start = Math.max(0, idx - 26);
    var end = Math.min(text.length, idx + kw.length + 54);
    return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }

  function search(kw) {
    if (!resultsBox) return;
    activeIndex = -1;
    if (!cache) { renderTip('正在加载索引…'); return; }
    kw = kw.trim();
    if (!kw) { renderTip('输入关键词开始搜索，支持文章标题与正文内容高亮片段'); return; }

    var lower = kw.toLowerCase();
    var hits = cache.filter(function (p) {
      return (p.title || '').toLowerCase().indexOf(lower) > -1 ||
             (p.text || '').toLowerCase().indexOf(lower) > -1;
    }).slice(0, 20);

    if (!hits.length) { renderTip('没有找到「' + escapeHtml(kw) + '」相关文章'); return; }

    resultsBox.innerHTML = hits.map(function (p) {
      var snip = makeSnippet(p.text || '', kw);
      return '<a class="search-item" href="' + p.url + '">' +
             '<b>' + highlight(p.title, kw) + '</b>' +
             (snip ? '<p class="search-snippet">' + highlight(snip, kw) + '</p>' : '') +
             '<span>' + escapeHtml(p.cat || '') + ' / ' + escapeHtml(p.date || '') + '</span>' +
             '</a>';
    }).join('');
  }

  if (searchBtn) searchBtn.addEventListener('click', function () { openSearch(); });
  $$('[data-open-search]').forEach(function (btn) {
    btn.addEventListener('click', function () { openSearch(); });
  });
  if (modal) {
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeSearch();
      var chip = e.target.closest('[data-hot-kw]');
      if (chip && input) {
        var kw = chip.getAttribute('data-hot-kw');
        input.value = kw;
        input.focus();
        saveRecent(kw);
        search(kw);
      }
      if (e.target.closest('#clearRecentSearch')) {
        try { localStorage.removeItem(RECENT_KEY); } catch (err) {}
        renderRecents();
      }
      var hitLink = e.target.closest('.search-item');
      if (hitLink && input && input.value.trim()) saveRecent(input.value);
    });
  }
  if (input) {
    var timer = null;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      var v = input.value;
      timer = setTimeout(function () { search(v); }, 90);
    });
    input.addEventListener('keydown', function (e) {
      var items = $$('.search-item', resultsBox);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        activeIndex = e.key === 'ArrowDown'
          ? Math.min(activeIndex + 1, items.length - 1)
          : Math.max(activeIndex - 1, 0);
        items.forEach(function (el, i) { el.classList.toggle('is-active', i === activeIndex); });
        if (items[activeIndex]) items[activeIndex].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        if (input.value.trim()) saveRecent(input.value);
        if (activeIndex > -1 && items[activeIndex]) {
          window.location.href = items[activeIndex].getAttribute('href');
        }
      }
    });
  }

  /* 支持 JSON-LD SearchAction: /?q=keyword */
  try {
    var qs = new URLSearchParams(window.location.search).get('q');
    if (qs && qs.trim()) openSearch(qs.trim());
  } catch (e) {}

  /* ------------------------- 顶部阅读进度条 + 目录阅读百分比 ------------------------- */
  var bar = $('#progressBar');
  var article = $('#postContent');
  var tocPct = $('#tocPct');
  var tocMiniBar = $('#tocMiniBar');
  if ((bar || tocPct || tocMiniBar) && article) {
    var updateProgress = function () {
      var rect = article.getBoundingClientRect();
      var total = rect.height - window.innerHeight * 0.4;
      var scrolled = Math.min(Math.max(-rect.top + window.innerHeight * 0.4, 0), Math.max(total, 1));
      var ratio = Math.min(Math.max(scrolled / Math.max(total, 1), 0), 1);
      if (bar) bar.style.width = (ratio * 100).toFixed(2) + '%';
      if (tocMiniBar) tocMiniBar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
      if (tocPct) tocPct.textContent = Math.round(ratio * 100) + '%';
    };
    updateProgress();
    window.addEventListener('scroll', updateProgress, { passive: true });
    window.addEventListener('resize', updateProgress);
  }

  /* ------------------------- 自动生成目录 + 液态玻璃滑动高亮指示条 ------------------------- */
  var tocList = $('#tocList');
  var tocIndicator = $('#tocIndicator');
  if (tocList && article) {
    var heads = $$('h2, h3', article);
    if (!heads.length) {
      var tocBox = $('#toc');
      if (tocBox) tocBox.style.display = 'none';
    } else {
      heads.forEach(function (h, i) {
        if (!h.id) h.id = 'sec-' + i;
        var a = document.createElement('a');
        a.href = '#' + h.id;
        a.textContent = h.textContent.replace(/^#+\s*/, '').trim();
        if (h.tagName === 'H3') a.className = 'toc-h3';
        a.addEventListener('click', function (e) {
          e.preventDefault();
          var top = h.getBoundingClientRect().top + window.pageYOffset - 78;
          window.scrollTo({ top: top, behavior: reduceMotion ? 'auto' : 'smooth' });
          history.replaceState(null, '', '#' + h.id);
        });
        tocList.appendChild(a);
      });

      var links = $$('a', tocList);
      var spy = function () {
        var current = 0;
        heads.forEach(function (h, i) {
          if (h.getBoundingClientRect().top < 124) current = i;
        });
        links.forEach(function (a, i) { a.classList.toggle('active', i === current); });
        if (tocIndicator && links[current]) {
          var activeLink = links[current];
          tocIndicator.style.opacity = '1';
          tocIndicator.style.height = Math.max(18, activeLink.offsetHeight - 6) + 'px';
          tocIndicator.style.transform = 'translate3d(0,' + (activeLink.offsetTop + 3) + 'px,0)';
        }
      };
      spy();
      window.addEventListener('scroll', spy, { passive: true });
      window.addEventListener('resize', spy);
    }
  }

  /* ------------------------- 统一代码块增强（macOS 暗黑玻璃窗 + 精准单倍行距行号 + 原文复制 + 折叠） ------------------------- */
  var LANG_MAP = {
    plaintext: 'Text', text: 'Text', txt: 'Text',
    python: 'Python', py: 'Python',
    c: 'C', h: 'C', cpp: 'C++', cxx: 'C++',
    csharp: 'C#', cs: 'C#',
    java: 'Java',
    sql: 'SQL', mysql: 'MySQL',
    bash: 'Shell', sh: 'Shell', shell: 'Shell', zsh: 'Shell', console: 'Shell', powershell: 'PowerShell', ps1: 'PowerShell',
    js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript',
    json: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', ini: 'INI', xml: 'XML',
    html: 'HTML', css: 'CSS', scss: 'SCSS',
    markdown: 'Markdown', md: 'Markdown',
    dockerfile: 'Dockerfile', nginx: 'Nginx', makefile: 'Makefile', cmake: 'CMake', diff: 'Diff', http: 'HTTP'
  };

  function splitHtmlLinesSafely(html) {
    var rawLines = html.split('\n');
    while (rawLines.length && rawLines[rawLines.length - 1].replace(/<[^>]+>/g, '').trim() === '') {
      rawLines.pop();
    }
    var openStack = [];
    return rawLines.map(function (line) {
      var prefix = openStack.join('');
      var tagRe = /<(\/?)span\b([^>]*)>/gi;
      var m;
      while ((m = tagRe.exec(line)) !== null) {
        if (m[1] === '/') openStack.pop();
        else openStack.push('<span' + m[2] + '>');
      }
      var suffix = '';
      for (var i = 0; i < openStack.length; i++) suffix += '</span>';
      var content = prefix + line + suffix;
      var visible = content.replace(/<[^>]+>/g, '');
      return '<span class="cl">' + (visible.length ? content : '&nbsp;') + '</span>';
    });
  }

  function copyPlainText(text, onOk) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(onOk).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
    function fallbackCopy() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); onOk(); } catch (e) {}
      document.body.removeChild(ta);
    }
  }

  if (article) {
    /* 1. 响应式表格包装 */
    $$('table', article).forEach(function (tbl) {
      if (tbl.parentElement && tbl.parentElement.classList.contains('table-scroll')) return;
      var wrap = document.createElement('div');
      wrap.className = 'table-scroll';
      tbl.parentNode.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
    });

    /* 2. 图片懒加载与液态玻璃灯箱 */
    var articleImgs = $$('img', article);
    articleImgs.forEach(function (img, idx) {
      if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
      if (!img.getAttribute('decoding')) img.setAttribute('decoding', 'async');
      img.addEventListener('click', function () { openLightboxAt(articleImgs, idx); });
    });

    /* 3. 代码块统一增强 */
    $$('pre code', article).forEach(function (code) {
      var pre = code.parentElement;
      if (!pre || pre.dataset.codeEnhanced === '1') return;
      pre.dataset.codeEnhanced = '1';

      var rawCode = code.textContent.replace(/\n+$/, '');
      var shell = pre.closest('div.highlighter-rouge');
      var highlightBox = (pre.parentElement && pre.parentElement.classList.contains('highlight'))
        ? pre.parentElement
        : pre;

      if (!shell) {
        shell = document.createElement('div');
        shell.className = 'language-plaintext highlighter-rouge';
        highlightBox = document.createElement('div');
        highlightBox.className = 'highlight';
        pre.parentNode.insertBefore(shell, pre);
        shell.appendChild(highlightBox);
        highlightBox.appendChild(pre);
      }

      var langMatch = (shell.className || '').match(/language-([\w+#-]+)/i);
      var rawLang = langMatch ? langMatch[1].toLowerCase() : 'text';
      var langLabel = LANG_MAP[rawLang] || rawLang.toUpperCase();

      var head = document.createElement('div');
      head.className = 'code-head';
      var left = document.createElement('span');
      left.className = 'code-head-left';
      left.innerHTML = '<span class="code-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
      var langSpan = document.createElement('span');
      langSpan.className = 'code-lang';
      langSpan.textContent = langLabel;
      left.appendChild(langSpan);

      var copyBtn = document.createElement('button');
      copyBtn.className = 'copy-btn';
      copyBtn.type = 'button';
      copyBtn.textContent = '复制代码';
      copyBtn.addEventListener('click', function () {
        copyPlainText(rawCode, function () {
          copyBtn.textContent = '已复制';
          copyBtn.classList.add('is-copied');
          setTimeout(function () {
            copyBtn.textContent = '复制代码';
            copyBtn.classList.remove('is-copied');
          }, 1600);
        });
      });

      head.appendChild(left);
      head.appendChild(copyBtn);
      highlightBox.parentNode.insertBefore(head, highlightBox);

      var html = code.innerHTML;
      var lineCount = 1;
      if (html.indexOf('\n') > -1) {
        var wrapped = splitHtmlLinesSafely(html);
        lineCount = wrapped.length;
        code.innerHTML = wrapped.join('');
        highlightBox.classList.add('has-lines');
      }

      if (lineCount > 32) {
        highlightBox.classList.add('is-collapsed');
        var toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'code-toggle';
        toggle.textContent = '展开全部 ' + lineCount + ' 行';
        toggle.addEventListener('click', function () {
          var collapsed = highlightBox.classList.toggle('is-collapsed');
          toggle.textContent = collapsed ? '展开全部 ' + lineCount + ' 行' : '收起代码';
        });
        shell.appendChild(toggle);
      }
    });
  }

  /* ------------------------- 液态玻璃文章图片灯箱（缩放/轮播/说明/快捷键） ------------------------- */
  var lightbox = $('#lightbox');
  var lbImg = $('#lbImg');
  var lbCounter = $('#lbCounter');
  var lbZoomPct = $('#lbZoomPct');
  var lbCaption = $('#lbCaption');
  var lbPrev = $('#lbPrev');
  var lbNext = $('#lbNext');
  var lbList = [];
  var lbIdx = 0;
  var lbScale = 1;

  function renderLightbox() {
    if (!lightbox || !lbImg || !lbList.length) return;
    var item = lbList[lbIdx];
    lbImg.src = item.currentSrc || item.src;
    lbImg.alt = item.alt || '';
    lbScale = 1;
    applyLbZoom();
    if (lbCounter) lbCounter.textContent = (lbIdx + 1) + ' / ' + lbList.length;
    if (lbCaption) {
      var cap = (item.alt || '').trim();
      lbCaption.textContent = cap;
      lbCaption.hidden = !cap;
    }
    if (lbPrev) lbPrev.hidden = lbList.length <= 1;
    if (lbNext) lbNext.hidden = lbList.length <= 1;
  }

  function applyLbZoom() {
    lbScale = Math.min(3, Math.max(0.6, lbScale));
    if (lbImg) lbImg.style.transform = 'scale(' + lbScale.toFixed(2) + ')';
    if (lbZoomPct) lbZoomPct.textContent = Math.round(lbScale * 100) + '%';
  }

  function openLightboxAt(list, idx) {
    if (!lightbox || !lbImg || !list.length) return;
    lbList = list;
    lbIdx = idx;
    renderLightbox();
    lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    document.body.style.overflow = '';
  }

  if (lightbox) {
    lightbox.addEventListener('click', function (e) {
      if (e.target === lightbox || e.target === $('#lbStage')) closeLightbox();
    });
    var lbClose = $('#lbClose');
    var lbZoomIn = $('#lbZoomIn');
    var lbZoomOut = $('#lbZoomOut');
    var lbReset = $('#lbReset');
    if (lbClose) lbClose.addEventListener('click', closeLightbox);
    if (lbZoomIn) lbZoomIn.addEventListener('click', function () { lbScale += 0.25; applyLbZoom(); });
    if (lbZoomOut) lbZoomOut.addEventListener('click', function () { lbScale -= 0.25; applyLbZoom(); });
    if (lbReset) lbReset.addEventListener('click', function () { lbScale = 1; applyLbZoom(); });
    if (lbPrev) lbPrev.addEventListener('click', function () { lbIdx = (lbIdx - 1 + lbList.length) % lbList.length; renderLightbox(); });
    if (lbNext) lbNext.addEventListener('click', function () { lbIdx = (lbIdx + 1) % lbList.length; renderLightbox(); });
    lightbox.addEventListener('wheel', function (e) {
      if (lightbox.hidden) return;
      e.preventDefault();
      lbScale += e.deltaY < 0 ? 0.18 : -0.18;
      applyLbZoom();
    }, { passive: false });
  }

  /* ------------------------- 全局快捷键 ------------------------- */
  document.addEventListener('keydown', function (e) {
    var tag = (document.activeElement && document.activeElement.tagName) || '';
    var typing = tag === 'INPUT' || tag === 'TEXTAREA';
    if (e.key === '/' && !typing) { e.preventDefault(); openSearch(); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
    if (lightbox && !lightbox.hidden) {
      if (e.key === 'ArrowLeft' && lbList.length > 1) { lbIdx = (lbIdx - 1 + lbList.length) % lbList.length; renderLightbox(); }
      else if (e.key === 'ArrowRight' && lbList.length > 1) { lbIdx = (lbIdx + 1) % lbList.length; renderLightbox(); }
      else if (e.key === '+' || e.key === '=') { lbScale += 0.25; applyLbZoom(); }
      else if (e.key === '-') { lbScale -= 0.25; applyLbZoom(); }
    }
    if (e.key === 'Escape') {
      closeSearch();
      closeLightbox();
    }
  });

  /* ------------------------- 项目页：同步 GitHub Star 数 ------------------------- */
  var starNodes = $$('[data-repo]');
  if (starNodes.length) {
    var cacheKey = 'gh-repos-v1';
    var renderStars = function (repoMap) {
      starNodes.forEach(function (card) {
        var repo = card.getAttribute('data-repo');
        var info = repoMap[repo.toLowerCase()];
        var el = card.querySelector('[data-stars]');
        if (info && el) el.textContent = info.stars;
      });
    };

    try {
      var saved = sessionStorage.getItem(cacheKey);
      if (saved) renderStars(JSON.parse(saved));
      else throw new Error('no cache');
    } catch (e) {
      fetch('https://api.github.com/users/sakurajh/repos?per_page=100&sort=updated')
        .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
        .then(function (list) {
          var map = {};
          list.forEach(function (r) {
            map[r.name.toLowerCase()] = { stars: r.stargazers_count, updated: r.pushed_at };
          });
          try { sessionStorage.setItem(cacheKey, JSON.stringify(map)); } catch (err) {}
          renderStars(map);
        })
        .catch(function () {});
    }
  }
})();
