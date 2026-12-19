// content/70-selection-element.js
// Режим R/К: выбор элемента → addRichFragment / addImageFragment.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  // ========== СОСТОЯНИЕ ==========
  NS.isElementSelectionMode = false;
  NS.highlightedElement = null;
  NS.originalCursor = '';
  NS.originalOutline = '';

  // ========== resolveSelectableTarget ==========
  NS.resolveSelectableTarget = function (target) {
    if (!target) return null;
    if (target.nodeType === Node.TEXT_NODE) target = target.parentElement;
    if (!target || target.nodeType !== Node.ELEMENT_NODE) return null;

    if (target.closest) {
      const katex = target.closest('.katex, .katex-display');
      if (katex) {
        if (katex.classList.contains('katex-display')) return katex;
        const block = katex.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th');
        if (block) return block;
        return katex;
      }
      const math = target.closest('math');
      if (math && !math.closest('.katex')) {
        const block = math.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th');
        if (block) return block;
        return math;
      }
    }

    if (target.closest) {
      const monaco = target.closest('.monaco-editor');
      if (monaco) return monaco;
      const viewLines = target.closest('.view-lines');
      if (viewLines) {
        const ed = viewLines.closest('.monaco-editor');
        return ed || viewLines;
      }
    }

    if (NS.isImageLikeElement(target)) return target;

    const inlineTags = ['SPAN','STRONG','EM','B','I','A','CODE','SMALL',
                        'MARK','SUB','SUP','BR','KBD','SAMP','VAR','TIME','LABEL'];
    if (inlineTags.includes(target.tagName)) {
      const block = target.closest('p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, figure, td, th');
      if (block) return block;
    }

    if (target === document.body || target === document.documentElement) {
      const main = document.querySelector('[aria-labelledby="tab-description"], article, main, [role="main"]');
      if (main) return main;
    }

    return target;
  };

  // ========== copyImageBase64ToClipboard ==========
  NS.copyImageBase64ToClipboard = function (base64) {
    try {
      if (typeof ClipboardItem === 'undefined' ||
          !navigator.clipboard || !navigator.clipboard.write) return;
      const bin = atob(base64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const blob = new Blob([arr], { type: 'image/png' });
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        .then(() => console.log('📋 Картинка скопирована в буфер обмена'))
        .catch((err) => console.warn('⚠️ Буфер обмена (картинка):', err));
    } catch (e) {
      console.warn('⚠️ ClipboardItem error:', e);
    }
  };

  // ========== captureSingleImageElement / captureImgBySrc ==========
  NS.captureSingleImageElement = function (el, callback) {
    if (!el) { callback(null); return; }
    const tag = el.tagName ? el.tagName.toUpperCase() : '';

    if (tag === 'SVG') {
      const svgInfo = NS.rasterizeSvgElementToDataUrl(el);
      if (!svgInfo) { callback(null); return; }
      NS.rasterizeSvgDataUrlToPng(svgInfo.dataUrl, svgInfo.width, svgInfo.height, callback);
      return;
    }
    if (tag === 'CANVAS') {
      try {
        const dataUrl = el.toDataURL('image/png');
        const comma = dataUrl.indexOf(',');
        const base64 = comma > 0 ? dataUrl.substring(comma + 1) : '';
        if (base64) callback({ base64: base64, width: el.width || 0, height: el.height || 0 });
        else callback(null);
      } catch (e) { callback(null); }
      return;
    }
    if (tag === 'PICTURE') {
      const innerImg = el.querySelector('img');
      if (innerImg) NS.captureSingleImageElement(innerImg, callback);
      else callback(null);
      return;
    }
    if (tag === 'IMG') {
      if (el.naturalWidth > 0) {
        NS.rasterizeImageElement(el, (res) => {
          if (res && res.base64) { callback(res); return; }
          NS.captureImgBySrc(el, callback);
        });
        return;
      }
      NS.captureImgBySrc(el, callback);
      return;
    }

    const bgUrl = NS.getBackgroundImageUrl(el);
    if (bgUrl) {
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      let absSrc = bgUrl;
      try { absSrc = new URL(bgUrl, document.baseURI).href; } catch (e) {}
      if (absSrc.startsWith('data:image/svg+xml')) {
        NS.rasterizeSvgDataUrlToPng(absSrc, rect.width, rect.height, callback);
        return;
      }
      if (absSrc.startsWith('data:image/')) {
        const comma = absSrc.indexOf(',');
        if (comma > 0) {
          callback({ base64: absSrc.substring(comma + 1),
            width: Math.round(rect.width || 0),
            height: Math.round(rect.height || 0) });
        } else callback(null);
        return;
      }
      chrome.runtime.sendMessage({ action: 'fetchImageBase64', url: absSrc }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.ok) { callback(null); return; }
        const mime = (resp.mime || '').toLowerCase();
        if (mime.includes('svg')) {
          const svgDataUrl = 'data:image/svg+xml;base64,' + resp.base64;
          NS.rasterizeSvgDataUrlToPng(svgDataUrl, rect.width, rect.height, callback);
        } else {
          callback({ base64: resp.base64,
            width: resp.width || Math.round(rect.width || 0),
            height: resp.height || Math.round(rect.height || 0) });
        }
      });
      return;
    }
    callback(null);
  };

  NS.captureImgBySrc = function (el, callback) {
    let rawSrc = el.currentSrc || el.getAttribute('src') ||
      el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || el.src || '';
    if (!rawSrc) { callback(null); return; }
    let absSrc = rawSrc;
    try { absSrc = new URL(rawSrc, document.baseURI).href; } catch (e) {}

    if (absSrc.startsWith('data:image/svg+xml')) {
      NS.rasterizeSvgDataUrlToPng(absSrc, el.naturalWidth || el.width || 800,
        el.naturalHeight || el.height || 600, callback);
      return;
    }
    if (absSrc.startsWith('data:image/')) {
      const comma = absSrc.indexOf(',');
      if (comma > 0) {
        callback({ base64: absSrc.substring(comma + 1),
          width: el.naturalWidth || el.width || 0,
          height: el.naturalHeight || el.height || 0 });
      } else callback(null);
      return;
    }
    chrome.runtime.sendMessage({ action: 'fetchImageBase64', url: absSrc }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok) { callback(null); return; }
      const mime = (resp.mime || '').toLowerCase();
      if (mime.includes('svg')) {
        const svgDataUrl = 'data:image/svg+xml;base64,' + resp.base64;
        NS.rasterizeSvgDataUrlToPng(svgDataUrl, el.naturalWidth || el.width || 800,
          el.naturalHeight || el.height || 600, callback);
      } else {
        callback({ base64: resp.base64,
          width: resp.width || el.naturalWidth || 0,
          height: resp.height || el.naturalHeight || 0 });
      }
    });
  };

  // ========== СТАРТ / СТОП РЕЖИМА ==========
  NS.startElementSelection = function () {
    if (!NS.settings.enabled) {
      console.log('ℹ️ Плагин выключен — выбор элемента недоступен.');
      return;
    }
    if (NS.isAreaSelectionMode && NS.stopAreaSelection) NS.stopAreaSelection();
    if (NS.isElementSelectionMode) { NS.stopElementSelection(); return; }

    NS.isElementSelectionMode = true;
    NS.originalCursor = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';

    document.addEventListener('mouseover', handleMouseOver, true);
    document.addEventListener('mouseout', handleMouseOut, true);
    document.addEventListener('click', handleElementClick, true);
    document.addEventListener('keydown', handleEscapeKey, true);

    console.log('🎯 Режим выбора элемента АКТИВИРОВАН');
  };

  NS.stopElementSelection = function () {
    if (!NS.isElementSelectionMode) return;
    NS.isElementSelectionMode = false;

    if (NS.highlightedElement) {
      NS.highlightedElement.style.outline = NS.originalOutline || '';
      NS.highlightedElement.style.outlineOffset = '';
      NS.highlightedElement = null;
    }
    if (document.body) document.body.style.cursor = NS.originalCursor;

    document.removeEventListener('mouseover', handleMouseOver, true);
    document.removeEventListener('mouseout', handleMouseOut, true);
    document.removeEventListener('click', handleElementClick, true);
    document.removeEventListener('keydown', handleEscapeKey, true);

    console.log('🎯 Режим выбора элемента ОТКЛЮЧЕН');
  };

  // ========== ОБРАБОТЧИКИ ==========
  function handleMouseOver(e) {
    if (!NS.isElementSelectionMode) return;
    const target = NS.resolveSelectableTarget(e.target);
    if (!target) return;

    if (NS.highlightedElement && NS.highlightedElement !== target) {
      NS.highlightedElement.style.outline = NS.originalOutline || '';
      NS.highlightedElement.style.outlineOffset = '';
    }
    NS.highlightedElement = target;
    NS.originalOutline = target.style.outline || '';
    target.style.outline = NS.isImageLikeElement(target)
      ? '3px solid #00aa44' : '3px solid #ff4444';
    target.style.outlineOffset = '2px';
  }

  function handleMouseOut(e) {
    if (!NS.isElementSelectionMode || !NS.highlightedElement) return;
    const target = NS.resolveSelectableTarget(e.target);
    if (NS.highlightedElement === target || NS.highlightedElement === e.target) {
      NS.highlightedElement.style.outline = NS.originalOutline || '';
      NS.highlightedElement.style.outlineOffset = '';
      NS.highlightedElement = null;
    }
  }

  function handleEscapeKey(event) {
    if (event.key === 'Escape' && NS.isElementSelectionMode) {
      event.preventDefault();
      event.stopPropagation();
      NS.stopElementSelection();
    }
  }

  function handleElementClick(e) {
    if (!NS.isElementSelectionMode) return;
    e.preventDefault();
    e.stopPropagation();

    const selectedElement = NS.resolveSelectableTarget(e.target);
    if (!selectedElement) { NS.stopElementSelection(); return; }

    if (NS.isImageLikeElement(selectedElement)) {
      const tag = selectedElement.tagName || 'UNKNOWN';
      NS.stopElementSelection();
      NS.captureSingleImageElement(selectedElement, (imgData) => {
        if (!imgData || !imgData.base64) {
          console.warn('❌ Не удалось получить base64 выбранной картинки');
          return;
        }
        NS.copyImageBase64ToClipboard(imgData.base64);
        const alt = (selectedElement.getAttribute &&
                     (selectedElement.getAttribute('alt') || selectedElement.getAttribute('aria-label'))) || '';
        NS.addImageFragment(imgData.base64, imgData.width, imgData.height,
          'картинка <' + tag + '>', alt);
      });
      return;
    }

    const rich = NS.convertToRichText(selectedElement);
    console.log('🎯 Выбран элемент:', selectedElement.tagName,
      'rich.text len:', rich.text.length, 'images:', rich.images.length);
    NS.addRichFragment({ text: rich.text, images: rich.images }, 'выбранный блок');
    NS.stopElementSelection();
  }

  console.info('🚀 Multi-Block + Prompts: selection-element loaded');
})();