// content/30-extract.js
// Извлечение кода (Monaco / pre / code) и формул (KaTeX / MathML → LaTeX).
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  NS.isMonacoContainer = function (el) {
    if (!el || !el.classList) return false;
    return el.classList.contains('monaco-editor') || el.classList.contains('view-lines');
  };

  NS.extractMonacoCode = function (el) {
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
      const m = NS.getClassName(codeEl).match(/language-([a-zA-Z0-9_+-]+)/);
      if (m) lang = m[1];
    }
    if (!lang && el.querySelectorAll) {
      const cls = NS.getClassName(el);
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
  };

  NS.extractPreCode = function (el) {
    let raw = (el.textContent || '').replace(/\u00a0/g, ' ');
    raw = raw.replace(/^\n+|\n+$/g, '');
    if (!raw.trim()) return '';
    let lang = '';
    const codeEl = el.querySelector('code');
    if (codeEl) {
      const cls = NS.getClassName(codeEl);
      const m = cls.match(/language-([a-zA-Z0-9_+-]+)/);
      if (m) lang = m[1];
    }
    return '```' + lang + '\n' + raw + '\n```';
  };

  NS.extractMathLatex = function (el) {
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
  };

  NS.isDisplayMath = function (el, mathEl) {
    if (!el) return false;
    if (el.classList && el.classList.contains('katex-display')) return true;
    if (el.closest && el.closest('.katex-display')) return true;
    if (mathEl) {
      const disp = mathEl.getAttribute && mathEl.getAttribute('display');
      if (disp === 'block') return true;
    }
    return false;
  };

  console.info('🚀 Multi-Block + Prompts: extract loaded');
})();