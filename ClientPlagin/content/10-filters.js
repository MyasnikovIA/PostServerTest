// content/10-filters.js
// Фильтры: tiny image, hidden element, background image URL, math, image-like.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  NS.isTinyImage = function (w, h) {
    const ww = Number(w) || 0;
    const hh = Number(h) || 0;
    if (ww <= 0 || hh <= 0) return false;
    const mn = Math.min(ww, hh);
    const mx = Math.max(ww, hh);
    return (mn < 32 || mx < 48);
  };

  NS.getClassName = function (el) {
    if (!el) return '';
    if (typeof el.className === 'string') return el.className;
    if (el.className && typeof el.className.baseVal === 'string') return el.className.baseVal;
    return '';
  };

  NS.isElementHidden = function (el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE' ||
        tag === 'HEAD' || tag === 'META' || tag === 'LINK' || tag === 'TITLE') {
      return true;
    }
    if (el.hidden) return true;
    try {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) {
        return true;
      }
    } catch (e) {}
    return false;
  };

  NS.getBackgroundImageUrl = function (el) {
    if (!el || !window.getComputedStyle) return null;
    try {
      const bg = window.getComputedStyle(el).backgroundImage;
      if (!bg || bg === 'none') return null;
      const m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
      if (m && m[1]) return m[1];
    } catch (e) {}
    return null;
  };

  NS.isMathElement = function (el) {
    if (!el || !el.classList) return false;
    if (el.classList.contains('katex') || el.classList.contains('katex-display')) return true;
    if (el.tagName === 'MATH') return true;
    return false;
  };

  NS.isImageLikeElement = function (el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toUpperCase();
    if (tag === 'IMG' || tag === 'SVG' || tag === 'CANVAS' || tag === 'PICTURE') {
      if (tag === 'SVG' && el.closest && el.closest('.katex, math')) return false;
      return true;
    }
    const bg = NS.getBackgroundImageUrl(el);
    if (bg) {
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      if (!NS.isTinyImage(Math.round(rect.width), Math.round(rect.height))) return true;
    }
    return false;
  };

  console.info('🚀 Multi-Block + Prompts: filters loaded');
})();