// content/50-fragments.js
// Буфер фрагментов: добавление, склейка, отправка документа.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  // ========== ДОБАВЛЕНИЕ В БУФЕР ==========
  NS.addTextFragment = function (text, sourceDesc) {
    if (!text || !text.trim()) {
      console.warn('⚠️ Нет текста для добавления');
      return;
    }
    NS.safeCopyToClipboard(text);

    if (!NS.settings.enabled) {
      console.log('ℹ️ Плагин выключен — фрагмент НЕ добавлен.');
      return;
    }

    const fragment = {
      id: NS.genId('frg'),
      type: 'rich',
      text: String(text),
      images: [],
      sourceDesc: sourceDesc || 'текст',
      ts: Date.now()
    };
    NS.addFragment(fragment).then(() => {
      console.log('➕ [' + sourceDesc + '] добавлен в буфер (' +
        fragment.text.length + ' симв.).');
    });
  };

  NS.addRichFragment = function (rich, sourceDesc) {
    const hasText   = rich && rich.text   && rich.text.trim();
    const hasImages = rich && rich.images && rich.images.length > 0;
    if (!hasText && !hasImages) {
      console.warn('⚠️ Нет данных для добавления');
      return;
    }

    if (hasText) NS.safeCopyToClipboard(rich.text);

    if (!NS.settings.enabled) {
      console.log('ℹ️ Плагин выключен — фрагмент НЕ добавлен.');
      return;
    }

    const images = (rich.images || []).slice();
    if (images.length === 0) {
      const fragment = {
        id: NS.genId('frg'),
        type: 'rich',
        text: rich.text || '',
        images: [],
        sourceDesc: sourceDesc || 'блок',
        ts: Date.now()
      };
      NS.addFragment(fragment).then(() => {
        console.log('➕ [' + sourceDesc + '] добавлен в буфер (' +
          fragment.text.length + ' симв.).');
      });
      return;
    }

    NS.resolveImagesToBase64(images, (resolved) => {
      const fragment = {
        id: NS.genId('frg'),
        type: 'rich',
        text: rich.text || '',
        images: resolved,
        sourceDesc: sourceDesc || 'блок',
        ts: Date.now()
      };
      NS.addFragment(fragment).then(() => {
        console.log('➕ [' + sourceDesc + '] добавлен в буфер (' +
          fragment.text.length + ' симв., ' + resolved.length + ' картинок).');
      });
    });
  };

  NS.addImageFragment = function (base64, width, height, sourceDesc, alt) {
    if (!base64) {
      console.warn('⚠️ Нет base64 для добавления');
      return;
    }
    if (!NS.settings.enabled) {
      console.log('ℹ️ Плагин выключен — фрагмент НЕ добавлен.');
      return;
    }
    const fragment = {
      id: NS.genId('frg'),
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
    NS.addFragment(fragment).then(() => {
      console.log('➕ [' + sourceDesc + '] добавлен в буфер (' +
        (width || '?') + '×' + (height || '?') + ').');
    });
  };

  // ========== СКЛЕЙКА ФРАГМЕНТОВ ==========
  NS.glueFragments = function (fragments) {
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
  };

  // ========== ОТПРАВКА ДОКУМЕНТА ==========
  NS.sendDocument = async function () {
    if (!NS.settings.enabled) {
      console.log('ℹ️ Плагин выключен.');
      return;
    }

    const fragments = await NS.getFragments();
    if (fragments.length === 0) {
      console.warn('⚠️ Буфер фрагментов пуст — нечего отправлять.');
      return;
    }

    const meta = await NS.storageGet(['activePromptId', 'prompts']);
    const prompts = Array.isArray(meta.prompts) ? meta.prompts : [];
    const activeId = meta.activePromptId || '';
    let promptText = '';
    if (activeId) {
      const found = prompts.find(p => p.id === activeId);
      if (found) promptText = found.text || '';
    }

    const glued = NS.glueFragments(fragments);

    console.log(
      '📤 Отправка документа: ' + fragments.length + ' фрагм., ' +
      glued.text.length + ' симв. текста, ' + glued.images.length + ' картинок, ' +
      'промпт ' + promptText.length + ' симв.'
    );

    chrome.runtime.sendMessage(
      {
        action: 'sendDocumentToServer',
        serverUrl: NS.settings.serverUrl,
        authorName: NS.settings.authorName,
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
          await NS.clearFragments();
        } else {
          console.warn('❌ Сервер не принял документ:',
            resp && resp.error ? resp.error : 'нет ответа');
          console.log('ℹ️ Буфер фрагментов НЕ очищен — попробуйте ещё раз.');
        }
      }
    );
  };

  console.info('🚀 Multi-Block + Prompts: fragments loaded');
})();