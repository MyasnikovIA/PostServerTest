// content/55-ui.js
// UI: плавающий бейдж + панель фрагментов (Shadow DOM).
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  let uiHost = null;
  let uiShadow = null;

  NS.ensureUI = function () {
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
      if (e.shiftKey) NS.sendDocument();
      else NS.togglePanel();
    });
    uiShadow.querySelector('#panelClose').addEventListener('click', NS.closePanel);
    uiShadow.querySelector('#btnSend').addEventListener('click', () => NS.sendDocument());
    uiShadow.querySelector('#btnClear').addEventListener('click', async () => {
      if (confirm('Очистить все фрагменты в буфере?')) await NS.clearFragments();
    });

    document.documentElement.appendChild(uiHost);
  };

  NS.removeUI = function () {
    if (uiHost) { uiHost.remove(); uiHost = null; uiShadow = null; }
  };

  NS.togglePanel = function () {
    if (!uiShadow) return;
    const panel = uiShadow.querySelector('#panel');
    if (!panel) return;
    if (panel.classList.contains('open')) NS.closePanel();
    else NS.openPanel();
  };
  NS.openPanel = function () {
    if (!uiShadow) return;
    const panel = uiShadow.querySelector('#panel');
    if (panel) panel.classList.add('open');
    NS.getFragments().then(NS.renderPanel);
  };
  NS.closePanel = function () {
    if (!uiShadow) return;
    const panel = uiShadow.querySelector('#panel');
    if (panel) panel.classList.remove('open');
  };

  NS.renderPanel = function (fragments) {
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
      rm.addEventListener('click', () => NS.removeFragment(frag.id));
      item.appendChild(rm);

      list.appendChild(item);
    });
  };

  NS.updateBadge = function () {
    if (!NS.settings.enabled) { NS.removeUI(); return; }
    NS.ensureUI();
    NS.getFragments().then(fragments => {
      if (!uiShadow) return;
      const count = uiShadow.querySelector('#badgeCount');
      const badge = uiShadow.querySelector('#badge');
      if (count) count.textContent = String(fragments.length);
      if (badge) {
        if (fragments.length === 0) badge.classList.add('empty');
        else badge.classList.remove('empty');
      }
      const panel = uiShadow.querySelector('#panel');
      if (panel && panel.classList.contains('open')) NS.renderPanel(fragments);
    });
  };

  console.info('🚀 Multi-Block + Prompts: ui loaded');
})();