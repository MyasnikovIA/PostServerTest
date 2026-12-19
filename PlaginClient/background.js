// background.js
// Форматы сообщений на сервер:
//   [RECOGNIZED][author]text                       — простой текст
//   [RICH][author]{json{text, images[]}}           — текст + картинки
//   [IMAGE][author]base64                          — одно изображение
//   [DOC][author]{json{prompt, text, images[]}}    — итоговый документ (промпт + склейка)
//
// Действия (chrome.runtime.onMessage):
//   sendToServer         → [RECOGNIZED]
//   sendRichToServer     → [RICH]
//   sendImageToServer    → [IMAGE]
//   sendDocumentToServer → [DOC]  (новый)
//   captureArea          → captureVisibleTab + кроп (OffscreenCanvas) → base64 PNG
//   fetchImageBase64     → fetch(url) → resize → base64 PNG / raw SVG

// ============================================================
//  Команды (глобальные горячие клавиши)
// ============================================================

chrome.commands.onCommand.addListener((command) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs && tabs[0];
        if (!tab || tab.id === undefined) return;

        let action = null;
        if (command === "copy_blocks_hotkey") action = "copyBlocks";
        else if (command === "send_document_hotkey") action = "sendDocument";
        else return;

        chrome.tabs.sendMessage(tab.id, { action }, () => {
            if (chrome.runtime.lastError) {
                console.warn(
                    "Multi-Block: не удалось отправить команду '" + action +
                    "' на вкладку:", chrome.runtime.lastError.message
                );
            }
        });
    });
});

// ============================================================
//  Роутер сообщений
// ============================================================

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.action) return;

    if (msg.action === "sendToServer") {
        sendToServer(msg.serverUrl, msg.authorName, msg.text)
            .then(sendResponse)
            .catch(err => sendResponse({ ok: false, error: String(err) }));
        return true;
    }

    if (msg.action === "sendRichToServer") {
        sendRichToServer(msg.serverUrl, msg.authorName, msg.text, msg.images)
            .then(sendResponse)
            .catch(err => sendResponse({ ok: false, error: String(err) }));
        return true;
    }

    if (msg.action === "sendDocumentToServer") {
        sendDocumentToServer(msg.serverUrl, msg.authorName, msg.prompt, msg.text, msg.images)
            .then(sendResponse)
            .catch(err => sendResponse({ ok: false, error: String(err) }));
        return true;
    }

    if (msg.action === "sendImageToServer") {
        sendImageToServer(msg.serverUrl, msg.authorName, msg.base64)
            .then(sendResponse)
            .catch(err => sendResponse({ ok: false, error: String(err) }));
        return true;
    }

    if (msg.action === "captureArea") {
        captureAndCrop(msg.rect, msg.dpr)
            .then(sendResponse)
            .catch(err => sendResponse({ ok: false, error: String(err) }));
        return true;
    }

    if (msg.action === "fetchImageBase64") {
        fetchImageBase64(msg.url)
            .then(sendResponse)
            .catch(err => sendResponse({ ok: false, error: String(err) }));
        return true;
    }
});

// ============================================================
//  Общая функция POST на сервер
// ============================================================

async function postToServer(serverUrl, authorName, prefix, body) {
    if (!serverUrl || !String(serverUrl).trim()) {
        return { ok: false, error: "serverUrl не задан" };
    }
    if (body == null || !String(body).trim()) {
        return { ok: false, error: "пустое тело сообщения" };
    }

    const base = String(serverUrl).trim().replace(/\/+$/, "");
    const author = String(authorName || "ChromeExtension").trim();

    if (author.includes("]")) {
        return { ok: false, error: "authorName содержит недопустимый символ ']'" };
    }

    const message = `[${prefix}][${author}]${body}`;
    const encodedBody = encodeURIComponent(message);

    try {
        const resp = await fetch(base + "/", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"
            },
            body: encodedBody
        });

        if (!resp.ok) {
            return { ok: false, status: resp.status, error: "HTTP " + resp.status };
        }

        const text = await resp.text();
        if (text.startsWith("OK:")) {
            return { ok: true, status: resp.status, body: text };
        }
        return { ok: false, status: resp.status, error: "Ответ сервера: " + text };
    } catch (e) {
        return { ok: false, error: e && e.message ? e.message : String(e) };
    }
}

// ============================================================
//  Отправка простого текста
// ============================================================

async function sendToServer(serverUrl, authorName, text) {
    if (!text || !String(text).trim()) {
        return { ok: false, error: "пустой текст" };
    }
    return postToServer(serverUrl, authorName, "RECOGNIZED", String(text));
}

// ============================================================
//  Отправка RICH (текст + картинки)
// ============================================================

async function sendRichToServer(serverUrl, authorName, text, images) {
    const imagesClean = Array.isArray(images) ? images.map(img => ({
        id: img && img.id ? String(img.id) : "",
        alt: img && img.alt ? String(img.alt) : "",
        base64: img && img.base64 ? String(img.base64) : "",
        width: img && img.width ? Number(img.width) : 0,
        height: img && img.height ? Number(img.height) : 0
    })).filter(i => i.base64) : [];

    if ((!text || !String(text).trim()) && imagesClean.length === 0) {
        return { ok: false, error: "пустое сообщение" };
    }

    const payload = {
        text: text == null ? "" : String(text),
        images: imagesClean
    };
    return postToServer(serverUrl, authorName, "RICH", JSON.stringify(payload));
}

// ============================================================
//  Отправка DOC (итоговый документ: промпт + текст + картинки)
// ============================================================

async function sendDocumentToServer(serverUrl, authorName, prompt, text, images) {
    const imagesClean = Array.isArray(images) ? images.map(img => ({
        id: img && img.id ? String(img.id) : "",
        alt: img && img.alt ? String(img.alt) : "",
        base64: img && img.base64 ? String(img.base64) : "",
        width: img && img.width ? Number(img.width) : 0,
        height: img && img.height ? Number(img.height) : 0
    })).filter(i => i.base64) : [];

    if ((!text || !String(text).trim()) && imagesClean.length === 0) {
        return { ok: false, error: "пустой документ (нет ни текста, ни картинок)" };
    }

    const payload = {
        prompt: prompt == null ? "" : String(prompt),
        text: text == null ? "" : String(text),
        images: imagesClean
    };
    return postToServer(serverUrl, authorName, "DOC", JSON.stringify(payload));
}

// ============================================================
//  Отправка одного изображения
// ============================================================

async function sendImageToServer(serverUrl, authorName, base64) {
    if (!base64 || !String(base64).trim()) {
        return { ok: false, error: "пустые данные изображения" };
    }
    return postToServer(serverUrl, authorName, "IMAGE", String(base64));
}

// ============================================================
//  Захват области видимой вкладки (скриншот → кроп → base64)
// ============================================================

function captureVisibleTabPng() {
    return new Promise((resolve, reject) => {
        try {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                const tab = tabs && tabs[0];
                if (!tab || tab.windowId === undefined) {
                    reject(new Error("Нет активной вкладки"));
                    return;
                }
                chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }, (dataUrl) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                    } else if (!dataUrl) {
                        reject(new Error("captureVisibleTab вернул пустой результат"));
                    } else {
                        resolve(dataUrl);
                    }
                });
            });
        } catch (e) {
            reject(e);
        }
    });
}

async function captureAndCrop(rect, dpr) {
    if (!rect || rect.w < 1 || rect.h < 1) {
        return { ok: false, error: "Некорректный прямоугольник" };
    }
    const scale = (dpr && dpr > 0) ? dpr : 1;

    const dataUrl = await captureVisibleTabPng();
    const blob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(blob);

    const sx = Math.max(0, Math.round(rect.x * scale));
    const sy = Math.max(0, Math.round(rect.y * scale));

    let sw = Math.round(rect.w * scale);
    let sh = Math.round(rect.h * scale);

    if (sx >= bitmap.width || sy >= bitmap.height) {
        return { ok: false, error: "Область за пределами изображения" };
    }
    sw = Math.max(1, Math.min(sw, bitmap.width - sx));
    sh = Math.max(1, Math.min(sh, bitmap.height - sy));

    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);

    const outBlob = await canvas.convertToBlob({ type: "image/png" });
    const buffer = await outBlob.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);

    return { ok: true, base64: base64, width: sw, height: sh };
}

// ============================================================
//  Загрузка изображения по URL → base64
//  Для SVG возвращает сырой base64 + mime='image/svg+xml',
//  чтобы content.js растеризовал его через canvas.
// ============================================================

async function fetchImageBase64(url) {
    if (!url || !String(url).trim()) {
        return { ok: false, error: "пустой url" };
    }

    const cleanUrl = String(url).trim();

    if (cleanUrl.startsWith("data:image/")) {
        const comma = cleanUrl.indexOf(",");
        if (comma < 0) return { ok: false, error: "некорректный data URL" };
        const header = cleanUrl.substring(0, comma).toLowerCase();
        const mime = header.includes("svg") ? "image/svg+xml" : "";
        return { ok: true, base64: cleanUrl.substring(comma + 1), width: 0, height: 0, mime: mime };
    }

    let resp;
    try {
        resp = await fetch(cleanUrl, { credentials: "include" });
        if (!resp.ok) {
            resp = await fetch(cleanUrl);
        }
    } catch (e) {
        try {
            resp = await fetch(cleanUrl);
        } catch (e2) {
            return { ok: false, error: "fetch: " + (e2 && e2.message ? e2.message : String(e2)) };
        }
    }

    if (!resp.ok) {
        return { ok: false, error: "HTTP " + resp.status };
    }

    const blob = await resp.blob();
    const blobType = (blob.type || "").toLowerCase();

    if (blobType.includes("svg") || cleanUrl.toLowerCase().includes(".svg")) {
        const buffer = await blob.arrayBuffer();
        const base64 = arrayBufferToBase64(buffer);
        return { ok: true, base64: base64, width: 0, height: 0, mime: "image/svg+xml" };
    }

    let bitmap;
    try {
        bitmap = await createImageBitmap(blob);
    } catch (e) {
        const buffer = await blob.arrayBuffer();
        const base64 = arrayBufferToBase64(buffer);
        return { ok: true, base64: base64, width: 0, height: 0, mime: blobType };
    }

    const maxSide = 1600;
    let w = bitmap.width;
    let h = bitmap.height;
    let dw = w;
    let dh = h;

    if (Math.max(w, h) > maxSide) {
        const scale = maxSide / Math.max(w, h);
        dw = Math.max(1, Math.round(w * scale));
        dh = Math.max(1, Math.round(h * scale));
    }

    const canvas = new OffscreenCanvas(dw, dh);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, dw, dh);

    const outBlob = await canvas.convertToBlob({ type: "image/png" });
    const buffer = await outBlob.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);

    return { ok: true, base64: base64, width: dw, height: dh, mime: "image/png" };
}

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
        binary += String.fromCharCode.apply(null, sub);
    }
    return btoa(binary);
}