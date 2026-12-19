// content/80-hotkeys.js
// Класс HotkeyManager: обработка глобальных горячих клавиш.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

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
      // F/А — как раньше; G/П — новое
      this.sendDocumentKeys     = new Set(['f','F','а','А', 'g','G','п','П']);

      this.onKeyDown = this.handleKeyDown.bind(this);
      document.addEventListener('keydown', this.onKeyDown, true);
    }

    handleKeyDown(event) {
      if (!NS.settings.enabled) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (this.isInputField(event.target)) return;

      const key = event.key;

      if (this.areaSelectionKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        NS.startAreaSelection(); return;
      }
      if (this.elementSelectionKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        NS.startElementSelection(); return;
      }
      if (this.copyBlockKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        NS.copyBlocks(); return;
      }
      if (this.sendDocumentKeys.has(key)) {
        event.preventDefault(); event.stopPropagation();
        NS.sendDocument(); return;
      }

      this.keySequence.push({ key: key, time: Date.now() });
      this.cleanOldKeys();

      if (this.keySequence.length >= 2) {
        const lastTwo = this.keySequence.slice(-2);
        const combination = lastTwo.map(k => k.key).join('');
        if (this.copyCombinations.has(combination)) {
          event.preventDefault(); event.stopPropagation();
          NS.copyBlocks();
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

  NS.HotkeyManager = HotkeyManager;

  console.info('🚀 Multi-Block + Prompts: hotkeys loaded');
})();