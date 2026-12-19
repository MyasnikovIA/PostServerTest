// content/60-copy-blocks.js
// Копирование предопределённых блоков страницы в буфер.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  NS.copyBlocks = function () {
    if (!NS.settings.enabled) {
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
        const rich = NS.convertToRichText(element);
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
      NS.addRichFragment({ text: allText, images: allImages }, 'предопределённые блоки');
    } else {
      console.warn('❌ Блоки не найдены на странице');
    }
  };

  console.info('🚀 Multi-Block + Prompts: copy-blocks loaded');
})();