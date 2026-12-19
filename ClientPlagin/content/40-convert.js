// content/40-convert.js
// Преобразование HTML → Markdown + список картинок.
(function () {
  'use strict';

  const NS = window.__MBC__;
  if (!NS) return;

  NS.convertToRichText = function (rootElement) {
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
          const tex = NS.extractMathLatex(mathEl || el);
          if (!tex) return '';
          if (NS.isDisplayMath(el, mathEl)) return '\n\n$$\n' + tex + '\n$$\n\n';
          return '$' + tex + '$';
        }
        if (tag === 'math') {
          if (el.closest && el.closest('.katex')) return '';
          const tex = NS.extractMathLatex(el);
          if (!tex) return '';
          if (NS.isDisplayMath(el, el)) return '\n\n$$\n' + tex + '\n$$\n\n';
          return '$' + tex + '$';
        }
      }

      if (!inCode && NS.isElementHidden(el)) return '';

      if (!inCode && NS.isMonacoContainer(el)) {
        const codeMd = NS.extractMonacoCode(el);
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
        if (NS.isTinyImage(w, h)) return '';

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
        if (NS.isTinyImage(w, h)) return '';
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
        if (NS.isTinyImage(w, h)) return '';

        const svgInfo = NS.rasterizeSvgElementToDataUrl(el);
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
        const bgUrl = NS.getBackgroundImageUrl(el);
        if (bgUrl) {
          const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
          const w = Math.round(rect.width || 0);
          const h = Math.round(rect.height || 0);
          const txtLen = (el.textContent || '').trim().length;
          if (!NS.isTinyImage(w, h) && (el.children.length === 0 || txtLen < 40)) {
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
        const codeMd = NS.extractPreCode(el);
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

    if (NS.isMonacoContainer(rootElement) ||
        (rootElement.classList && rootElement.classList.contains('view-line'))) {
      const codeMd = NS.extractMonacoCode(rootElement);
      return { text: codeMd, images: [] };
    }

    let text = processElement(rootElement, false);
    text = NS.cleanOutsideCodeBlocks(text);
    return { text: text, images: images };
  };

  NS.cleanOutsideCodeBlocks = function (md) {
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
  };

  NS.convertToText = function (element) {
    return NS.convertToRichText(element).text;
  };

  console.info('🚀 Multi-Block + Prompts: convert loaded');
})();