// content.js - Multi-Block Text Copier + Prompts (v4.1)
(function () {
  'use strict';

  const VERSION = '4.1';

  // ========== НАСТРОЙКИ ==========
  const settings = {
    serverUrl: 'http://192.168.131.111:9095',
    authorName: 'ChromeExtension',
    enabled: false
  };

  // ========== СОСТОЯНИЕ РЕЖИМОВ ==========
  let isElementSelectionMode = false;
  let highlightedElement = null;
  let originalCursor = '';
  let originalOutline = '';

  let isAreaSelectionMode = false;
  let areaOverlay = null;
  let areaRectEl = null;
  let areaDragging = false;
  let areaStartX = 0;
  let areaStartY = 0;

  // ========== STORAGE HELPERS + MUTEX ==========
  function storageGet(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (data) => resolve(data || {}));
    });
  }
  function storageSet(obj) {
    return new Promise((resolve) => {
      chrome.storage.local.set(obj, () => resolve());
    });
  }

  let fragmentsMutex = Promise.resolve();
  function withFragments(fn) {
    const next = fragmentsMutex.then(async () => {
      const data = await storageGet(['fragments']);
      const fragments = Array.isArray(data.fragments) ? data.fragments : [];
      const updated = await fn(fragments);
      await storageSet({ fragments: updated });
      return updated;
    });
    fragmentsMutex = next.catch(() => {});
    return next;
  }

  async function getFragments() {
    const data = await storageGet(['fragments']);
    return Array.isArray(data.fragments) ? data.fragments : [];
  }
  function addFragment(fragment) {
    return withFragments((fragments) => { fragments.push(fragment); return fragments; });
  }
  function removeFragment(id) {
    return withFragments((fragments) => fragments.filter(f => f.id !== id));
  }
  function clearFragments() {
    return withFragments(() => []);
  }
  function genId(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' +
           Math.random().toString(36).substr(2, 6);
  }

  function safeCopyToClipboard(text) {
    try {
      if (!text) return;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text)
          .then(() => console.log('📋 Скопировано в буфер обмена (' + text.length + ' симв.)'))
          .catch(err => console.warn('⚠️ Clipboard writeText rejected:', err));
      } else {
        console.warn('⚠️ navigator.clipboard.writeText недоступен');
      }
    } catch (e) {
      console.warn('⚠️ Clipboard error:', e);
    }
  }

  // ========== ЗАГРУЗКА НАСТРОЕК ==========
  function loadSettings(callback) {
    chrome.storage.local.get(
      { serverUrl: settings.serverUrl, authorName: settings.authorName, enabled: false },
      (data) => {
        settings.serverUrl = data.serverUrl || settings.serverUrl;
        settings.authorName = data.authorName || settings.authorName;
        settings.enabled = !!data.enabled;
        if (typeof callback === 'function') callback();
      }
    );
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;

    if (changes.enabled) {
      const wasEnabled = settings.enabled;
      settings.enabled = !!changes.enabled.newValue;
      if (!wasEnabled && settings.enabled) {
        console.log('✅ Multi-Block + Prompts: плагин ВКЛЮЧЁН');
        printHotkeys();
        updateBadge();
      } else if (wasEnabled && !settings.enabled) {
        console.log('⏹ Multi-Block + Prompts: плагин ВЫКЛЮЧЕН');
        if (isElementSelectionMode) stopElementSelection();
        if (isAreaSelectionMode) stopAreaSelection();
        removeUI();
      }
    }
    if (changes.serverUrl)    settings.serverUrl    = changes.serverUrl.newValue    || settings.serverUrl;
    if (changes.authorName)   settings.authorName   = changes.authorName.newValue   || settings.authorName;

    if (changes.fragments && settings.enabled) {
      updateBadge();
    }
  });

  function printHotkeys() {
    console.log('📌 Горячие клавиши Multi-Block + Prompts v' + VERSION + ':');
    console.log('   • Q + W  /  Й + Ц — добавить блоки в буфер');
    console.log('   • T / Е           — добавить блоки в буфер (дубль)');
    console.log('   • R / К           — выбрать элемент  (→ буфер)');
    console.log('   • S / Ы           — выделить область (скриншот → буфер)');
    console.log('   • F / А           — склеить буфер + промпт → сервер');
    console.log('   • Ctrl + Shift + Y — добавить блоки (глобальная)');
    console.log('   • Ctrl + Shift + U — склеить и отправить (глобальная)');
    console.log('   • Esc             — отменить выбор/выделение');
    console.log(`   📡 Сервер: ${settings.serverUrl}`);
    console.log(`   🏷 Имя источника: ${settings.authorName}`);
  }

  // ========== UI: БЕЙДЖ + ПАНЕЛЬ (Shadow DOM) ==========
  let uiHost = null;
  let uiShadow = null;

  function ensureUI() {
    if (uiHost) return;

    uiHost = document.createElement('div');
    uiHost.id = 'mbc-ui-host';
    uiHost.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;';
    uiShadow = uiHost.attachShadow({ mode: 'open' });
    uiShadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .badge {
          background:#3964fe;color:#fff;padding:8px 14px;border-radius:20px;
          font-family:Arial,sans-serif;font-size:13px;font-weight:600;
          box-shadow:0 2px 8px rgba(0,0,0,0.3);cursor:pointer;user-select:none;
          transition:opacity 0.15s, background 0.15s;display:inline-block;
        }
        .badge:hover { background:#2a4fd8; }
        .badge.empty { opacity:0.65; }
        .panel {
          position:absolute;bottom:44px;right:0;background:#fff;
          border:1px solid #ddd;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,0.2);
          padding:12px;font-family:Arial,sans-serif;font-size:13px;color:#333;
          min-width:280px;max-width:400px;max-height:70vh;overflow-y:auto;
          display:none;
        }
        .panel.open { display:block; }
        .panel-header {
          display:flex;justify-content:space-between;align-items:center;
          margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid #eee;
        }
        .panel-close { cursor:pointer;color:#999;font-size:18px;line-height:1;padding:0 4px; }
        .panel-close:hover { color:#333; }
        .panel-empty { padding:12px;text-align:center;color:#999;font-size:12px; }
        .frag-item {
          display:flex;align-items:center;gap:8px;padding:6px 8px;
          margin-bottom:4px;background:#f5f5f5;border-radius:4px;font-size:12px;
        }
        .frag-body { flex:1;overflow:hidden;min-width:0; }
        .frag-title { font-weight:600;color:#555; }
        .frag-meta {
          color:#888;font-size:11px;white-space:nowrap;
          overflow:hidden;text-overflow:ellipsis;
        }
        .frag-rm {
          padding:4px 8px;background:#ffebee;color:#c62828;border:none;
          border-radius:3px;cursor:pointer;font-size:11px;font-weight:600;
        }
        .frag-rm:hover { background:#ffcdd2; }
        .panel-actions { margin-top:12px;display:flex;gap:8px; }
        .btn-send {
          flex:1;padding:8px;background:#3964fe;color:#fff;border:none;
          border-radius:4px;cursor:pointer;font-size:12px;font-weight:600;
        }
        .btn-send:hover { background:#2a4fd8; }
        .btn-clear {
          padding:8px 12px;background:#ffebee;color:#c62828;
          border:1px solid #ffcdd2;border-radius:4px;cursor:pointer;font-size:12px;
          font-weight:600;
        }
        .btn-clear:hover { background:#ffcdd2; }
      </style>
      <div class="panel" id="panel">
        <div class="panel-header">
          <strong>📋 Буфер фрагментов</strong>
          <span class="panel-close" id="panelClose" title="Закрыть">×</span>
        </div>
        <div class="panel-list" id="panelList"></div>
        <div class="panel-actions">
          <button class="btn-send" id="btnSend">Отправить</button>
          <button class="btn-clear" id="btnClear">Очистить</button>
        </div>
      </div>
      <div class="badge" id="badge" title="Клик — открыть панель. Shift+клик — склеить и отправить.">
        📋 <span id="badgeCount">0</span>
      </div>
    `;

    const badge = uiShadow.querySelector('#badge');
    badge.addEventListener('click', (e) => {
      if (e.shiftKey) sendDocument();
      else togglePanel();
    });
    uiShadow.querySelector('#panelClose').addEventListener('click', closePanel);
    uiShadow.querySelector('#btnSend').addEventListener('click', () => sendDocument());
    uiShadow.querySelector('#btnClear').addEventListener('click', async () => {
      if (confirm('Очистить все фрагменты в буфере?')) await clearFragments();
    });

    document.documentElement.appendChild(uiHost);
  }

  function removeUI() {
    if (uiHost) { uiHost.remove(); uiHost = null; uiShadow = null; }
  }

  function togglePanel() {
    if (!uiShadow) return;
    const panel = uiShadow.querySelector('#panel');
    if (!panel) return;
    if (panel.classList.contains('open')) closePanel();
    else openPanel();
  }
  function openPanel() {
    if (!uiShadow) return;
    const panel = uiShadow.querySelector('#panel');
    if (panel) panel.classList.add('open');
    getFragments().then(renderPanel);
  }
  function closePanel() {
    if (!uiShadow) return;
    const panel = uiShadow.querySelector('#panel');
    if (panel) panel.classList.remove('open');
  }

  function renderPanel(fragments) {
    if (!uiShadow) return;
    const list = uiShadow.querySelector('#panelList');
    if (!list) return;

    if (!fragments.length) {
      list.innerHTML = '<div class="panel-empty">Буфер пуст</div>';
      return;
    }

    list.innerHTML = '';
    fragments.forEach((frag, idx) => {
      const item = document.createElement('div');
      item.className = 'frag-item';

      const body = document.createElement('div');
      body.className = 'frag-body';

      const title = document.createElement('div');
      title.className = 'frag-title';
      title.textContent = '#' + (idx + 1) + ' ' + (frag.sourceDesc || 'фрагмент');
      body.appendChild(title);

      const textPreview = (frag.text || '').replace(/\s+/g, ' ').trim();
      const imgCount = (frag.images || []).length;
      const metaParts = [];
      if (textPreview) {
        metaParts.push('«' + textPreview.substring(0, 40) +
          (textPreview.length > 40 ? '…' : '') + '»');
      }
      if (imgCount) metaParts.push('🖼 ' + imgCount);
      if (metaParts.length) {
        const meta = document.createElement('div');
        meta.className = 'frag-meta';
        meta.textContent = metaParts.join(' ');
        body.appendChild(meta);
      }

      item.appendChild(body);

      const rm = document.createElement('button');
      rm.className = 'frag-rm';
      rm.textContent = '✕';
      rm.title = 'Удалить этот фрагмент';
      rm.addEventListener('click', () => removeFragment(frag.id));
      item.appendChild(rm);

      list.appendChild(item);
    });
  }

  function updateBadge() {
    if (!settings.enabled) { removeUI(); return; }
    ensureUI();
    getFragments().then(fragments => {
      if (!uiShadow) return;
      const count = uiShadow.querySelector('#badgeCount');
      const badge = uiShadow.querySelector('#badge');
      if (count) count.textContent = String(fragments.length);
      if (badge) {
        if (fragments.length === 0) badge.classList.add('empty');
        else badge.classList.remove('empty');
      }
      const panel = uiShadow.querySelector('#panel');
      if (panel && panel.classList.contains('open')) renderPanel(fragments);
    });
  }

  // ========== СКЛЕЙКА ФРАГМЕНТОВ ==========
  function glueFragments(fragments) {
    const parts = [];
    const allImages = [];
    let imgCounter = 0;

    for (const frag of fragments) {
      const localMap = new Map();

      for (const img of (frag.images || [])) {
        if (!img || !img.base64) continue;
        imgCounter++;
        const newId = 'IMG_' + imgCounter;
        if (img.id) localMap.set(img.id, newId);
        allImages.push({
          id: newId,
          alt: img.alt || '',
          base64: img.base64,
          width: img.width || 0,
          height: img.height || 0
        });
      }

      let fragText = frag.text || '';
      if (localMap.size > 0) {
        for (const [oldId, newId] of localMap) {
          const escaped = oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          fragText = fragText.replace(
            new RegExp('\\]\\(' + escaped + '\\)', 'g'),
            '](' + newId + ')'
          );
        }
      }

      if (fragText.trim()) parts.push(fragText);
    }

    return {
      text: parts.join('\n\n---\n\n'),
      images: allImages
    };
  }

  // ========== ОТПРАВКА ДОКУМЕНТА ==========
  async function sendDocument() {
    if (!settings.enabled) {
      console.log('ℹ️ Плагин выключен.');
      return;
    }

    const fragments = await getFragments();
    if (fragments.length === 0) {
      console.warn('⚠️ Буфер фрагментов пуст — нечего отправлять.');
      return;
    }

    const meta = await storageGet(['activePromptId', 'prompts']);
    const prompts = Array.isArray(meta.prompts) ? meta.prompts : [];
    const activeId = meta.activePromptId || '';
    let promptText = '';
    if (activeId) {
      const found = prompts.find(p => p.id === activeId);
      if (found) promptText = found.text || '';
    }

    const glued = glueFragments(fragments);

    console.log(
      `📤 Отправка документа: ${fragments.length} фрагм., ` +
      `${glued.text.length} симв. текста, ${glued.images.length} картинок, ` +
      `промпт ${promptText.length} симв., сервер ${settings.serverUrl}`
    );

    chrome.runtime.sendMessage(
      {
        action: 'sendDocumentToServer',
        serverUrl: settings.serverUrl,
        authorName: settings.authorName,
        prompt: promptText,
        text: glued.text,
        images: glued.images
      },
      async (resp) => {
        if (chrome.runtime.lastError) {
          console.warn('⚠️ sendDocument: ' + chrome.runtime.lastError.message);
          return;
        }
        if (resp && resp.ok) {
          console.log('✅ Документ отправлен. Очищаю буфер фрагментов.');
          await clearFragments();
        } else {
          console.warn('❌ Сервер не принял документ:',
            resp && resp.error ? resp.error : 'нет ответа');
          console.log('ℹ️ Буфер фрагментов НЕ очищен — попробуйте ещё раз.');
        }
      }
    );
  }

  // ========== ДОБАВЛЕНИЕ В БУФЕР ==========
  function addTextFragment(text, sourceDesc) {
    if (!text || !text.trim()) {
      console.warn('⚠️ Нет текста для добавления');
      return;
    }
    safeCopyToClipboard(text);

    if (!settings.enabled) {
      console.log('ℹ️ Плагин выключен — фрагмент НЕ добавлен.');
      return;
    }

    const fragment = {
      id: genId('frg'),
      type: 'rich',
      text: String(text),
      images: [],
      sourceDesc: sourceDesc || 'текст',
      ts: Date.now()
    };
    addFragment(fragment).then(() => {
      console.log(`➕ [${sourceDesc}] добавлен в буфер (${fragment.text.length} симв.).`);
    });
  }

  function addRichFragment(rich, sourceDesc) {
    const hasText   = rich && rich.text   && rich.text.trim();
    const hasImages = rich && rich.images && rich.images.length > 0;
    if (!hasText && !hasImages) {
      console.warn('⚠️ Нет данных для добавления');
      return;
    }

    if (hasText) safeCopyToClipboard(rich.text);

    if (!settings.enabled) {
      console.log('ℹ️ Плагин выключен — фрагмент НЕ добавлен.');
      return;
    }

    const images = (rich.images || []).slice();
    if (images.length === 0) {
      const fragment = {
        id: genId('frg'),
        type: 'rich',
        text: rich.text || '',
        images: [],
        sourceDesc: sourceDesc || 'блок',
        ts: Date.now()
      };
      addFragment(fragment).then(() => {
        console.log(`➕ [${sourceDesc}] добавлен в буфер (${fragment.text.length} симв.).`);
      });
      return;
    }

    resolveImagesToBase64(images, (resolved) => {
      const fragment = {
        id: genId('frg'),
        type: 'rich',
        text: rich.text || '',
        images: resolved,
        sourceDesc: sourceDesc || 'блок',
        ts: Date.now()
      };
      addFragment(fragment).then(() => {
        console.log(`➕ [${sourceDesc}] добавлен в буфер ` +
          `(${fragment.text.length} симв., ${resolved.length} картинок).`);
      });
    });
  }

  function addImageFragment(base64, width, height, sourceDesc, alt) {
    if (!base64) {
      console.warn('⚠️ Нет base64 для добавления');
      return;
    }
    if (!settings.enabled) {
      console.log('ℹ️ Плагин выключен — фрагмент НЕ добавлен.');
      return;
    }
    const fragment = {
      id: genId('frg'),
      type: 'image',
      text: '',
      images: [{
        id: 'IMG_1',
        alt: alt || sourceDesc || '',
        base64: base64,
        width: width || 0,
        height: height || 0
      }],
      sourceDesc: sourceDesc || 'картинка',
      ts: Date.now()
    };
    addFragment(fragment).then(() => {
      console.log(`➕ [${sourceDesc}] добавлен в буфер ` +
        `(${width || '?'}×${height || '?'}).`);
    });
  }

  // ========== ФИЛЬТРЫ ==========
  function isTinyImage(w, h) {
    const ww = Number(w) || 0;
    const hh = Number(h) || 0;
    if (ww <= 0 || hh <= 0) return false;
    const mn = Math.min(ww, hh);
    const mx = Math.max(ww, hh);
    return (mn < 32 || mx < 48);
  }

  function getClassName(el) {
    if (!el) return '';
    if (typeof el.className === 'string') return el.className;
    if (el.className && typeof el.className.baseVal === 'string') return el.className.baseVal;
    return '';
  }

  function isElementHidden(el) {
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
  }

  function getBackgroundImageUrl(el) {
    if (!el || !window.getComputedStyle) return null;
    try {
      const bg = window.getComputedStyle(el).backgroundImage;
      if (!bg || bg === 'none') return null;
      const m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
      if (m && m[1]) return m[1];
    } catch (e) {}
    return null;
  }

  function isMathElement(el) {
    if (!el || !el.classList) return false;
    if (el.classList.contains('katex') || el.classList.contains('katex-display')) return true;
    if (el.tagName === 'MATH') return true;
    return false;
  }

  function isImageLikeElement(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toUpperCase();
    if (tag === 'IMG' || tag === 'SVG' || tag === 'CANVAS' || tag === 'PICTURE') {
      if (tag === 'SVG' && el.closest && el.closest('.katex, math')) return false;
      return true;
    }
    const bg = getBackgroundImageUrl(el);
    if (bg) {
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      if (!isTinyImage(Math.round(rect.width), Math.round(rect.height))) return true;
    }
    return false;
  }

  // ========== РАСТЕРИЗАЦИЯ КАРТИНОК ==========
  function rasterizeImageElement(imgEl, callback) {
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
  }

  function rasterizeSvgElementToDataUrl(svgElement) {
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
  }

  function rasterizeSvgDataUrlToPng(dataUrl, fallbackW, fallbackH, callback) {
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
  }

  // ========== РАЗРЕШЕНИЕ КАРТИНОК В BASE64 ==========
  function resolveImagesToBase64(images, onDone) {
    if (!images || images.length === 0) { onDone([]); return; }

    const results = new Array(images.length);
    let remaining = images.length;
    let finished = false;
    const startTime = Date.now();

    function finish() {
      if (finished) return;
      finished = true;
      onDone(results.filter(r => r && r.base64));
    }

    // Защита: если какая-то картинка зависла — не блокируем добавление фрагмента
    const timeoutId = setTimeout(() => {
      console.warn('⚠️ resolveImagesToBase64: таймаут, возвращаем то, что успели');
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
        rasterizeImageElement(img.elem, (res) => {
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
        rasterizeSvgDataUrlToPng(src, img.width, img.height, (res) => {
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
          rasterizeSvgDataUrlToPng(svgDataUrl, img.width, img.height, (res) => {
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
  }

  // ========== КОПИРОВАНИЕ ПРЕДОПРЕДЕЛЁННЫХ БЛОКОВ ==========
  function copyBlocks() {
    if (!settings.enabled) {
      console.log('ℹ️ Плагин выключен. Включите его через иконку расширения.');
      return;
    }

    const blocks = [
      { selector: '[aria-labelledby="tab-description"]', name: 'ОПИСАНИЕ' },
      { selector: '.monaco-editor, .view-lines', name: 'КОД' }
    ];

    let allText = '';
    let allImages = [];

    blocks.forEach((block) => {
      const element = document.querySelector(block.selector);
      if (element) {
        const rich = convertToRichText(element);
        if (rich.text.trim()) {
          if (allText) allText += '\n\n';
          allText += rich.text;
          if (block.name !== 'КОД' && rich.images && rich.images.length > 0) {
            allImages = allImages.concat(rich.images);
          }
        }
      }
    });

    if (allText) {
      addRichFragment({ text: allText, images: allImages }, 'предопределённые блоки');
    } else {
      console.warn('❌ Блоки не найдены на странице');
    }
  }

  // ========== MONACO / CODE BLOCKS ==========
  function isMonacoContainer(el) {
    if (!el || !el.classList) return false;
    return el.classList.contains('monaco-editor') || el.classList.contains('view-lines');
  }

  function extractMonacoCode(el) {
    if (!el) return '';
    let lines = [];

    if (el.classList && el.classList.contains('view-line')) {
      lines.push((el.textContent || '').replace(/\u00a0/g, ' '));
    } else {
      const lineEls = el.querySelectorAll('.view-line');
      if (lineEls && lineEls.length > 0) {
        lineEls.forEach(lineEl => {
          let txt = lineEl.textContent || '';
          txt = txt.replace(/\u00a0/g, ' ');
          lines.push(txt);
        });
      } else {
        const raw = (el.innerText || el.textContent || '').replace(/\u00a0/g, ' ');
        lines = raw.split('\n');
      }
    }

    let code = lines.join('\n').replace(/[ \t]+$/gm, '');
    if (!code.trim()) return '';

    let lang = '';
    const codeEl = el.querySelector ? el.querySelector('code[class*="language-"]') : null;
    if (codeEl) {
      const m = getClassName(codeEl).match(/language-([a-zA-Z0-9_+-]+)/);
      if (m) lang = m[1];
    }
    if (!lang && el.querySelectorAll) {
      const cls = getClassName(el);
      const m = cls.match(/language-([a-zA-Z0-9_+-]+)/);
      if (m) lang = m[1];
    }
    if (!lang) {
      let contextText = '';
      try {
        if (el.parentElement) contextText += ' ' + (el.parentElement.textContent || '');
        const panel = el.closest ? el.closest('div,section,main') : null;
        if (panel) contextText += ' ' + (panel.textContent || '');
      } catch (e) {}
      const m2 = contextText.match(/\b(Java|Python|C\+\+|C#|JavaScript|TypeScript|Kotlin|Go|Rust|Ruby|PHP|C)\b/i);
      if (m2) {
        const map = {
          'java':'java','python':'python','c++':'cpp','c#':'csharp',
          'javascript':'javascript','typescript':'typescript',
          'kotlin':'kotlin','go':'go','rust':'rust','ruby':'ruby','php':'php','c':'c'
        };
        lang = map[m2[1].toLowerCase()] || m2[1].toLowerCase();
      }
    }

    return '```' + lang + '\n' + code + '\n```';
  }

  function extractPreCode(el) {
    let raw = (el.textContent || '').replace(/\u00a0/g, ' ');
    raw = raw.replace(/^\n+|\n+$/g, '');
    if (!raw.trim()) return '';
    let lang = '';
    const codeEl = el.querySelector('code');
    if (codeEl) {
      const cls = getClassName(codeEl);
      const m = cls.match(/language-([a-zA-Z0-9_+-]+)/);
      if (m) lang = m[1];
    }
    return '```' + lang + '\n' + raw + '\n```';
  }

  // ========== MATH / KATEX → LATEX ==========
  function extractMathLatex(el) {
    if (!el) return '';
    let ann = null;
    try {
      ann = el.querySelector('annotation[encoding="application/x-tex"], annotation');
    } catch (e) {}
    if (ann) {
      const tex = (ann.textContent || '').trim();
      if (tex) return tex;
    }
    if (el.querySelector) {
      const mathml = el.querySelector('.katex-mathml math, math');
      if (mathml && mathml !== el) {
        const innerAnn = mathml.querySelector('annotation');
        if (innerAnn && innerAnn.textContent) return innerAnn.textContent.trim();
      }
    }
    try {
      const clone = el.cloneNode(true);
      clone.querySelectorAll('annotation').forEach(n => n.remove());
      return (clone.textContent || '').replace(/\s+/g, ' ').trim();
    } catch (e) {
      return (el.textContent || '').trim();
    }
  }

  function isDisplayMath(el, mathEl) {
    if (!el) return false;
    if (el.classList && el.classList.contains('katex-display')) return true;
    if (el.closest && el.closest('.katex-display')) return true;
    if (mathEl) {
      const disp = mathEl.getAttribute && mathEl.getAttribute('display');
      if (disp === 'block') return true;
    }
    return false;
  }

  // ========== HTML → MARKDOWN + КАРТИНКИ ==========
  function convertToRichText(rootElement) {
    const images = [];
    let imgCounter = 0;

    function addImage(src, alt, width, height, svg, elem) {
      imgCounter++;
      const id = 'IMG_' + imgCounter;
      const w = Math.round(Number(width) || 0);
      const h = Math.round(Number(height) || 0);
      images.push({
        id, src: src || '', alt: alt || '', width: w, height: h,
        svg: !!svg, elem: elem || null
      });
      const altSafe = (alt || '').replace(/[\[\]]/g, ' ');
      return '![' + altSafe + '](' + id + ')';
    }

    function processTextNode(node, inCode) {
      let text = node.nodeValue || '';
      if (!text) return '';
      if (inCode) return text;
      text = text.replace(/\u00a0/g, ' ');
      text = text.replace(/\s+/g, ' ');
      return text;
    }

    function processElement(el, inCode) {
      if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = el.tagName.toLowerCase();

      if (!inCode) {
        if (el.classList && (el.classList.contains('katex') || el.classList.contains('katex-display'))) {
          const mathEl = el.querySelector('math');
          const tex = extractMathLatex(mathEl || el);
          if (!tex) return '';
          if (isDisplayMath(el, mathEl)) return '\n\n$$\n' + tex + '\n$$\n\n';
          return '$' + tex + '$';
        }
        if (tag === 'math') {
          if (el.closest && el.closest('.katex')) return '';
          const tex = extractMathLatex(el);
          if (!tex) return '';
          if (isDisplayMath(el, el)) return '\n\n$$\n' + tex + '\n$$\n\n';
          return '$' + tex + '$';
        }
      }

      if (!inCode && isElementHidden(el)) return '';

      if (!inCode && isMonacoContainer(el)) {
        const codeMd = extractMonacoCode(el);
        if (!codeMd) return '';
        return '\n\n' + codeMd + '\n\n';
      }

      if (tag === 'source' || tag === 'track' || tag === 'wbr') return '';

      if (inCode) {
        if (tag === 'br') return '\n';
        let res = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) res += processTextNode(child, true);
          else if (child.nodeType === Node.ELEMENT_NODE) res += processElement(child, true);
        }
        return res;
      }

      if (['semantics','annotation','annotation-xml','mrow','mi','mo','mn','mtext',
           'msup','msub','mfrac','msqrt','mroot','mtable','mtr','mtd'].includes(tag)) {
        return '';
      }
      if (el.classList && (el.classList.contains('katex-mathml') || el.classList.contains('katex-html'))) {
        return '';
      }

      if (tag === 'img') {
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
        let w = el.naturalWidth || el.width || Math.round(rect.width) || 0;
        let h = el.naturalHeight || el.height || Math.round(rect.height) || 0;
        if (w === 0 && h === 0) return '';
        if (isTinyImage(w, h)) return '';

        let rawSrc = el.currentSrc || el.getAttribute('src') ||
          el.getAttribute('data-src') || el.getAttribute('data-lazy-src') ||
          el.src || '';
        if (!rawSrc) return '';
        let absSrc = rawSrc;
        try { absSrc = new URL(rawSrc, document.baseURI).href; } catch (e) {}

        const alt = (el.getAttribute('alt') || el.getAttribute('title') || '').trim();
        const isSvg = absSrc.toLowerCase().includes('.svg') || absSrc.startsWith('data:image/svg+xml');
        return '\n\n' + addImage(absSrc, alt, w, h, isSvg, el) + '\n\n';
      }

      if (tag === 'canvas') {
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
        const w = el.width || Math.round(rect.width) || 0;
        const h = el.height || Math.round(rect.height) || 0;
        if (w === 0 && h === 0) return '';
        if (isTinyImage(w, h)) return '';
        try {
          const dataUrl = el.toDataURL('image/png');
          if (!dataUrl || dataUrl === 'data:,') return '';
          return '\n\n' + addImage(dataUrl, el.getAttribute('aria-label') || 'canvas',
                                  w, h, false, el) + '\n\n';
        } catch (e) { return ''; }
      }

      if (tag === 'svg') {
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
        let w = Math.round(rect.width);
        let h = Math.round(rect.height);
        if (w === 0 || h === 0) {
          const vb = el.getAttribute('viewBox');
          if (vb) {
            const parts = vb.trim().split(/[\s,]+/).map(Number);
            if (parts.length === 4) {
              w = w || Math.round(parts[2]);
              h = h || Math.round(parts[3]);
            }
          }
        }
        if (w === 0 && h === 0) return '';
        if (isTinyImage(w, h)) return '';

        const svgInfo = rasterizeSvgElementToDataUrl(el);
        if (!svgInfo) return '';
        const alt = (el.getAttribute('aria-label') || el.getAttribute('role') || 'svg').trim();
        return '\n\n' + addImage(svgInfo.dataUrl, alt, svgInfo.width, svgInfo.height,
                                true, el) + '\n\n';
      }

      if (tag === 'picture') {
        let res = '';
        for (const child of el.childNodes) res += processElement(child, false);
        return res;
      }

      if (['div','section','figure','span','a'].includes(tag)) {
        const bgUrl = getBackgroundImageUrl(el);
        if (bgUrl) {
          const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
          const w = Math.round(rect.width || 0);
          const h = Math.round(rect.height || 0);
          const txtLen = (el.textContent || '').trim().length;
          if (!isTinyImage(w, h) && (el.children.length === 0 || txtLen < 40)) {
            let absSrc = bgUrl;
            try { absSrc = new URL(bgUrl, document.baseURI).href; } catch (e) {}
            const isSvg = absSrc.toLowerCase().includes('.svg') ||
              absSrc.startsWith('data:image/svg+xml');
            return '\n\n' + addImage(absSrc, 'background', w, h, isSvg, null) + '\n\n';
          }
        }
      }

      if (tag === 'table') {
        const rows = [];
        const trs = el.querySelectorAll('tr');
        trs.forEach((row) => {
          const cells = Array.from(row.querySelectorAll('td, th')).map((cell) => {
            let cellText = '';
            for (const child of cell.childNodes) {
              if (child.nodeType === Node.TEXT_NODE) cellText += processTextNode(child, false);
              else if (child.nodeType === Node.ELEMENT_NODE) cellText += processElement(child, false);
            }
            return cellText.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
          });
          if (cells.length > 0) rows.push('| ' + cells.join(' | ') + ' |');
        });
        if (rows.length > 0) {
          const colCount = rows[0].split('|').length - 2;
          const sep = '| ' + Array.from({ length: colCount }, () => '---').join(' | ') + ' |';
          return '\n\n' + rows[0] + '\n' + sep + '\n' + rows.slice(1).join('\n') + '\n\n';
        }
        return '';
      }

      if (/^h[1-6]$/.test(tag)) {
        const level = parseInt(tag.charAt(1), 10);
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        inner = inner.replace(/\s+/g, ' ').trim();
        if (!inner) return '';
        return '\n\n' + '#'.repeat(level) + ' ' + inner + '\n\n';
      }

      if (tag === 'p') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        inner = inner.trim();
        if (!inner) return '';
        return '\n\n' + inner + '\n\n';
      }

      if (tag === 'br') return '\n';
      if (tag === 'hr') return '\n\n---\n\n';

      if (tag === 'li') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        inner = inner.trim().replace(/\n+/g, ' ');
        if (!inner) return '';
        const isOrdered = el.parentElement && el.parentElement.tagName.toLowerCase() === 'ol';
        if (isOrdered) {
          const idx = Array.from(el.parentElement.children).indexOf(el) + 1;
          return '\n' + idx + '. ' + inner;
        }
        return '\n- ' + inner;
      }

      if (tag === 'ul' || tag === 'ol') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        return inner ? '\n' + inner + '\n\n' : '';
      }

      if (tag === 'blockquote') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        const lines = inner.trim().split('\n').map(l => l.trim()).filter(Boolean);
        if (!lines.length) return '';
        return '\n\n' + lines.map(l => '> ' + l).join('\n') + '\n\n';
      }

      if (tag === 'pre') {
        const codeMd = extractPreCode(el);
        if (!codeMd) return '';
        return '\n\n' + codeMd + '\n\n';
      }

      if (tag === 'code' && el.parentElement && el.parentElement.tagName !== 'PRE') {
        let inner = (el.textContent || '').replace(/\u00a0/g, ' ');
        if (!inner) return '';
        return '`' + inner + '`';
      }

      if (tag === 'a') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        inner = inner.trim();
        const href = el.getAttribute('href') || '';
        if (!inner) return '';
        return href ? '[' + inner + '](' + href + ')' : inner;
      }

      if (tag === 'strong' || tag === 'b') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        inner = inner.trim();
        return inner ? '**' + inner + '**' : '';
      }

      if (tag === 'em' || tag === 'i') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        inner = inner.trim();
        return inner ? '*' + inner + '*' : '';
      }

      if (tag === 'del' || tag === 's') {
        let inner = '';
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) inner += processTextNode(child, false);
          else if (child.nodeType === Node.ELEMENT_NODE) inner += processElement(child, false);
        }
        inner = inner.trim();
        return inner ? '~~' + inner + '~~' : '';
      }

      let result = '';
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) result += processTextNode(child, false);
        else if (child.nodeType === Node.ELEMENT_NODE) result += processElement(child, false);
      }

      if (['div','section','article','header','footer','nav',
           'aside','main','figure','figcaption'].includes(tag)) {
        const trimmed = result.trim();
        if (!trimmed) return '';
        return '\n\n' + trimmed + '\n\n';
      }

      return result;
    }

    if (isMonacoContainer(rootElement) ||
        (rootElement.classList && rootElement.classList.contains('view-line'))) {
      const codeMd = extractMonacoCode(rootElement);
      return { text: codeMd, images: [] };
    }

    let text = processElement(rootElement, false);
    text = cleanOutsideCodeBlocks(text);
    return { text: text, images: images };
  }

  function cleanOutsideCodeBlocks(md) {
    const lines = md.split('\n');
    const out = [];
    let inFence = false;

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('```')) {
        inFence = !inFence;
        out.push(line.replace(/[ \t]+$/g, ''));
        continue;
      }
      if (inFence) {
        out.push(line.replace(/[ \t]+$/g, ''));
        continue;
      }
      out.push(line.replace(/[ \t]+$/g, ''));
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n')
              .replace(/^\n+|\n+$/g, '').trim();
  }

  function convertToText(element) {
    return convertToRichText(element).text;
  }

  // ========== ВЫБОР ЭЛЕМЕНТА (R / К) ==========
  function resolveSelectableTarget(target) {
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

    if (isImageLikeElement(target)) return target;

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
  }

  function startElementSelection() {
    if (!settings.enabled) {
      console.log('ℹ️ Плагин выключен — выбор элемента недоступен.');
      return;
    }
    if (isAreaSelectionMode) stopAreaSelection();
    if (isElementSelectionMode) { stopElementSelection(); return; }

    isElementSelectionMode = true;
    originalCursor = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';

    document.addEventListener('mouseover', handleMouseOver, true);
    document.addEventListener('mouseout', handleMouseOut, true);
    document.addEventListener('click', handleElementClick, true);
    document.addEventListener('keydown', handleEscapeKey, true);

    console.log('🎯 Режим выбора элемента АКТИВИРОВАН');
  }

  function stopElementSelection() {
    if (!isElementSelectionMode) return;
    isElementSelectionMode = false;

    if (highlightedElement) {
      highlightedElement.style.outline = originalOutline || '';
      highlightedElement.style.outlineOffset = '';
      highlightedElement = null;
    }
    if (document.body) document.body.style.cursor = originalCursor;

    document.removeEventListener('mouseover', handleMouseOver, true);
    document.removeEventListener('mouseout', handleMouseOut, true);
    document.removeEventListener('click', handleElementClick, true);
    document.removeEventListener('keydown', handleEscapeKey, true);

    console.log('🎯 Режим выбора элемента ОТКЛЮЧЕН');
  }

  function handleMouseOver(e) {
    if (!isElementSelectionMode) return;
    const target = resolveSelectableTarget(e.target);
    if (!target) return;

    if (highlightedElement && highlightedElement !== target) {
      highlightedElement.style.outline = originalOutline || '';
      highlightedElement.style.outlineOffset = '';
    }
    highlightedElement = target;
    originalOutline = target.style.outline || '';
    target.style.outline = isImageLikeElement(target)
      ? '3px solid #00aa44' : '3px solid #ff4444';
    target.style.outlineOffset = '2px';
  }

  function handleMouseOut(e) {
    if (!isElementSelectionMode || !highlightedElement) return;
    const target = resolveSelectableTarget(e.target);
    if (highlightedElement === target || highlightedElement === e.target) {
      highlightedElement.style.outline = originalOutline || '';
      highlightedElement.style.outlineOffset = '';
      highlightedElement = null;
    }
  }

  function handleEscapeKey(event) {
    if (event.key === 'Escape' && isElementSelectionMode) {
      event.preventDefault();
      event.stopPropagation();
      stopElementSelection();
    }
  }

  function copyImageBase64ToClipboard(base64) {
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
  }

  function captureSingleImageElement(el, callback) {
    if (!el) { callback(null); return; }
    const tag = el.tagName ? el.tagName.toUpperCase() : '';

    if (tag === 'SVG') {
      const svgInfo = rasterizeSvgElementToDataUrl(el);
      if (!svgInfo) { callback(null); return; }
      rasterizeSvgDataUrlToPng(svgInfo.dataUrl, svgInfo.width, svgInfo.height, callback);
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
      if (innerImg) captureSingleImageElement(innerImg, callback);
      else callback(null);
      return;
    }
    if (tag === 'IMG') {
      if (el.naturalWidth > 0) {
        rasterizeImageElement(el, (res) => {
          if (res && res.base64) { callback(res); return; }
          captureImgBySrc(el, callback);
        });
        return;
      }
      captureImgBySrc(el, callback);
      return;
    }

    const bgUrl = getBackgroundImageUrl(el);
    if (bgUrl) {
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      let absSrc = bgUrl;
      try { absSrc = new URL(bgUrl, document.baseURI).href; } catch (e) {}
      if (absSrc.startsWith('data:image/svg+xml')) {
        rasterizeSvgDataUrlToPng(absSrc, rect.width, rect.height, callback);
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
          rasterizeSvgDataUrlToPng(svgDataUrl, rect.width, rect.height, callback);
        } else {
          callback({ base64: resp.base64,
            width: resp.width || Math.round(rect.width || 0),
            height: resp.height || Math.round(rect.height || 0) });
        }
      });
      return;
    }
    callback(null);
  }

  function captureImgBySrc(el, callback) {
    let rawSrc = el.currentSrc || el.getAttribute('src') ||
      el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || el.src || '';
    if (!rawSrc) { callback(null); return; }
    let absSrc = rawSrc;
    try { absSrc = new URL(rawSrc, document.baseURI).href; } catch (e) {}

    if (absSrc.startsWith('data:image/svg+xml')) {
      rasterizeSvgDataUrlToPng(absSrc, el.naturalWidth || el.width || 800,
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
        rasterizeSvgDataUrlToPng(svgDataUrl, el.naturalWidth || el.width || 800,
          el.naturalHeight || el.height || 600, callback);
      } else {
        callback({ base64: resp.base64,
          width: resp.width || el.naturalWidth || 0,
          height: resp.height || el.naturalHeight || 0 });
      }
    });
  }

  function handleElementClick(e) {
    if (!isElementSelectionMode) return;
    e.preventDefault();
    e.stopPropagation();

    const selectedElement = resolveSelectableTarget(e.target);
    if (!selectedElement) { stopElementSelection(); return; }

    if (isImageLikeElement(selectedElement)) {
      const tag = selectedElement.tagName || 'UNKNOWN';
      stopElementSelection();
      captureSingleImageElement(selectedElement, (imgData) => {
        if (!imgData || !imgData.base64) {
          console.warn('❌ Не удалось получить base64 выбранной картинки');
          return;
        }
        copyImageBase64ToClipboard(imgData.base64);
        const alt = (selectedElement.getAttribute &&
                     (selectedElement.getAttribute('alt') || selectedElement.getAttribute('aria-label'))) || '';
        addImageFragment(imgData.base64, imgData.width, imgData.height,
          `картинка <${tag}>`, alt);
      });
      return;
    }

    const rich = convertToRichText(selectedElement);
    console.log('🎯 Выбран элемент:', selectedElement.tagName, 'rich.text len:', rich.text.length, 'images:', rich.images.length);
    addRichFragment({ text: rich.text, images: rich.images }, 'выбранный блок');
    stopElementSelection();
  }

  // ========== ВЫДЕЛЕНИЕ ОБЛАСТИ (S / Ы) ==========
  function startAreaSelection() {
    if (!settings.enabled) {
      console.log('ℹ️ Плагин выключен — выделение области недоступно.');
      return;
    }
    if (isElementSelectionMode) stopElementSelection();
    if (isAreaSelectionMode) { stopAreaSelection(); return; }

    isAreaSelectionMode = true;
    originalCursor = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';

    areaOverlay = document.createElement('div');
    areaOverlay.style.cssText =
      'position:fixed;left:0;top:0;width:100vw;height:100vh;' +
      'z-index:2147483647;cursor:crosshair;background:rgba(0,0,0,0.03);' +
      'user-select:none;';
    document.documentElement.appendChild(areaOverlay);

    areaRectEl = document.createElement('div');
    areaRectEl.style.cssText =
      'position:fixed;display:none;pointer-events:none;z-index:2147483648;' +
      'border:2px dashed #ff4444;background:rgba(255,68,68,0.15);box-sizing:border-box;';
    document.documentElement.appendChild(areaRectEl);

    areaOverlay.addEventListener('mousedown', onAreaMouseDown);
    document.addEventListener('mousemove', onAreaMouseMove, true);
    document.addEventListener('mouseup', onAreaMouseUp, true);
    document.addEventListener('keydown', onAreaKeyDown, true);

    console.log('📷 Режим выделения области АКТИВИРОВАН');
  }

  function onAreaMouseDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    areaDragging = true;
    areaStartX = e.clientX;
    areaStartY = e.clientY;
    areaRectEl.style.left = areaStartX + 'px';
    areaRectEl.style.top = areaStartY + 'px';
    areaRectEl.style.width = '0px';
    areaRectEl.style.height = '0px';
    areaRectEl.style.display = 'block';
  }

  function onAreaMouseMove(e) {
    if (!areaDragging) return;
    const x = Math.min(areaStartX, e.clientX);
    const y = Math.min(areaStartY, e.clientY);
    const w = Math.abs(e.clientX - areaStartX);
    const h = Math.abs(e.clientY - areaStartY);
    areaRectEl.style.left = x + 'px';
    areaRectEl.style.top = y + 'px';
    areaRectEl.style.width = w + 'px';
    areaRectEl.style.height = h + 'px';
  }

  function onAreaMouseUp(e) {
    if (!areaDragging) return;
    areaDragging = false;

    const x1 = Math.min(areaStartX, e.clientX);
    const y1 = Math.min(areaStartY, e.clientY);
    const x2 = Math.max(areaStartX, e.clientX);
    const y2 = Math.max(areaStartY, e.clientY);

    const rect = {
      x: Math.max(0, x1),
      y: Math.max(0, y1),
      w: Math.max(0, x2 - x1),
      h: Math.max(0, y2 - y1)
    };

    cleanupAreaSelection();
    if (rect.w < 5 || rect.h < 5) {
      console.log('📷 Область слишком маленькая — отмена.');
      return;
    }
    setTimeout(() => captureAreaAndSend(rect), 100);
  }

  function onAreaKeyDown(e) {
    if (e.key === 'Escape' && isAreaSelectionMode) {
      e.preventDefault();
      e.stopPropagation();
      stopAreaSelection();
    }
  }

  function cleanupAreaSelection() {
    isAreaSelectionMode = false;
    areaDragging = false;
    if (areaOverlay) {
      areaOverlay.removeEventListener('mousedown', onAreaMouseDown);
      areaOverlay.remove();
      areaOverlay = null;
    }
    if (areaRectEl) { areaRectEl.remove(); areaRectEl = null; }
    document.removeEventListener('mousemove', onAreaMouseMove, true);
    document.removeEventListener('mouseup', onAreaMouseUp, true);
    document.removeEventListener('keydown', onAreaKeyDown, true);
    if (document.body) document.body.style.cursor = originalCursor;
  }

  function stopAreaSelection() {
    if (!isAreaSelectionMode) return;
    cleanupAreaSelection();
    console.log('📷 Режим выделения области ОТКЛЮЧЕН');
  }

  function captureAreaAndSend(rect) {
    const dpr = window.devicePixelRatio || 1;
    chrome.runtime.sendMessage(
      { action: 'captureArea',
        rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
        dpr: dpr },
      (resp) => {
        if (chrome.runtime.lastError) {
          console.warn('⚠️ captureArea: ' + chrome.runtime.lastError.message);
          return;
        }
        if (!resp || !resp.ok) {
          console.warn('❌ Не удалось захватить область:', resp && resp.error);
          return;
        }
        console.log(`📷 Область захвачена: ${resp.width}×${resp.height} ` +
          `(${resp.base64.length} симв. base64)`);
        copyImageBase64ToClipboard(resp.base64);
        addImageFragment(resp.base64, resp.width, resp.height, 'выделенная область', 'screenshot');
      }
    );
  }

  // ========== ГОРЯЧИЕ КЛАВИШИ ==========
  class HotkeyManager {
    constructor() {
      this.keySequence = [];
      this.maxSequenceTime = 1000;

      this.copyCombinations = new Set([
        'qw','qц','йw','йц','QW','QЦ','ЙW','ЙЦ',
        'qW','qЦ','йW','йЦ','Qw','Qц','Йw','Йц'
      ]);

      this.elementSelectionKeys = new Set(['r','R','к','К']);
      this.copyBlockKeys        = new Set(['t','T','е','Е']);
      this.areaSelectionKeys    = new Set(['s','S','ы','Ы']);
      this.sendDocumentKeys     = new Set(['f','F','а','А']);

      this.onKeyDown = this.handleKeyDown.bind(this);
      document.addEventListener('keydown', this.onKeyDown, true);
    }

    handleKeyDown(event) {
      if (!settings.enabled) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (this.isInputField(event.target)) return;

      const key = event.key;

      if (this.areaSelectionKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        startAreaSelection(); return;
      }
      if (this.elementSelectionKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        startElementSelection(); return;
      }
      if (this.copyBlockKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        copyBlocks(); return;
      }
      if (this.sendDocumentKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        sendDocument(); return;
      }

      this.keySequence.push({ key: key, time: Date.now() });
      this.cleanOldKeys();

      if (this.keySequence.length >= 2) {
        const lastTwo = this.keySequence.slice(-2);
        const combination = lastTwo.map(k => k.key).join('');
        if (this.copyCombinations.has(combination)) {
          event.preventDefault(); event.stopPropagation();
          copyBlocks();
          this.keySequence = [];
        }
      }
    }

    cleanOldKeys() {
      const now = Date.now();
      this.keySequence = this.keySequence.filter(k => now - k.time < this.maxSequenceTime);
    }

    isInputField(element) {
      if (!element || !element.tagName) return false;
      const tag = element.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (element.isContentEditable) return true;
      if (element.getAttribute && element.getAttribute('role') === 'textbox') return true;
      if (element.closest && element.closest('.monaco-editor, .view-lines')) return true;
      return false;
    }
  }

  // ========== ИНИЦИАЛИЗАЦИЯ ==========
  function initializeExtension() {
    loadSettings(() => {
      window.multiBlockHotkeyManager = new HotkeyManager();
      console.log('🚀 Multi-Block + Prompts v' + VERSION + ' загружен. enabled=' + settings.enabled + ', server=' + settings.serverUrl);
      if (settings.enabled) {
        printHotkeys();
        updateBadge();
      } else {
        console.log('ℹ️ Multi-Block + Prompts выключен.');
      }
    });
  }

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || !request.action) return;

    if (request.action === 'copyBlocks') {
      if (!settings.enabled) { sendResponse({ status: 'disabled' }); return; }
      copyBlocks();
      sendResponse({ status: 'added' });
    } else if (request.action === 'sendDocument') {
      if (!settings.enabled) { sendResponse({ status: 'disabled' }); return; }
      sendDocument();
      sendResponse({ status: 'sending' });
    }
  });

  initializeExtension();

  window.multiBlockCopyBlocks         = copyBlocks;
  window.multiBlockStartSelection     = startElementSelection;
  window.multiBlockStopSelection      = stopElementSelection;
  window.multiBlockStartAreaSelection = startAreaSelection;
  window.multiBlockStopAreaSelection  = stopAreaSelection;
  window.multiBlockSendDocument       = sendDocument;
  window.multiBlockVersion            = VERSION;
})();
