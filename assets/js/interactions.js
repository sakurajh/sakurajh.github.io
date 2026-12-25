/*!
 * 赵华的个人博客 · Apple / Xiaomi / Huawei 60fps 动态编排引擎
 * 1) Lerp 平滑滚动编排（Hero 3D 展开 + 240vh 吸顶 Keynote 芯片剧场 + 2-Up 硬件视差 + 顶栏进度条）
 * 2) 华为式自适应导航（跨越纯黑剧场自动切换深色玻璃）
 * 3) Keynote 60fps 光学极光圆环画布
 * 4) Hero 指针 3D 轨道视差 & 2-Up 硬件微倾斜
 * 5) Apple「先刷重点」实时进度条填充轮播
 * 6) 安全入场编排 / 项目筛选 / Giscus / 分享 / 字号 / 移动目录 / 阅读记忆 / 复制 / 锚点
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /* ============ 1. 统一 Lerp 60fps 滚动编排引擎 ============ */
  var header = document.getElementById('siteHeader');
  var scrollBar = document.getElementById('siteScrollBar');
  var heroStage = document.getElementById('heroStage');
  var heroCopy = document.getElementById('heroCopy');
  var stageFan = document.getElementById('stageFan');
  var stageMacbook = document.getElementById('stageMacbook');
  var fanMidL = document.querySelector('[data-fan="mid-left"]');
  var fanFarL = document.querySelector('[data-fan="far-left"]');
  var fanMidR = document.querySelector('[data-fan="mid-right"]');
  var fanFarR = document.querySelector('[data-fan="far-right"]');

  var keynoteTrack = document.getElementById('keynoteTrack');
  var keynoteChip = document.getElementById('keynoteChip');
  var keynoteSheen = document.getElementById('keynoteSheen');
  var keynoteProg = document.getElementById('keynoteProgress');
  var keynotePhase = document.getElementById('keynotePhase');
  var keynoteLits = Array.prototype.slice.call(document.querySelectorAll('#keynoteTrack [data-lit]'));
  var keynotePins = Array.prototype.slice.call(document.querySelectorAll('#keynoteTrack [data-pin]'));
  var darkBands = Array.prototype.slice.call(document.querySelectorAll('[data-nav-dark]'));
  var parallaxMedia = Array.prototype.slice.call(document.querySelectorAll('[data-parallax-media]'));
  var curtainStages = Array.prototype.slice.call(document.querySelectorAll('[data-curtain]'));

  /* Apple iphone-air 底部悬浮变形章节胶囊 */
  var floatingDock = document.getElementById('floatingDock');
  var dockLabel = document.getElementById('dockLabel');
  var dockToggle = document.getElementById('dockToggle');
  var dockPopover = document.getElementById('dockPopover');
  var dockSections = Array.prototype.slice.call(document.querySelectorAll('[data-dock-chapter]'));
  var dockLinks = dockPopover ? Array.prototype.slice.call(dockPopover.querySelectorAll('[data-dock-target]')) : [];
  var activeChapter = '';
  var morphTimer = null;

  if (floatingDock && dockToggle && dockPopover) {
    var closeDockPopover = function () {
      dockPopover.hidden = true;
      dockToggle.setAttribute('aria-expanded', 'false');
    };
    dockToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = dockPopover.hidden;
      dockPopover.hidden = !open;
      dockToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    dockPopover.addEventListener('click', function (e) {
      if (e.target.closest('a')) closeDockPopover();
    });
    document.addEventListener('click', function (e) {
      if (!dockPopover.hidden && !floatingDock.contains(e.target)) closeDockPopover();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !dockPopover.hidden) closeDockPopover();
    });
  }

  /* 指针 3D 轨道状态（仅精细指针桌面端） */
  var ptrX = 0, ptrY = 0, curPtrX = 0, curPtrY = 0;
  if (heroStage && finePointer && !reduceMotion) {
    heroStage.addEventListener('pointermove', function (e) {
      var r = heroStage.getBoundingClientRect();
      ptrX = clamp((e.clientX - r.left) / Math.max(r.width, 1) - 0.5, -0.5, 0.5);
      ptrY = clamp((e.clientY - r.top) / Math.max(r.height, 1) - 0.5, -0.5, 0.5);
    }, { passive: true });
    heroStage.addEventListener('pointerleave', function () {
      ptrX = 0; ptrY = 0;
    });
  }

  /* MacBook 代码预览轻动态微打字循环（开屏即鲜活） */
  var liveCodeEl = document.getElementById('liveCodeLine');
  if (liveCodeEl && !reduceMotion) {
    var snippets = [
      '    return await skill_router.resolve(req)',
      '    return {"skills": load_manifests(root)}',
      '    HAL_ADC_Start_DMA(&hadc1, buf, 256);'
    ];
    var sIdx = 0, cIdx = snippets[0].length, dir = -1, pauseTicks = 36;
    setInterval(function () {
      if (document.hidden || window.scrollY > 900) return;
      if (pauseTicks > 0) { pauseTicks--; return; }
      var target = snippets[sIdx];
      cIdx += dir;
      if (cIdx <= 12) {
        sIdx = (sIdx + 1) % snippets.length;
        dir = 1;
      } else if (cIdx >= target.length) {
        cIdx = target.length;
        dir = -1;
        pauseTicks = 42;
      }
      liveCodeEl.textContent = snippets[sIdx].slice(0, cIdx);
    }, 65);
  }

  /* Keynote 60fps 光学极光圆环画布 */
  var kCanvas = document.getElementById('keynoteCanvas');
  var kCtx = kCanvas ? kCanvas.getContext('2d') : null;
  var kW = 0, kH = 0, kDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  var kVisible = true;
  var kT0 = performance.now();

  var resizeKeynoteCanvas = function () {
    if (!kCanvas || !kCanvas.parentElement) return;
    var r = kCanvas.parentElement.getBoundingClientRect();
    kW = Math.max(1, Math.round(r.width));
    kH = Math.max(1, Math.round(r.height));
    kCanvas.width = Math.round(kW * kDpr);
    kCanvas.height = Math.round(kH * kDpr);
  };

  if (kCanvas && kCtx) {
    resizeKeynoteCanvas();
    window.addEventListener('resize', resizeKeynoteCanvas);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        kVisible = entries[0].isIntersecting;
      }, { threshold: 0.01 }).observe(kCanvas);
    }
  }

  var drawKeynoteCanvas = function (now, kp) {
    if (!kCtx || !kW || !kH) return;
    var sec = (now - kT0) * 0.00045;
    kCtx.setTransform(kDpr, 0, 0, kDpr, 0, 0);
    kCtx.clearRect(0, 0, kW, kH);

    var cx = kW * 0.5;
    var cy = kH * (0.68 - kp * 0.08);
    var maxR = Math.max(kW, kH) * (0.34 + kp * 0.14);

    /* 柔和宝石蓝影棚背光 */
    var glow = kCtx.createRadialGradient(cx, cy, 0, cx, cy, maxR);
    glow.addColorStop(0, 'rgba(41, 151, 255, ' + (0.20 + kp * 0.14).toFixed(3) + ')');
    glow.addColorStop(0.45, 'rgba(56, 189, 248, ' + (0.08 + kp * 0.06).toFixed(3) + ')');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    kCtx.fillStyle = glow;
    kCtx.fillRect(0, 0, kW, kH);

    /* 精密同心光学校准环（随时间与滚动旋转扩张） */
    kCtx.save();
    kCtx.translate(cx, cy);
    kCtx.rotate(sec * 0.35 + kp * 1.1);
    for (var i = 0; i < 3; i++) {
      var rx = (160 + i * 96) * (0.88 + kp * 0.28);
      var ry = rx * 0.42;
      kCtx.beginPath();
      kCtx.ellipse(0, 0, rx, ry, i * 0.35, 0, Math.PI * 2);
      kCtx.strokeStyle = i === 1
        ? 'rgba(56, 189, 248, ' + (0.14 + kp * 0.12).toFixed(3) + ')'
        : 'rgba(255, 255, 255, ' + (0.06 + kp * 0.06).toFixed(3) + ')';
      kCtx.lineWidth = 1;
      kCtx.stroke();
    }
    kCtx.restore();
  };

  /* 滚动平滑状态 */
  var targetY = window.scrollY;
  var curY = targetY;
  var keynoteP = 0;
  var fanIntroDone = false;
  setTimeout(function () { fanIntroDone = true; }, 1250);

  window.addEventListener('scroll', function () {
    targetY = window.scrollY;
  }, { passive: true });

  var applyMotionFrame = function (now) {
    /* 1) 自适应导航栏：跨越纯黑剧场自动切换深色玻璃（不受 reduced-motion 限制，纯状态切换） */
    var overDark = false;
    var dockOverDark = false;
    var vhNow = window.innerHeight || 900;
    if (darkBands.length) {
      for (var d = 0; d < darkBands.length; d++) {
        var dr = darkBands[d].getBoundingClientRect();
        if (dr.top <= 48 && dr.bottom >= 24) overDark = true;
        if (dr.top <= vhNow - 44 && dr.bottom >= vhNow - 24) dockOverDark = true;
      }
      if (header) header.classList.toggle('is-over-dark', overDark);
    }

    /* 1.5) Apple iphone-air 底部悬浮液态玻璃章节胶囊 */
    if (floatingDock && dockSections.length) {
      var dockShow = window.scrollY > 420;
      floatingDock.classList.toggle('is-visible', dockShow);
      floatingDock.setAttribute('aria-hidden', dockShow ? 'false' : 'true');
      floatingDock.classList.toggle('is-dark', dockOverDark);
      if (!dockShow && dockPopover && !dockPopover.hidden) {
        dockPopover.hidden = true;
        if (dockToggle) dockToggle.setAttribute('aria-expanded', 'false');
      }

      var chosen = dockSections[0].getAttribute('data-dock-chapter') || '';
      var anchorY = vhNow * 0.42;
      for (var si = 0; si < dockSections.length; si++) {
        if (dockSections[si].getBoundingClientRect().top <= anchorY) {
          chosen = dockSections[si].getAttribute('data-dock-chapter') || chosen;
        }
      }
      if (chosen && chosen !== activeChapter) {
        activeChapter = chosen;
        if (dockLabel) {
          if (reduceMotion) {
            dockLabel.textContent = chosen;
          } else {
            dockLabel.classList.add('is-morphing');
            clearTimeout(morphTimer);
            morphTimer = setTimeout(function () {
              dockLabel.textContent = activeChapter;
              dockLabel.classList.remove('is-morphing');
            }, 130);
          }
        }
        for (var dl = 0; dl < dockLinks.length; dl++) {
          dockLinks[dl].classList.toggle('is-current', dockLinks[dl].getAttribute('data-dock-target') === chosen);
        }
      }
    }

    /* 2) 顶栏细滚动进度条（文章页优先使用专属阅读进度条 #progressBar） */
    if (scrollBar) {
      if (document.getElementById('progressBar')) {
        scrollBar.style.display = 'none';
      } else {
        var maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        scrollBar.style.transform = 'scaleX(' + clamp(window.scrollY / maxScroll, 0, 1).toFixed(4) + ')';
      }
    }

    if (reduceMotion) return;

    curY = lerp(curY, targetY, 0.13);
    if (Math.abs(targetY - curY) < 0.25) curY = targetY;
    curPtrX = lerp(curPtrX, ptrX, 0.08);
    curPtrY = lerp(curPtrY, ptrY, 0.08);

    /* 3) Hero 一镜到底 3D 扇形展开 + 指针轨道视差 */
    if (heroStage && curY < 960) {
      var hp = clamp(curY / 580, 0, 1);
      if (heroCopy && (curY > 2 || heroCopy.style.transform)) {
        heroCopy.style.transform = 'translate3d(0,' + (-56 * hp).toFixed(2) + 'px,0)';
        heroCopy.style.opacity = String((1 - hp * 0.85).toFixed(3));
      }
      if (stageFan) {
        var orbitRx = (-curPtrY * 6).toFixed(2);
        var orbitRy = (curPtrX * 8).toFixed(2);
        stageFan.style.transform = 'rotateX(' + orbitRx + 'deg) rotateY(' + orbitRy + 'deg)';
      }
      if (stageMacbook && (curY > 2 || fanIntroDone)) {
        if (curY > 2 && !fanIntroDone) stageMacbook.style.animation = 'none';
        var mbScale = 1 + hp * 0.09;
        var mbY = -12 * hp;
        stageMacbook.style.transform = 'translate3d(0,' + mbY.toFixed(2) + 'px,0) scale(' + mbScale.toFixed(4) + ')';
      }
      if (fanIntroDone || curY > 2) {
        if (curY > 2 && !fanIntroDone) {
          if (fanMidL) fanMidL.style.animation = 'none';
          if (fanFarL) fanFarL.style.animation = 'none';
          if (fanMidR) fanMidR.style.animation = 'none';
          if (fanFarR) fanFarR.style.animation = 'none';
        }
        if (fanMidL) fanMidL.style.transform = 'translate3d(' + (-48 * hp).toFixed(1) + 'px,' + (10 - 16 * hp).toFixed(1) + 'px,0) rotateY(' + (22 + 10 * hp).toFixed(1) + 'deg) scale(' + (0.94 + 0.03 * hp).toFixed(3) + ')';
        if (fanFarL) fanFarL.style.transform = 'translate3d(' + (-86 * hp).toFixed(1) + 'px,' + (22 - 20 * hp).toFixed(1) + 'px,0) rotateY(' + (30 + 12 * hp).toFixed(1) + 'deg) scale(' + (0.84 + 0.04 * hp).toFixed(3) + ')';
        if (fanMidR) fanMidR.style.transform = 'translate3d(' + (48 * hp).toFixed(1) + 'px,' + (10 - 16 * hp).toFixed(1) + 'px,0) rotateY(' + (-22 - 10 * hp).toFixed(1) + 'deg) scale(' + (0.94 + 0.03 * hp).toFixed(3) + ')';
        if (fanFarR) fanFarR.style.transform = 'translate3d(' + (86 * hp).toFixed(1) + 'px,' + (22 - 20 * hp).toFixed(1) + 'px,0) rotateY(' + (-30 - 12 * hp).toFixed(1) + 'deg) scale(' + (0.84 + 0.04 * hp).toFixed(3) + ')';
      }
    }

    /* 4) 240vh 吸顶 Keynote 芯片 1:1 滚动剧场 + 逐句点亮 */
    if (keynoteTrack && window.innerWidth > 760) {
      var kr = keynoteTrack.getBoundingClientRect();
      var kRange = Math.max(1, keynoteTrack.offsetHeight - window.innerHeight);
      var rawKp = clamp(-kr.top / kRange, 0, 1);
      keynoteP = lerp(keynoteP, rawKp, 0.16);
      if (Math.abs(rawKp - keynoteP) < 0.001) keynoteP = rawKp;

      if (keynoteChip) {
        var cY = 64 - 78 * keynoteP;
        var cScale = 0.76 + 0.40 * keynoteP;
        var cRx = 18 * (1 - keynoteP);
        keynoteChip.style.transform = 'translate3d(0,' + cY.toFixed(1) + 'px,0) scale(' + cScale.toFixed(4) + ') rotateX(' + cRx.toFixed(2) + 'deg)';
      }
      if (keynoteSheen) {
        var sx = -46 + keynoteP * 92;
        keynoteSheen.style.transform = 'translate3d(' + sx.toFixed(1) + '%,0,0)';
      }
      if (keynoteProg) {
        keynoteProg.style.transform = 'scaleX(' + (0.08 + keynoteP * 0.92).toFixed(4) + ')';
      }
      if (keynotePhase) {
        keynotePhase.textContent = keynoteP < 0.34 ? '底层架构拆解' : (keynoteP < 0.72 ? '核心链路实测' : '点击深入全文');
      }

      /* Apple 标志性自左向右渐变点亮（--fill: 0% -> 100%）+ CTA 渐亮 */
      var sweepWindows = [
        [0.0, 0.30],
        [0.05, 0.56],
        [0.24, 0.78],
        [0.42, 0.80]
      ];
      for (var li = 0; li < keynoteLits.length; li++) {
        var win = sweepWindows[li] || [0.1, 0.7];
        var lit = smoothstep(win[0], win[1], keynoteP);
        var ty = (1 - lit) * 14;
        if (keynoteLits[li].classList.contains('lit-sweep')) {
          keynoteLits[li].style.setProperty('--fill', (lit * 100).toFixed(1) + '%');
          keynoteLits[li].style.transform = 'translate3d(0,' + ty.toFixed(1) + 'px,0)';
        } else {
          keynoteLits[li].style.opacity = (0.42 + 0.58 * lit).toFixed(3);
          keynoteLits[li].style.transform = 'translate3d(0,' + ty.toFixed(1) + 'px,0)';
        }
      }

      /* 3 个 Apple Silicon 架构标注针脚顺次点亮（p=0.22 / 0.50 / 0.76） */
      for (var kpIdx = 0; kpIdx < keynotePins.length; kpIdx++) {
        var pinAt = parseFloat(keynotePins[kpIdx].getAttribute('data-pin-at') || '0.3');
        keynotePins[kpIdx].classList.toggle('is-lit', keynoteP >= pinAt);
      }

      if (kVisible && !document.hidden) drawKeynoteCanvas(now, keynoteP);
    } else if (kVisible && !document.hidden) {
      drawKeynoteCanvas(now, 0.5);
    }

    /* 5) 2-Up 50/50 硬件渲染连续滚动视差 + 华为 Mate X8 帷幕展开 */
    var vh = window.innerHeight || 900;
    for (var pi = 0; pi < parallaxMedia.length; pi++) {
      var el = parallaxMedia[pi];
      var pr = el.getBoundingClientRect();
      if (pr.bottom < -120 || pr.top > vh + 120) continue;
      var vp = clamp((vh - pr.top) / (vh + pr.height), 0, 1);
      var py = 46 - 80 * vp;
      var ps = 0.90 + 0.17 * vp;
      el.style.transform = 'translate3d(0,' + py.toFixed(1) + 'px,0) scale(' + ps.toFixed(4) + ')';
    }
    for (var ci = 0; ci < curtainStages.length; ci++) {
      var cEl = curtainStages[ci];
      var cr = cEl.getBoundingClientRect();
      if (cr.bottom < -60 || cr.top > vh + 160) continue;
      var cp = smoothstep(0, 1, clamp((vh - cr.top) / (vh * 0.62), 0, 1));
      if (cp >= 0.995) {
        cEl.style.clipPath = 'inset(0% 0% 0% 0% round 0px)';
      } else {
        var iv = (3 * (1 - cp)).toFixed(2);
        var ih = (2.5 * (1 - cp)).toFixed(2);
        var rd = (28 * (1 - cp)).toFixed(1);
        cEl.style.clipPath = 'inset(' + iv + '% ' + ih + '% ' + iv + '% ' + ih + '% round ' + rd + 'px)';
      }
    }
  };

  if (kCtx) drawKeynoteCanvas(performance.now(), 0.25);
  applyMotionFrame(performance.now());

  if (!reduceMotion) {
    var mainLoop = function (now) {
      applyMotionFrame(now);
      requestAnimationFrame(mainLoop);
    };
    requestAnimationFrame(mainLoop);
  } else {
    window.addEventListener('scroll', function () { applyMotionFrame(performance.now()); }, { passive: true });
  }

  /* ============ 2. 通用液态玻璃指针跟随高光 + 2-Up & 项目卡 3D 硬件微倾斜 ============ */
  if (finePointer && !reduceMotion) {
    document.querySelectorAll('[data-glass-sheen]').forEach(function (surface) {
      var sRaf = null;
      surface.addEventListener('pointermove', function (e) {
        var cx = e.clientX, cy = e.clientY;
        if (sRaf) return;
        sRaf = requestAnimationFrame(function () {
          var r = surface.getBoundingClientRect();
          surface.style.setProperty('--mx', (cx - r.left).toFixed(1) + 'px');
          surface.style.setProperty('--my', (cy - r.top).toFixed(1) + 'px');
          sRaf = null;
        });
      }, { passive: true });
    });

    document.querySelectorAll('.promo-tile, .project-card').forEach(function (tile) {
      var img = tile.querySelector('.promo-tile-media img, .project-media img');
      if (!img) return;
      var tRaf = null;
      tile.addEventListener('pointermove', function (e) {
        var cx = e.clientX, cy = e.clientY;
        if (tRaf) return;
        tRaf = requestAnimationFrame(function () {
          var r = tile.getBoundingClientRect();
          var dx = (cx - r.left) / Math.max(r.width, 1) - 0.5;
          var dy = (cy - r.top) / Math.max(r.height, 1) - 0.5;
          img.style.transform = 'perspective(900px) translate3d(0,-8px,0) scale(1.04) rotateX(' + (-dy * 7).toFixed(2) + 'deg) rotateY(' + (dx * 8).toFixed(2) + 'deg)';
          tRaf = null;
        });
      }, { passive: true });
      tile.addEventListener('pointerleave', function () {
        img.style.transform = '';
      });
    });
  }

  /* ============ 3. 安全视口入场（零隐身陷阱） ============ */
  var revEls = document.querySelectorAll('.motion-reveal');
  if (revEls.length && !reduceMotion && 'IntersectionObserver' in window) {
    var revIo = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.remove('is-pre-enter');
          revIo.unobserve(entry.target);
        }
      });
    }, { rootMargin: '60px 0px', threshold: 0.02 });

    revEls.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.top > window.innerHeight * 0.96) {
        el.classList.add('is-pre-enter');
        revIo.observe(el);
      }
    });

    setTimeout(function () {
      revEls.forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.top < window.innerHeight * 1.2) el.classList.remove('is-pre-enter');
      });
    }, 950);
  }

  /* ============ 4. Apple「先刷重点」实时填充进度轮播 ============ */
  var hlTrack = document.getElementById('hlTrack');
  var hlDots = document.getElementById('hlDots');
  var hlPlay = document.getElementById('hlPlay');
  if (hlTrack && hlDots) {
    var slides = Array.prototype.slice.call(hlTrack.querySelectorAll('.hl-slide'));
    var dots = Array.prototype.slice.call(hlDots.querySelectorAll('.hl-dot'));
    var activeSlide = 0;
    var playing = !reduceMotion;
    var hovered = false;
    var DURATION = 5000;
    var elapsed = 0;
    var lastTick = performance.now();

    var setActiveSlide = function (idx) {
      activeSlide = idx;
      slides.forEach(function (s, i) { s.classList.toggle('is-active-slide', i === idx); });
      dots.forEach(function (d, i) {
        var on = i === idx;
        d.classList.toggle('is-active', on);
        d.setAttribute('aria-selected', on ? 'true' : 'false');
        if (!on) d.style.setProperty('--hl-p', '0');
      });
    };

    var goToSlide = function (idx) {
      var target = slides[idx];
      if (!target) return;
      var left = target.offsetLeft - (hlTrack.clientWidth - target.clientWidth) / 2;
      hlTrack.scrollTo({ left: Math.max(0, left), behavior: reduceMotion ? 'auto' : 'smooth' });
      elapsed = 0;
      setActiveSlide(idx);
    };

    dots.forEach(function (dot, i) {
      dot.addEventListener('click', function () { goToSlide(i); });
    });

    hlTrack.addEventListener('mouseenter', function () { hovered = true; });
    hlTrack.addEventListener('mouseleave', function () { hovered = false; });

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
        if (best !== activeSlide) {
          elapsed = 0;
          setActiveSlide(best);
        }
      }, 90);
    }, { passive: true });

    if (hlPlay) {
      if (!playing) {
        hlPlay.setAttribute('aria-pressed', 'true');
        hlPlay.setAttribute('aria-label', '开始自动轮播');
      }
      hlPlay.addEventListener('click', function () {
        playing = !playing;
        hlPlay.setAttribute('aria-pressed', playing ? 'false' : 'true');
        hlPlay.setAttribute('aria-label', playing ? '暂停自动轮播' : '开始自动轮播');
        lastTick = performance.now();
      });
    }

    setActiveSlide(0);
    if (!reduceMotion) {
      var carouselLoop = function (now) {
        var dt = Math.min(now - lastTick, 100);
        lastTick = now;
        if (playing && !hovered && !document.hidden) {
          elapsed += dt;
          if (elapsed >= DURATION) {
            goToSlide((activeSlide + 1) % slides.length);
          }
        }
        var activeDot = dots[activeSlide];
        if (activeDot) {
          activeDot.style.setProperty('--hl-p', clamp(elapsed / DURATION, 0.04, 1).toFixed(4));
        }
        requestAnimationFrame(carouselLoop);
      };
      requestAnimationFrame(carouselLoop);
    } else if (dots[0]) {
      dots[0].style.setProperty('--hl-p', '1');
    }
  }

  /* ============ 5. 轻提示 ============ */
  var toastEl = document.getElementById('toast');
  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 2000);
  }

  /* ============ 6. 项目页液态玻璃滑动筛选栏 + 分类/标签实时筛选 ============ */
  var filterBar = document.getElementById('filterBar');
  if (filterBar) {
    var cards = document.querySelectorAll('.project-card');
    var filterThumb = document.getElementById('filterThumb');
    var syncFilterThumb = function (btn) {
      if (!filterThumb || !btn) return;
      if (filterBar.offsetHeight > btn.offsetHeight + 18) {
        filterBar.classList.remove('has-thumb');
        filterThumb.style.opacity = '0';
        return;
      }
      filterBar.classList.add('has-thumb');
      filterThumb.style.opacity = '1';
      filterThumb.style.width = btn.offsetWidth + 'px';
      filterThumb.style.transform = 'translate3d(' + (btn.offsetLeft - 5) + 'px,0,0)';
    };
    var initActiveBtn = filterBar.querySelector('.filter-btn.is-active');
    syncFilterThumb(initActiveBtn);
    window.addEventListener('resize', function () {
      syncFilterThumb(filterBar.querySelector('.filter-btn.is-active'));
    });
    filterBar.addEventListener('click', function (e) {
      var btn = e.target.closest('.filter-btn');
      if (!btn) return;
      var key = btn.getAttribute('data-filter');
      filterBar.querySelectorAll('.filter-btn').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      syncFilterThumb(btn);
      cards.forEach(function (card) {
        var tags = (card.getAttribute('data-tags') || '').split('|');
        var show = key === 'all' || tags.indexOf(key) > -1;
        card.classList.toggle('is-hidden', !show);
      });
    });
  }

  /* 分类页 & 标签页液态玻璃即时筛选（保留 #hash 深链直达） */
  var wireGroupFilter = function (barId, pillAttr, blockAttr) {
    var bar = document.getElementById(barId);
    if (!bar) return;
    var pills = Array.prototype.slice.call(bar.querySelectorAll('[' + pillAttr + ']'));
    var blocks = Array.prototype.slice.call(document.querySelectorAll('[' + blockAttr + ']'));
    var apply = function (val) {
      pills.forEach(function (p) { p.classList.toggle('is-active', p.getAttribute(pillAttr) === val); });
      blocks.forEach(function (b) {
        var show = val === 'all' || b.getAttribute(blockAttr) === val;
        b.classList.toggle('is-hidden', !show);
        if (show) b.classList.remove('is-pre-enter');
      });
    };
    bar.addEventListener('click', function (e) {
      var pill = e.target.closest('[' + pillAttr + ']');
      if (!pill) return;
      e.preventDefault();
      var val = pill.getAttribute(pillAttr);
      apply(val);
      if (val === 'all') history.replaceState(null, '', window.location.pathname);
      else history.replaceState(null, '', '#' + val);
    });
    if (window.location.hash) {
      var hashKey = decodeURIComponent(window.location.hash.slice(1));
      var matched = pills.some(function (p) { return p.getAttribute(pillAttr) === hashKey; });
      if (matched) apply(hashKey);
    }
  };
  wireGroupFilter('catFilterBar', 'data-cat-filter', 'data-cat-key');
  wireGroupFilter('tagFilterBar', 'data-tag-filter', 'data-tag-key');

  /* ============ 7. Giscus 评论懒加载与主题同步 ============ */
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

  /* ============ 8. 分享栏 ============ */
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

  /* ============ 9. 正文字号切换 ============ */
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

  /* ============ 10. 移动端目录抽屉 ============ */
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

  /* ============ 11. 阅读位置记忆与首页进度标 ============ */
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

  /* ============ 12. 搜索面板快捷切换主题 ============ */
  document.querySelectorAll('[data-quick="theme"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var t = document.getElementById('themeBtn');
      if (t) t.click();
    });
  });

  /* ============ 13. 一键复制（邮箱 / RSS 地址） ============ */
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

  /* ============ 14. 标题锚点复制 ============ */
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
