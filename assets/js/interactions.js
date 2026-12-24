/*!
 * 赵华的个人博客 · 交互与轮播脚本
 * Apple「先刷重点」Snap 轮播控制器 / Hero 滚动微视差 / 项目筛选 / Giscus /
 * 分享 / 字号 / 移动目录 / 阅读记忆 / 一键复制 / 标题锚点
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ============ 1. Hero 3D 陈列台轻滚动景深（一镜到底） ============ */
  var heroStage = document.getElementById('heroStage');
  var fanStage = document.getElementById('heroFanStage');
  if (heroStage && fanStage && !reduceMotion) {
    var scrollTick = false;
    window.addEventListener('scroll', function () {
      if (scrollTick) return;
      scrollTick = true;
      requestAnimationFrame(function () {
        var y = window.scrollY;
        if (y < 720) {
          var p = Math.min(Math.max(y / 720, 0), 1);
          var scale = 1 - p * 0.04;
          var ty = p * 20;
          fanStage.style.transform = 'translate3d(0,' + ty.toFixed(1) + 'px,0) scale(' + scale.toFixed(4) + ')';
        } else {
          fanStage.style.transform = '';
        }
        scrollTick = false;
      });
    }, { passive: true });
  }

  /* ============ 2. Apple「先刷重点」横向 Snap 轮播 + 底部胶囊控制器 ============ */
  var hlTrack = document.getElementById('hlTrack');
  var hlDots = document.getElementById('hlDots');
  var hlPlay = document.getElementById('hlPlay');
  if (hlTrack && hlDots) {
    var slides = Array.prototype.slice.call(hlTrack.querySelectorAll('.hl-slide'));
    var dots = Array.prototype.slice.call(hlDots.querySelectorAll('.hl-dot'));
    var activeSlide = 0;
    var playing = !reduceMotion;
    var autoTimer = null;

    var setActiveDot = function (idx) {
      activeSlide = idx;
      dots.forEach(function (d, i) {
        var on = i === idx;
        d.classList.toggle('is-active', on);
        d.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    };

    var goToSlide = function (idx) {
      var target = slides[idx];
      if (!target) return;
      var left = target.offsetLeft - (hlTrack.clientWidth - target.clientWidth) / 2;
      hlTrack.scrollTo({ left: Math.max(0, left), behavior: reduceMotion ? 'auto' : 'smooth' });
      setActiveDot(idx);
    };

    dots.forEach(function (dot, i) {
      dot.addEventListener('click', function () {
        goToSlide(i);
        resetAuto();
      });
    });

    /* 手动滑动/滚轮时同步激活圆点 */
    var syncTimer = null;
    hlTrack.addEventListener('scroll', function () {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(function () {
        var center = hlTrack.scrollLeft + hlTrack.clientWidth / 2;
        var best = 0, bestDist = Infinity;
        slides.forEach(function (s, i) {
          var dist = Math.abs((s.offsetLeft + s.clientWidth / 2) - center);
          if (dist < bestDist) { bestDist = dist; best = i; }
        });
        setActiveDot(best);
      }, 90);
    }, { passive: true });

    var startAuto = function () {
      clearInterval(autoTimer);
      if (!playing || slides.length < 2) return;
      autoTimer = setInterval(function () {
        if (document.hidden) return;
        goToSlide((activeSlide + 1) % slides.length);
      }, 5500);
    };

    var resetAuto = function () {
      clearInterval(autoTimer);
      if (playing) startAuto();
    };

    if (hlPlay) {
      if (!playing) {
        hlPlay.setAttribute('aria-pressed', 'true');
        hlPlay.setAttribute('aria-label', '开始自动轮播');
      }
      hlPlay.addEventListener('click', function () {
        playing = !playing;
        hlPlay.setAttribute('aria-pressed', playing ? 'false' : 'true');
        hlPlay.setAttribute('aria-label', playing ? '暂停自动轮播' : '开始自动轮播');
        if (playing) startAuto();
        else clearInterval(autoTimer);
      });
    }

    startAuto();
  }

  /* ============ 3. 轻提示 ============ */
  var toastEl = document.getElementById('toast');
  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 2000);
  }

  /* ============ 4. 项目页筛选 ============ */
  var filterBar = document.getElementById('filterBar');
  if (filterBar) {
    var cards = document.querySelectorAll('.project-card');
    filterBar.addEventListener('click', function (e) {
      var btn = e.target.closest('.filter-btn');
      if (!btn) return;
      var key = btn.getAttribute('data-filter');
      filterBar.querySelectorAll('.filter-btn').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      cards.forEach(function (card) {
        var tags = (card.getAttribute('data-tags') || '').split('|');
        var show = key === 'all' || tags.indexOf(key) > -1;
        card.classList.toggle('is-hidden', !show);
      });
    });
  }

  /* ============ 5. Giscus 评论懒加载与主题同步 ============ */
  var giscusBox = document.getElementById('giscusBox');
  if (giscusBox && 'IntersectionObserver' in window) {
    var giscusTheme = function () {
      return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    };
    var loadGiscus = function () {
      var s = document.createElement('script');
      s.src = 'https://giscus.app/client.js';
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.setAttribute('data-repo', giscusBox.getAttribute('data-repo'));
      s.setAttribute('data-repo-id', giscusBox.getAttribute('data-repo-id'));
      s.setAttribute('data-category', giscusBox.getAttribute('data-category'));
      s.setAttribute('data-category-id', giscusBox.getAttribute('data-category-id'));
      s.setAttribute('data-mapping', giscusBox.getAttribute('data-mapping') || 'pathname');
      s.setAttribute('data-lang', giscusBox.getAttribute('data-lang') || 'zh-CN');
      s.setAttribute('data-theme', giscusTheme());
      s.setAttribute('data-reactions-enabled', '1');
      s.setAttribute('data-input-position', 'top');
      s.setAttribute('data-loading', 'lazy');
      giscusBox.appendChild(s);
    };

    var giscusObserver = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) {
        loadGiscus();
        giscusObserver.disconnect();
      }
    }, { rootMargin: '320px' });
    giscusObserver.observe(giscusBox);

    new MutationObserver(function () {
      var iframe = document.querySelector('iframe.giscus-frame');
      if (!iframe) return;
      iframe.contentWindow.postMessage(
        { giscus: { setConfig: { theme: giscusTheme() } } },
        'https://giscus.app'
      );
    }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  }

  /* ============ 6. 分享栏 ============ */
  var shareBar = document.querySelector('.share-bar');
  if (shareBar) {
    shareBar.addEventListener('click', function (e) {
      var btn = e.target.closest('.share-btn');
      if (!btn) return;
      var kind = btn.getAttribute('data-share');
      var url = window.location.href;
      var title = document.title;

      if (kind === 'copy') {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            showToast('文章链接已复制');
          }).catch(function () {
            showToast('复制失败，请手动复制地址栏');
          });
        } else {
          showToast('请手动复制地址栏链接');
        }
      } else if (kind === 'weibo') {
        window.open('https://service.weibo.com/share/share.php?url=' + encodeURIComponent(url) +
          '&title=' + encodeURIComponent(title), '_blank', 'width=620,height=540');
      } else if (kind === 'x') {
        window.open('https://twitter.com/intent/tweet?url=' + encodeURIComponent(url) +
          '&text=' + encodeURIComponent(title), '_blank', 'width=620,height=540');
      } else if (kind === 'print') {
        window.print();
      }
    });
  }

  /* ============ 7. 正文字号切换 ============ */
  var bodyContent = document.getElementById('postContent');
  var fontCtrl = document.querySelector('.font-ctrl');
  if (bodyContent && fontCtrl) {
    var scaleMap = { '-1': '15px', '0': '16.5px', '1': '18.5px' };
    var currentScale = '0';
    try { currentScale = localStorage.getItem('fontScale') || '0'; } catch (e) {}
    if (!scaleMap[currentScale]) currentScale = '0';

    var applyScale = function (k) {
      bodyContent.style.fontSize = scaleMap[k] || '16.5px';
      fontCtrl.querySelectorAll('button').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-font') === k);
      });
    };
    applyScale(currentScale);

    fontCtrl.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      currentScale = b.getAttribute('data-font');
      try { localStorage.setItem('fontScale', currentScale); } catch (err) {}
      applyScale(currentScale);
    });
  }

  /* ============ 8. 移动端目录抽屉 ============ */
  var tocFab = document.getElementById('tocFab');
  var tocDrawer = document.getElementById('tocDrawer');
  var tocMobile = document.getElementById('tocListMobile');
  if (tocFab && tocDrawer) {
    var deskLinks = document.querySelectorAll('#tocList a');
    var closeTocDrawer = function () {
      tocDrawer.hidden = true;
      document.body.style.overflow = '';
    };
    if (deskLinks.length && tocMobile) {
      deskLinks.forEach(function (a) {
        var link = document.createElement('a');
        link.href = a.getAttribute('href');
        link.textContent = a.textContent;
        if (a.classList.contains('toc-h3')) link.className = 'toc-h3';
        link.addEventListener('click', function (ev) {
          ev.preventDefault();
          var target = document.getElementById(link.getAttribute('href').slice(1));
          if (target) {
            window.scrollTo({
              top: target.getBoundingClientRect().top + window.pageYOffset - 68,
              behavior: reduceMotion ? 'auto' : 'smooth'
            });
          }
          closeTocDrawer();
        });
        tocMobile.appendChild(link);
      });
    } else {
      tocFab.style.display = 'none';
    }

    tocFab.addEventListener('click', function () {
      tocDrawer.hidden = false;
      document.body.style.overflow = 'hidden';
    });
    var tocCloseBtn = document.getElementById('tocClose');
    if (tocCloseBtn) tocCloseBtn.addEventListener('click', closeTocDrawer);
    tocDrawer.addEventListener('click', function (e) {
      if (e.target === tocDrawer) closeTocDrawer();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !tocDrawer.hidden) closeTocDrawer();
    });
  }

  /* ============ 9. 阅读位置记忆与首页进度标 ============ */
  if (bodyContent) {
    var readKey = 'read:' + window.location.pathname;
    var savedPct = 0;
    try { savedPct = parseFloat(localStorage.getItem(readKey) || '0'); } catch (e) {}

    var resumeBar = document.getElementById('resumeBar');
    if (resumeBar && savedPct > 8 && savedPct < 92) {
      var resumeText = document.getElementById('resumeText');
      if (resumeText) resumeText.textContent = '上次读到 ' + Math.round(savedPct) + '%';
      resumeBar.hidden = false;

      var hideResume = function () { resumeBar.hidden = true; };
      var resumeGo = document.getElementById('resumeGo');
      if (resumeGo) {
        resumeGo.addEventListener('click', function () {
          var rect = bodyContent.getBoundingClientRect();
          var startTop = rect.top + window.pageYOffset;
          var targetY = startTop + bodyContent.offsetHeight * (savedPct / 100) - window.innerHeight * 0.3;
          window.scrollTo({ top: Math.max(targetY, 0), behavior: reduceMotion ? 'auto' : 'smooth' });
          hideResume();
        });
      }
      var resumeClose = document.getElementById('resumeClose');
      if (resumeClose) resumeClose.addEventListener('click', hideResume);
      setTimeout(hideResume, 14000);
    }

    var saveTimer = null;
    window.addEventListener('scroll', function () {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        var rect = bodyContent.getBoundingClientRect();
        var total = rect.height - window.innerHeight * 0.5;
        var passed = Math.max(-rect.top + window.innerHeight * 0.3, 0);
        var pct = total > 0 ? Math.min(passed / total, 1) : 1;
        try { localStorage.setItem(readKey, String(Math.round(pct * 100))); } catch (e) {}
      }, 420);
    }, { passive: true });
  }

  document.querySelectorAll('.post-row-link').forEach(function (link) {
    var href = link.getAttribute('href');
    if (!href) return;
    var v = null;
    try { v = localStorage.getItem('read:' + href); } catch (e) {}
    if (!v) return;
    var n = parseInt(v, 10);
    if (!(n > 5 && n < 95)) return;
    var dateCol = link.querySelector('.post-row-date');
    if (!dateCol) return;
    var badge = document.createElement('span');
    badge.className = 'read-badge';
    badge.textContent = '读到 ' + n + '%';
    dateCol.appendChild(badge);
  });

  /* ============ 10. 搜索面板快捷切换主题 ============ */
  document.querySelectorAll('[data-quick="theme"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var t = document.getElementById('themeBtn');
      if (t) t.click();
    });
  });

  /* ============ 11. 一键复制（邮箱 / RSS 地址） ============ */
  document.querySelectorAll('[data-copy]').forEach(function (el) {
    el.addEventListener('click', function () {
      var text = el.getAttribute('data-copy') || '';
      var ok = function () { showToast('已复制：' + text); };
      var fail = function () { showToast('复制失败，请手动复制：' + text); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(ok).catch(fail);
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); ok(); } catch (e) { fail(); }
        document.body.removeChild(ta);
      }
    });
  });

  /* ============ 12. 标题锚点复制 ============ */
  if (bodyContent) {
    bodyContent.querySelectorAll('h2[id], h3[id]').forEach(function (h) {
      if (h.querySelector('.heading-anchor')) return;
      var a = document.createElement('a');
      a.className = 'heading-anchor';
      a.href = '#' + h.id;
      a.textContent = '#';
      a.setAttribute('aria-label', '复制本节链接');
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var url = window.location.origin + window.location.pathname + '#' + h.id;
        history.replaceState(null, '', '#' + h.id);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            showToast('本节链接已复制');
          }).catch(function () {});
        }
      });
      h.appendChild(a);
    });
  }
})();
