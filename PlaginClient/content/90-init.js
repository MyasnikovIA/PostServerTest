// content/90-init.js
// Инициализация: loadSettings → HotkeyManager → badge; обработка сообщений от background.
// Загружается ПОСЛЕДНИМ.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  function initializeExtension() {
    NS.loadSettings(() => {
      window.multiBlockHotkeyManager = new NS.HotkeyManager();
      if (NS.settings.enabled) {
        console.log('🚀 Multi-Block + Prompts готов к работе');
        NS.printHotkeys();
        NS.updateBadge();
      } else {
        console.log('ℹ️ Multi-Block + Prompts выключен.');
      }
    });
  }

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || !request.action) return;

    if (request.action === 'copyBlocks') {
      if (!NS.settings.enabled) { sendResponse({ status: 'disabled' }); return; }
      NS.copyBlocks();
      sendResponse({ status: 'added' });
    } else if (request.action === 'sendDocument') {
      if (!NS.settings.enabled) { sendResponse({ status: 'disabled' }); return; }
      NS.sendDocument();
      sendResponse({ status: 'sending' });
    }
  });

  initializeExtension();

  // Экспорт для отладки
  window.multiBlockCopyBlocks         = NS.copyBlocks;
  window.multiBlockStartSelection     = NS.startElementSelection;
  window.multiBlockStopSelection      = NS.stopElementSelection;
  window.multiBlockStartAreaSelection = NS.startAreaSelection;
  window.multiBlockStopAreaSelection  = NS.stopAreaSelection;
  window.multiBlockSendDocument       = NS.sendDocument;

  console.info('🚀 Multi-Block + Prompts: init loaded');
})();