// popup.js — окно настроек + управление промптами и буфером фрагментов (v4.1)

const DEFAULTS = {
    serverUrl: 'http://192.168.131.111:9095',
    authorName: 'ChromeExtension',
    enabled: false,
    prompts: [],
    activePromptId: ''
};

// ====== DOM ======
const serverUrlEl      = document.getElementById('serverUrl');
const authorNameEl     = document.getElementById('authorName');
const enabledEl        = document.getElementById('enabled');
const saveEl           = document.getElementById('save');
const statusEl         = document.getElementById('status');

const promptsListEl    = document.getElementById('promptsList');
const btnAddPromptEl   = document.getElementById('btnAddPrompt');
const fragmentsListEl  = document.getElementById('fragmentsList');
const fragmentsCountEl = document.getElementById('fragmentsCount');
const btnSendDocEl     = document.getElementById('btnSendDoc');
const btnClearFragsEl  = document.getElementById('btnClearFrags');

const modalEl          = document.getElementById('promptModal');
const modalTitleEl     = document.getElementById('modalTitle');
const promptNameEl     = document.getElementById('promptName');
const promptTextEl     = document.getElementById('promptText');
const modalCancelEl    = document.getElementById('modalCancel');
const modalSaveEl      = document.getElementById('modalSave');

let editingPromptId = null;

// ====== UTILS ======
function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = 'status' + (kind ? ' ' + kind : '');
    if (text) {
        setTimeout(() => {
            if (statusEl.textContent === text) {
                statusEl.textContent = '';
                statusEl.className = 'status';
            }
        }, 3000);
    }
}

function genId(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' +
           Math.random().toString(36).substr(2, 6);
}

function storageGet(keys) {
    return new Promise(resolve =>
        chrome.storage.local.get(keys, data => resolve(data || {})));
}
function storageSet(obj) {
    return new Promise(resolve =>
        chrome.storage.local.set(obj, () => resolve()));
}

// ====== НАСТРОЙКИ ======
async function loadSettings() {
    const data = await storageGet(DEFAULTS);

    // Миграция старого порта 8080 → 9095 (если сохранён старый URL)
    let serverUrl = data.serverUrl || DEFAULTS.serverUrl;
    if (serverUrl.includes(':8080')) {
        serverUrl = serverUrl.replace(':8080', ':9095');
        await storageSet({ serverUrl });
    }

    serverUrlEl.value  = serverUrl;
    authorNameEl.value = data.authorName || DEFAULTS.authorName;
    enabledEl.checked  = !!data.enabled;
}

async function saveSettings() {
    const serverUrl  = serverUrlEl.value.trim().replace(/\/+$/, '');
    const authorName = authorNameEl.value.trim();
    const enabled    = enabledEl.checked;

    if (!serverUrl) { setStatus('Укажите URL сервера', 'err'); return; }
    if (!/^https?:\/\//i.test(serverUrl)) {
        setStatus('URL должен начинаться с http:// или https://', 'err'); return;
    }
    if (!authorName) { setStatus('Укажите имя источника', 'err'); return; }

    saveEl.disabled = true;
    setStatus('Сохранение…', 'info');
    try {
        await storageSet({ serverUrl, authorName, enabled });
        setStatus(
            enabled
                ? '✓ Сохранено. Плагин включён.'
                : '✓ Сохранено. Плагин выключен.',
            'ok'
        );
    } catch (e) {
        setStatus('Ошибка сохранения: ' + (e && e.message ? e.message : e), 'err');
    } finally {
        saveEl.disabled = false;
    }
}

// Автосохранение галочки "Плагин включён"
enabledEl.addEventListener('change', async () => {
    await storageSet({ enabled: enabledEl.checked });
    setStatus(
        enabledEl.checked ? 'Плагин включён (сохранено)' : 'Плагин выключен (сохранено)',
        enabledEl.checked ? 'ok' : 'info'
    );
});

// ====== ПРОМПТЫ ======
async function getPromptsState() {
    const data = await storageGet(['prompts', 'activePromptId']);
    return {
        prompts:        Array.isArray(data.prompts) ? data.prompts : [],
        activePromptId: data.activePromptId || ''
    };
}

async function renderPrompts() {
    const { prompts, activePromptId } = await getPromptsState();

    if (!prompts.length) {
        promptsListEl.innerHTML =
            '<div class="empty-msg">Нет промптов. Нажмите «+ Добавить».</div>';
        return;
    }

    promptsListEl.innerHTML = '';
    prompts.forEach(p => {
        const item = document.createElement('div');
        item.className = 'prompt-item' +
            (p.id === activePromptId ? ' active' : '');

        const body = document.createElement('div');
        body.className = 'prompt-body';
        body.title = 'Клик — сделать активным';

        const name = document.createElement('div');
        name.className = 'prompt-name';
        name.textContent = p.name || '(без названия)';

        const preview = document.createElement('div');
        preview.className = 'prompt-preview';
        const txt = p.text || '';
        preview.textContent =
            txt.replace(/\s+/g, ' ').substring(0, 60) +
            (txt.length > 60 ? '…' : '');

        body.appendChild(name);
        body.appendChild(preview);
        body.addEventListener('click', () => setActivePrompt(p.id));
        item.appendChild(body);

        const actions = document.createElement('div');
        actions.className = 'prompt-actions';

        const editBtn = document.createElement('button');
        editBtn.className = 'icon-btn secondary';
        editBtn.textContent = '✎';
        editBtn.title = 'Редактировать';
        editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openPromptModal(p);
        });
        actions.appendChild(editBtn);

        const delBtn = document.createElement('button');
        delBtn.className = 'icon-btn danger';
        delBtn.textContent = '✕';
        delBtn.title = 'Удалить';
        delBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (confirm('Удалить промпт «' + (p.name || '(без названия)') + '»?')) {
                await deletePrompt(p.id);
            }
        });
        actions.appendChild(delBtn);

        item.appendChild(actions);
        promptsListEl.appendChild(item);
    });
}

async function setActivePrompt(id) {
    const { activePromptId, prompts } = await getPromptsState();

    if (activePromptId === id) {
        await storageSet({ activePromptId: '' });
        setStatus('Промпт деактивирован', 'info');
    } else {
        await storageSet({ activePromptId: id });
        const p = prompts.find(x => x.id === id);
        setStatus('Активный промпт: ' + (p ? p.name : id), 'info');
    }
    renderPrompts();
}

function openPromptModal(prompt) {
    editingPromptId = prompt ? prompt.id : null;
    modalTitleEl.textContent = prompt ? 'Редактировать промпт' : 'Новый промпт';
    promptNameEl.value = prompt ? (prompt.name || '') : '';
    promptTextEl.value = prompt ? (prompt.text || '') : '';
    modalEl.classList.add('open');
    setTimeout(() => promptNameEl.focus(), 50);
}

function closePromptModal() {
    modalEl.classList.remove('open');
    editingPromptId = null;
}

async function savePromptFromModal() {
    const name = promptNameEl.value.trim();
    const text = promptTextEl.value.trim();

    if (!name) { alert('Укажите название промпта'); return; }
    if (!text) { alert('Введите текст промпта'); return; }

    const data = await storageGet(['prompts']);
    const prompts = Array.isArray(data.prompts) ? data.prompts.slice() : [];

    if (editingPromptId) {
        const idx = prompts.findIndex(p => p.id === editingPromptId);
        if (idx >= 0) {
            prompts[idx] = { ...prompts[idx], name, text };
        }
        await storageSet({ prompts });
        setStatus('Промпт обновлён', 'ok');
    } else {
        const newPrompt = { id: genId('prm'), name, text };
        prompts.push(newPrompt);
        await storageSet({ prompts, activePromptId: newPrompt.id });
        setStatus('Промпт добавлен и выбран активным', 'ok');
    }

    closePromptModal();
    renderPrompts();
}

async function deletePrompt(id) {
    const data = await storageGet(['prompts', 'activePromptId']);
    const prompts = (Array.isArray(data.prompts) ? data.prompts : [])
        .filter(p => p.id !== id);
    let activePromptId = data.activePromptId || '';
    if (activePromptId === id) activePromptId = '';

    await storageSet({ prompts, activePromptId });
    setStatus('Промпт удалён', 'ok');
    renderPrompts();
}

// ====== БУФЕР ФРАГМЕНТОВ ======
async function getFragments() {
    const data = await storageGet(['fragments']);
    return Array.isArray(data.fragments) ? data.fragments : [];
}

async function renderFragments() {
    const fragments = await getFragments();
    fragmentsCountEl.textContent = String(fragments.length);

    if (!fragments.length) {
        fragmentsListEl.innerHTML =
            '<div class="empty-msg">Буфер пуст. Используйте хоткеи на странице.</div>';
        btnSendDocEl.disabled = true;
        btnClearFragsEl.disabled = true;
        return;
    }

    btnSendDocEl.disabled = false;
    btnClearFragsEl.disabled = false;

    fragmentsListEl.innerHTML = '';
    fragments.forEach((frag, idx) => {
        const item = document.createElement('div');
        item.className = 'frag-item';

        const body = document.createElement('div');
        body.className = 'frag-body';

        const title = document.createElement('div');
        title.className = 'frag-title';
        title.textContent = '#' + (idx + 1) + ' ' +
                            (frag.sourceDesc || 'фрагмент');
        body.appendChild(title);

        const preview = (frag.text || '').replace(/\s+/g, ' ').trim();
        const imgCount = (frag.images || []).length;
        const metaParts = [];
        if (preview) {
            metaParts.push('«' + preview.substring(0, 30) +
                           (preview.length > 30 ? '…' : '') + '»');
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
        rm.className = 'icon-btn danger';
        rm.textContent = '✕';
        rm.title = 'Удалить только этот фрагмент';
        rm.addEventListener('click', async () => {
            const fresh = await getFragments();
            const updated = fresh.filter(f => f.id !== frag.id);
            await storageSet({ fragments: updated });
        });
        item.appendChild(rm);

        fragmentsListEl.appendChild(item);
    });
}

async function clearFragments() {
    if (!confirm('Очистить весь буфер фрагментов?')) return;
    await storageSet({ fragments: [] });
    setStatus('Буфер очищен', 'ok');
}

async function sendDocument() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs && tabs[0];
        if (!tab || tab.id === undefined) {
            setStatus('Нет активной вкладки', 'err');
            return;
        }
        chrome.tabs.sendMessage(tab.id, { action: 'sendDocument' }, (resp) => {
            if (chrome.runtime.lastError) {
                setStatus(
                    'Content script недоступен: ' +
                    chrome.runtime.lastError.message, 'err');
                return;
            }
            if (resp && resp.status === 'disabled') {
                setStatus('Плагин выключен', 'err');
                return;
            }
            setStatus('Отправка запущена…', 'info');
            setTimeout(renderFragments, 600);
        });
    });
}

// ====== СЛУШАТЕЛИ ======
saveEl.addEventListener('click', saveSettings);
btnAddPromptEl.addEventListener('click', () => openPromptModal(null));
modalCancelEl.addEventListener('click', closePromptModal);
modalSaveEl.addEventListener('click', savePromptFromModal);
modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) closePromptModal();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalEl.classList.contains('open')) {
        closePromptModal();
    }
    if (e.key === 'Enter' && e.ctrlKey &&
        modalEl.classList.contains('open')) {
        savePromptFromModal();
    }
});

btnSendDocEl.addEventListener('click', sendDocument);
btnClearFragsEl.addEventListener('click', clearFragments);

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.fragments) renderFragments();
    if (changes.prompts || changes.activePromptId) renderPrompts();
    if (changes.serverUrl && !document.activeElement.matches('input,textarea')) {
        serverUrlEl.value = changes.serverUrl.newValue || '';
    }
    if (changes.enabled) {
        enabledEl.checked = !!changes.enabled.newValue;
    }
});

// ====== ИНИЦИАЛИЗАЦИЯ ======
document.addEventListener('DOMContentLoaded', async () => {
    await loadSettings();
    renderPrompts();
    renderFragments();
});