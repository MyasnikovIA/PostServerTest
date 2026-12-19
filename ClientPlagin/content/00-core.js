// content/00-core.js
// Ядро: namespace, настройки, storage helpers, mutex, ID, копирование в буфер.
// Загружается ПЕРВЫМ.
(function () {
  'use strict';

  window.__MBC__ = window.__MBC__ || {};
  const NS = window.__MBC__;

  // ========== НАСТРОЙКИ ==========
  NS.settings = {
    serverUrl: 'http://192.168.131.111:9095',
    authorName: 'ChromeExtension',
    enabled: false
  };

  // ========== STORAGE HELPERS ==========
  NS.storageGet = function (keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (data) => resolve(data || {}));
    });
  };
  NS.storageSet = function (obj) {
    return new Promise((resolve) => {
      chrome.storage.local.set(obj, () => resolve());
    });
  };

  // ========== MUTEX (сериализация изменений fragments) ==========
  NS.fragmentsMutex = Promise.resolve();
  NS.withFragments = function (fn) {
    const next = NS.fragmentsMutex.then(async () => {
      const data = await NS.storageGet(['fragments']);
      const fragments = Array.isArray(data.fragments) ? data.fragments : [];
      const updated = await fn(fragments);
      await NS.storageSet({ fragments: updated });
      return updated;
    });
    NS.fragmentsMutex = next.catch(() => {});
    return next;
  };

  // ========== FRAGMENTS CRUD ==========
  NS.getFragments = async function () {
    const data = await NS.storageGet(['fragments']);
    return Array.isArray(data.fragments) ? data.fragments : [];
  };
  NS.addFragment = function (fragment) {
    return NS.withFragments((fragments) => { fragments.push(fragment); return fragments; });
  };
  NS.removeFragment = function (id) {
    return NS.withFragments((fragments) => fragments.filter(f => f.id !== id));
  };
  NS.clearFragments = function () {
    return NS.withFragments(() => []);
  };
  NS.genId = function (prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' +
           Math.random().toString(36).substr(2, 6);
  };

  // ========== CLIPBOARD ==========
  NS.safeCopyToClipboard = function (text) {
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
  };

  // ========== SETTINGS LOAD ==========
  NS.loadSettings = function (callback) {
    chrome.storage.local.get(
      { serverUrl: NS.settings.serverUrl,
        authorName: NS.settings.authorName,
        enabled: false },
      (data) => {
        NS.settings.serverUrl = data.serverUrl || NS.settings.serverUrl;
        NS.settings.authorName = data.authorName || NS.settings.authorName;
        NS.settings.enabled = !!data.enabled;
        if (typeof callback === 'function') callback();
      }
    );
  };

  // ========== STORAGE CHANGE LISTENER ==========
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;

    if (changes.enabled) {
      const wasEnabled = NS.settings.enabled;
      NS.settings.enabled = !!changes.enabled.newValue;

      if (!wasEnabled && NS.settings.enabled) {
        console.log('✅ Multi-Block + Prompts: плагин ВКЛЮЧЁН');
        NS.printHotkeys();
        if (NS.updateBadge) NS.updateBadge();
      } else if (wasEnabled && !NS.settings.enabled) {
        console.log('⏹ Multi-Block + Prompts: плагин ВЫКЛЮЧЕН');
        if (NS.isElementSelectionMode && NS.stopElementSelection) NS.stopElementSelection();
        if (NS.isAreaSelectionMode && NS.stopAreaSelection) NS.stopAreaSelection();
        if (NS.removeUI) NS.removeUI();
      }
    }
    if (changes.serverUrl)  NS.settings.serverUrl  = changes.serverUrl.newValue  || NS.settings.serverUrl;
    if (changes.authorName) NS.settings.authorName = changes.authorName.newValue || NS.settings.authorName;

    if (changes.fragments && NS.settings.enabled && NS.updateBadge) {
      NS.updateBadge();
    }
  });

  // ========== HOTKEYS HELP ==========
  NS.printHotkeys = function () {
    console.log('📌 Горячие клавиши Multi-Block + Prompts:');
    console.log('   • Q + W  /  Й + Ц — добавить блоки в буфер');
    console.log('   • T / Е           — добавить блоки в буфер (дубль)');
    console.log('   • R / К           — выбрать элемент  (→ буфер)');
    console.log('   • S / Ы           — выделить область (скриншот → буфер)');
    console.log('   • F / А / G / П   — склеить буфер + промпт → сервер');
    console.log('   • Ctrl + Shift + Y — добавить блоки (глобальная)');
    console.log('   • Ctrl + Shift + U — склеить и отправить (глобальная)');
    console.log('   • Esc             — отменить выбор/выделение');
    console.log('   📡 Сервер: ' + NS.settings.serverUrl);
    console.log('   🏷 Имя источника: ' + NS.settings.authorName);
  };

  console.info('🚀 Multi-Block + Prompts: core loaded');
})();