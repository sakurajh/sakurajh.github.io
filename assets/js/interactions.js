/*!
 * 赵华的个人博客 · 旗舰动效与阅读交互脚本
 * 体积光学极光场 / 指针聚光边界 / 工作台轻 3D 视差 / 磁吸按钮 / 安全滚动编排 /
 * 项目筛选 / Giscus / 分享 / 字号 / 移动目录 / 阅读记忆 / 一键复制 / 标题锚点
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  /* ============ 1. Hero 体积光学极光与钛金光束场（60fps，DPR<=1.5，离屏自动暂停） ============ */
  var aurora = document.getElementById('heroAurora');
  var heroStage = document.getElementById('heroStage');
  if (aurora && heroStage) {
    var ctx = aurora.getContext('2d');
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    var W = 0, H = 0;
    var mouseX = 0.62, mouseY = 0.36;
    var curX = mouseX, curY = mouseY;
    var heroVisible = true;
    var t0 = performance.now();

    var resizeAurora = function () {
      var rect = heroStage.getBoundingClientRect();
      W = Math.max(1, Math.round(rect.width));
      H = Math.max(1, Math.round(rect.height));
      aurora.width = Math.round(W * dpr);
      aurora.height = Math.round(H * dpr);
    };

    var drawAurora = function (now) {
      var dark = root.getAttribute('data-theme') !== 'light';
      var sec = (now - t0) * 0.00042;
      curX += (mouseX - curX) * 0.04;
      curY += (mouseY - curY) * 0.04;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = dark ? 'screen' : 'source-over';

      var orbs = dark
        ? [
            { x: W * (0.72 + Math.sin(sec) * 0.05 + (curX - 0.5) * 0.08), y: H * (0.28 + Math.cos(sec * 0.8) * 0.06 + (curY - 0.5) * 0.06), r: Math.max(W, H) * 0.52, c0: 'rgba(41, 151, 255, 0.44)', c1: 'rgba(56, 189, 248, 0.15)' },
            { x: W * (0.22 + Math.cos(sec * 0.9) * 0.06 - (curX - 0.5) * 0.05), y: H * (0.22 + Math.sin(sec * 0.7) * 0.05), r: Math.max(W, H) * 0.44, c0: 'rgba(56, 189, 248, 0.28)', c1: 'rgba(14, 165, 233, 0.08)' },
            { x: W * (0.62 + Math.sin(sec * 0.65) * 0.06), y: H * (0.78 + Math.cos(sec * 0.75) * 0.05), r: Math.max(W, H) * 0.40, c0: 'rgba(52, 211, 153, 0.22)', c1: 'rgba(41, 151, 255, 0.05)' }
          ]
        : [
            { x: W * (0.76 + Math.sin(sec) * 0.04 + (curX - 0.5) * 0.06), y: H * (0.24 + Math.cos(sec * 0.8) * 0.05), r: Math.max(W, H) * 0.48, c0: 'rgba(0, 113, 227, 0.17)', c1: 'rgba(56, 189, 248, 0.06)' },
            { x: W * (0.22 + Math.cos(sec * 0.9) * 0.05), y: H * (0.22 + Math.sin(sec * 0.7) * 0.04), r: Math.max(W, H) * 0.42, c0: 'rgba(56, 189, 248, 0.13)', c1: 'rgba(52, 211, 153, 0.04)' },
            { x: W * (0.58 + Math.sin(sec * 0.6) * 0.04), y: H * 0.82, r: Math.max(W, H) * 0.36, c0: 'rgba(16, 185, 129, 0.09)', c1: 'rgba(0, 113, 227, 0.02)' }
          ];

      for (var i = 0; i < orbs.length; i++) {
        var o = orbs[i];
        var grad = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
        grad.addColorStop(0, o.c0);
        grad.addColorStop(0.5, o.c1);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }

      /* 柔和光学丝绸折射线 */
      ctx.globalCompositeOperation = 'source-over';
      ctx.beginPath();
      var baseY = H * 0.58;
      for (var x = 0; x <= W; x += 28) {
        var ratio = x / W;
        var y = baseY + Math.sin(ratio * 4.2 + sec * 1.4) * 32 + Math.cos(ratio * 2.1 - sec) * 18;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      var beamGrad = ctx.createLinearGradient(0, 0, W, 0);
      beamGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
      beamGrad.addColorStop(0.35, dark ? 'rgba(56, 189, 248, 0.24)' : 'rgba(0, 113, 227, 0.15)');
      beamGrad.addColorStop(0.7, dark ? 'rgba(52, 211, 153, 0.22)' : 'rgba(16, 185, 129, 0.12)');
      beamGrad.addColorStop(1, 'rgba(41, 151, 255, 0)');
      ctx.strokeStyle = beamGrad;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };

    resizeAurora();
    drawAurora(performance.now());
    window.addEventListener('resize', function () {
      resizeAurora();
      if (reduceMotion) drawAurora(performance.now());
    });

    if (finePointer && !reduceMotion) {
      heroStage.addEventListener('pointermove', function (e) {
        var r = heroStage.getBoundingClientRect();
        mouseX = (e.clientX - r.left) / Math.max(r.width, 1);
        mouseY = (e.clientY - r.top) / Math.max(r.height, 1);
      }, { passive: true });
    }

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        heroVisible = entries[0].isIntersecting;
      }, { threshold: 0.01 }).observe(heroStage);
    }

    new MutationObserver(function () {
      drawAurora(performance.now());
    }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

    if (!reduceMotion) {
      var lastFrame = 0;
      var tick = function (now) {
        if (!document.hidden && heroVisible && now - lastFrame >= 16) {
          drawAurora(now);
          lastFrame = now;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  /* ============ 2. 指针聚光边界（[data-spotlight] via rAF） ============ */
  if (finePointer && !reduceMotion) {
    document.querySelectorAll('[data-spotlight]').forEach(function (el) {
      var rafId = null;
      el.addEventListener('pointermove', function (e) {
        var cx = e.clientX, cy = e.clientY;
        if (rafId) return;
        rafId = requestAnimationFrame(function () {
          var r = el.getBoundingClientRect();
          el.style.setProperty('--mx', (cx - r.left) + 'px');
          el.style.setProperty('--my', (cy - r.top) + 'px');
          rafId = null;
        });
      }, { passive: true });
    });
  }

  /* ============ 3. Hero 工作台展柜轻微 3D 视差 ============ */
  var bench = document.getElementById('heroWorkbench');
  if (bench && finePointer && !reduceMotion) {
    var tiltRaf = null;
    bench.addEventListener('pointermove', function (e) {
      var cx = e.clientX, cy = e.clientY;
      if (tiltRaf) cancelAnimationFrame(tiltRaf);
      tiltRaf = requestAnimationFrame(function () {
        var r = bench.getBoundingClientRect();
        var px = (cx - r.left) / r.width - 0.5;
        var py = (cy - r.top) / r.height - 0.5;
        bench.style.transform = 'perspective(1100px) rotateX(' + (-py * 6).toFixed(2) + 'deg) rotateY(' + (px * 7).toFixed(2) + 'deg)';
      });
    }, { passive: true });
    bench.addEventListener('pointerleave', function () {
      bench.style.transform = '';
    });
  }

  /* ============ 4. 磁吸主按钮（克制轻位移） ============ */
  if (finePointer && !reduceMotion) {
    document.querySelectorAll('[data-magnetic]').forEach(function (btn) {
      btn.addEventListener('pointermove', function (e) {
        var r = btn.getBoundingClientRect();
        var dx = (e.clientX - r.left - r.width / 2) / (r.width / 2);
        var dy = (e.clientY - r.top - r.height / 2) / (r.height / 2);
        btn.style.transform = 'translate3d(' + (dx * 4).toFixed(1) + 'px,' + (dy * 3 - 1).toFixed(1) + 'px,0)';
      }, { passive: true });
      btn.addEventListener('pointerleave', function () {
        btn.style.transform = '';
      });
    });
  }

  /* ============ 4b. 指标数值流畅滚升动画（无动效偏好时保持原值） ============ */
  if (!reduceMotion) {
    document.querySelectorAll('[data-count]').forEach(function (el) {
      var target = parseInt(el.getAttribute('data-count'), 10);
      if (!target || target < 2) return;
      var startVal = Math.max(1, Math.round(target * 0.35));
      var startTime = performance.now();
      var dur = 680;
      var step = function (now) {
        var p = Math.min((now - startTime) / dur, 1);
        var eased = 1 - Math.pow(1 - p, 3);
        el.textContent = String(Math.round(startVal + (target - startVal) * eased));
        if (p < 1) requestAnimationFrame(step);
        else el.textContent = String(target);
      };
      requestAnimationFrame(step);
    });
  }

  /* ============ 5. 安全滚动编排（零隐身陷阱） + Hero 轻视差 ============ */
  var revealEls = document.querySelectorAll('.reveal-up');
  if (revealEls.length && !reduceMotion && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.remove('is-pre-reveal');
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: '80px 0px', threshold: 0.01 });

    revealEls.forEach(function (el) {
      var rect = el.getBoundingClientRect();
      if (rect.top > window.innerHeight * 0.98) {
        el.classList.add('is-pre-reveal');
        io.observe(el);
      }
    });

    /* 安全兜底：确保任何慢滚动或全页渲染场景下永不残留不可见区块 */
    setTimeout(function () {
      revealEls.forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.top < window.innerHeight * 1.4) el.classList.remove('is-pre-reveal');
      });
    }, 900);
  }

  if (heroStage && !reduceMotion) {
    var heroGrid = heroStage.querySelector('.hero-grid');
    if (heroGrid) {
      var pTick = false;
      window.addEventListener('scroll', function () {
        if (pTick) return;
        pTick = true;
        requestAnimationFrame(function () {
          var y = window.scrollY;
          if (y < 680) {
            var p = Math.min(y / 680, 1);
            heroGrid.style.transform = 'translate3d(0,' + (p * 18).toFixed(1) + 'px,0)';
            heroGrid.style.opacity = String((1 - p * 0.25).toFixed(3));
          } else {
            heroGrid.style.transform = '';
            heroGrid.style.opacity = '';
          }
          pTick = false;
        });
      }, { passive: true });
    }
  }

  /* ============ 6. 轻提示 ============ */
  var toastEl = document.getElementById('toast');
  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 2000);
  }

  /* ============ 7. 项目页筛选 ============ */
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

  /* ============ 8. Giscus 评论懒加载与主题同步 ============ */
  var giscusBox = document.getElementById('giscusBox');
  if (giscusBox && 'IntersectionObserver' in window) {
    var giscusTheme = function () {
      return root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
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

  /* ============ 9. 分享栏 ============ */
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

  /* ============ 10. 正文字号切换 ============ */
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

  /* ============ 11. 移动端目录抽屉 ============ */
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
              top: target.getBoundingClientRect().top + window.pageYOffset - 76,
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

  /* ============ 12. 阅读位置记忆与首页进度标 ============ */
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

  /* ============ 13. 搜索面板快捷切换主题 ============ */
  document.querySelectorAll('[data-quick="theme"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var t = document.getElementById('themeBtn');
      if (t) t.click();
    });
  });

  /* ============ 14. 一键复制（邮箱 / RSS 地址） ============ */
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

  /* ============ 15. 标题锚点复制 ============ */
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
