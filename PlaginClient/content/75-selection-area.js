// content/75-selection-area.js
// Режим S/Ы: выделение прямоугольной области → скриншот → addImageFragment.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  // ========== СОСТОЯНИЕ ==========
  NS.isAreaSelectionMode = false;
  NS.areaOverlay = null;
  NS.areaRectEl = null;
  NS.areaDragging = false;
  NS.areaStartX = 0;
  NS.areaStartY = 0;

  // ========== СТАРТ / СТОП ==========
  NS.startAreaSelection = function () {
    if (!NS.settings.enabled) {
      console.log('ℹ️ Плагин выключен — выделение области недоступно.');
      return;
    }
    if (NS.isElementSelectionMode && NS.stopElementSelection) NS.stopElementSelection();
    if (NS.isAreaSelectionMode) { NS.stopAreaSelection(); return; }

    NS.isAreaSelectionMode = true;
    NS.originalCursor = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';

    NS.areaOverlay = document.createElement('div');
    NS.areaOverlay.style.cssText =
      'position:fixed;left:0;top:0;width:100vw;height:100vh;' +
      'z-index:2147483647;cursor:crosshair;background:rgba(0,0,0,0.03);' +
      'user-select:none;';
    document.documentElement.appendChild(NS.areaOverlay);

    NS.areaRectEl = document.createElement('div');
    NS.areaRectEl.style.cssText =
      'position:fixed;display:none;pointer-events:none;z-index:2147483648;' +
      'border:2px dashed #ff4444;background:rgba(255,68,68,0.15);box-sizing:border-box;';
    document.documentElement.appendChild(NS.areaRectEl);

    NS.areaOverlay.addEventListener('mousedown', onAreaMouseDown);
    document.addEventListener('mousemove', onAreaMouseMove, true);
    document.addEventListener('mouseup', onAreaMouseUp, true);
    document.addEventListener('keydown', onAreaKeyDown, true);

    console.log('📷 Режим выделения области АКТИВИРОВАН');
  };

  function onAreaMouseDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    NS.areaDragging = true;
    NS.areaStartX = e.clientX;
    NS.areaStartY = e.clientY;
    NS.areaRectEl.style.left = NS.areaStartX + 'px';
    NS.areaRectEl.style.top = NS.areaStartY + 'px';
    NS.areaRectEl.style.width = '0px';
    NS.areaRectEl.style.height = '0px';
    NS.areaRectEl.style.display = 'block';
  }

  function onAreaMouseMove(e) {
    if (!NS.areaDragging) return;
    const x = Math.min(NS.areaStartX, e.clientX);
    const y = Math.min(NS.areaStartY, e.clientY);
    const w = Math.abs(e.clientX - NS.areaStartX);
    const h = Math.abs(e.clientY - NS.areaStartY);
    NS.areaRectEl.style.left = x + 'px';
    NS.areaRectEl.style.top = y + 'px';
    NS.areaRectEl.style.width = w + 'px';
    NS.areaRectEl.style.height = h + 'px';
  }

  function onAreaMouseUp(e) {
    if (!NS.areaDragging) return;
    NS.areaDragging = false;

    const x1 = Math.min(NS.areaStartX, e.clientX);
    const y1 = Math.min(NS.areaStartY, e.clientY);
    const x2 = Math.max(NS.areaStartX, e.clientX);
    const y2 = Math.max(NS.areaStartY, e.clientY);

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
    setTimeout(() => NS.captureAreaAndSend(rect), 100);
  }

  function onAreaKeyDown(e) {
    if (e.key === 'Escape' && NS.isAreaSelectionMode) {
      e.preventDefault();
      e.stopPropagation();
      NS.stopAreaSelection();
    }
  }

  function cleanupAreaSelection() {
    NS.isAreaSelectionMode = false;
    NS.areaDragging = false;
    if (NS.areaOverlay) {
      NS.areaOverlay.removeEventListener('mousedown', onAreaMouseDown);
      NS.areaOverlay.remove();
      NS.areaOverlay = null;
    }
    if (NS.areaRectEl) { NS.areaRectEl.remove(); NS.areaRectEl = null; }
    document.removeEventListener('mousemove', onAreaMouseMove, true);
    document.removeEventListener('mouseup', onAreaMouseUp, true);
    document.removeEventListener('keydown', onAreaKeyDown, true);
    if (document.body) document.body.style.cursor = NS.originalCursor;
  }

  NS.stopAreaSelection = function () {
    if (!NS.isAreaSelectionMode) return;
    cleanupAreaSelection();
    console.log('📷 Режим выделения области ОТКЛЮЧЕН');
  };

  NS.captureAreaAndSend = function (rect) {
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
        console.log('📷 Область захвачена: ' + resp.width + '×' + resp.height +
          ' (' + resp.base64.length + ' симв. base64)');
        NS.copyImageBase64ToClipboard(resp.base64);
        NS.addImageFragment(resp.base64, resp.width, resp.height, 'выделенная область', 'screenshot');
      }
    );
  };

  console.info('🚀 Multi-Block + Prompts: selection-area loaded');
})();