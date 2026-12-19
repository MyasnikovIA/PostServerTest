// content/20-rasterize.js
// Растеризация картинок: <img>, <svg>, разрешение в base64 (включая fetchImageBase64).
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  NS.rasterizeImageElement = function (imgEl, callback) {
    try {
      const w = imgEl.naturalWidth  || imgEl.width;
      const h = imgEl.naturalHeight || imgEl.height;
      if (!w || !h) { callback(null); return; }
      const maxSide = 1600;
      let dw = w, dh = h;
      if (Math.max(w, h) > maxSide) {
        const scale = maxSide / Math.max(w, h);
        dw = Math.max(1, Math.round(w * scale));
        dh = Math.max(1, Math.round(h * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = dw; canvas.height = dh;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, dw, dh);
      ctx.drawImage(imgEl, 0, 0, dw, dh);
      const pngUrl = canvas.toDataURL('image/png');
      const comma = pngUrl.indexOf(',');
      if (comma > 0) callback({ base64: pngUrl.substring(comma + 1), width: dw, height: dh });
      else callback(null);
    } catch (e) { callback(null); }
  };

  NS.rasterizeSvgElementToDataUrl = function (svgElement) {
    try {
      const clone = svgElement.cloneNode(true);
      const rect = svgElement.getBoundingClientRect();
      let w = Math.round(rect.width);
      let h = Math.round(rect.height);
      if (!w || !h) {
        const vb = svgElement.getAttribute('viewBox');
        if (vb) {
          const parts = vb.trim().split(/[\s,]+/).map(Number);
          if (parts.length === 4) {
            w = w || Math.round(parts[2]);
            h = h || Math.round(parts[3]);
          }
        }
      }
      w = Math.max(1, w || 300);
      h = Math.max(1, h || 200);
      const maxSide = 1600;
      const scale = Math.min(1, maxSide / Math.max(w, h));
      const dw = Math.max(1, Math.round(w * scale));
      const dh = Math.max(1, Math.round(h * scale));

      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(dw));
      clone.setAttribute('height', String(dh));

      const xml = new XMLSerializer().serializeToString(clone);
      const svg64 = btoa(unescape(encodeURIComponent(xml)));
      return { dataUrl: 'data:image/svg+xml;base64,' + svg64, width: dw, height: dh };
    } catch (e) { return null; }
  };

  NS.rasterizeSvgDataUrlToPng = function (dataUrl, fallbackW, fallbackH, callback) {
    try {
      const img = new Image();
      img.onload = function () {
        try {
          let w = img.naturalWidth || img.width || fallbackW || 800;
          let h = img.naturalHeight || img.height || fallbackH || 600;
          const maxSide = 1600;
          let dw = w, dh = h;
          if (Math.max(w, h) > maxSide) {
            const scale = maxSide / Math.max(w, h);
            dw = Math.max(1, Math.round(w * scale));
            dh = Math.max(1, Math.round(h * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = dw; canvas.height = dh;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, dw, dh);
          ctx.drawImage(img, 0, 0, dw, dh);
          const pngUrl = canvas.toDataURL('image/png');
          const comma = pngUrl.indexOf(',');
          const base64 = comma > 0 ? pngUrl.substring(comma + 1) : '';
          if (base64) callback({ base64: base64, width: dw, height: dh });
          else callback(null);
        } catch (e) { callback(null); }
      };
      img.onerror = function () { callback(null); };
      img.src = dataUrl;
    } catch (e) { callback(null); }
  };

  NS.resolveImagesToBase64 = function (images, onDone) {
    if (!images || images.length === 0) { onDone([]); return; }

    const results = new Array(images.length);
    let remaining = images.length;
    let finished = false;

    function finish() {
      if (finished) return;
      finished = true;
      onDone(results.filter(r => r && r.base64));
    }

    const timeoutId = setTimeout(() => {
      console.warn('⚠️ resolveImagesToBase64: таймаут, возвращаем что успели');
      finish();
    }, 10000);

    function finishOne(index, item) {
      if (finished) return;
      results[index] = item;
      remaining--;
      if (remaining <= 0) {
        clearTimeout(timeoutId);
        finish();
      }
    }

    function handleItem(img, idx) {
      if (img.elem && img.elem.tagName === 'IMG' && img.elem.naturalWidth > 0) {
        NS.rasterizeImageElement(img.elem, (res) => {
          if (res && res.base64) {
            finishOne(idx, {
              id: img.id, alt: img.alt || '',
              base64: res.base64,
              width: res.width || img.width || 0,
              height: res.height || img.height || 0
            });
          } else {
            fallbackSrc(img, idx);
          }
        });
        return;
      }
      fallbackSrc(img, idx);
    }

    function fallbackSrc(img, idx) {
      const src = img.src || '';
      if (!src) { finishOne(idx, null); return; }

      if (img.svg || src.startsWith('data:image/svg+xml')) {
        NS.rasterizeSvgDataUrlToPng(src, img.width, img.height, (res) => {
          if (!res) { finishOne(idx, null); return; }
          finishOne(idx, {
            id: img.id, alt: img.alt || '',
            base64: res.base64, width: res.width, height: res.height
          });
        });
        return;
      }

      if (src.startsWith('data:image/')) {
        const comma = src.indexOf(',');
        if (comma > 0) {
          finishOne(idx, {
            id: img.id, alt: img.alt || '',
            base64: src.substring(comma + 1),
            width: img.width || 0, height: img.height || 0
          });
        } else finishOne(idx, null);
        return;
      }

      chrome.runtime.sendMessage({ action: 'fetchImageBase64', url: src }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.ok) {
          finishOne(idx, null); return;
        }
        const mime = (resp.mime || '').toLowerCase();
        if (mime.includes('svg')) {
          const svgDataUrl = 'data:image/svg+xml;base64,' + resp.base64;
          NS.rasterizeSvgDataUrlToPng(svgDataUrl, img.width, img.height, (res) => {
            if (!res) { finishOne(idx, null); return; }
            finishOne(idx, {
              id: img.id, alt: img.alt || '',
              base64: res.base64, width: res.width, height: res.height
            });
          });
          return;
        }
        finishOne(idx, {
          id: img.id, alt: img.alt || '',
          base64: resp.base64,
          width: resp.width || img.width || 0,
          height: resp.height || img.height || 0
        });
      });
    }

    images.forEach((img, idx) => handleItem(img, idx));
  };

  console.info('🚀 Multi-Block + Prompts: rasterize loaded');
})();