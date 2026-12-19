// content/60-hh-poller.js
// Опрос PostServerHH (http://...:9095/api/pull) — забирает неподтверждённые
// сообщения [DOC]/[RICH]/[RECOGNIZED]/[IMAGE], отправляет их в DeepSeek
// через dispatchToMain({type:"send", text, files}), после успешной отправки
// подтверждает сообщение POST /api/confirm/{id}.
// Загружается ПОСЛЕ 50-sse.js (там определён NS.dispatchToMain).
(function () {
  "use strict";

  const NS = window.__DS_CONTENT__;
  if (!NS || !NS.enabled) return;

  const TAG = NS.TAG;

  // ============================================================
  //  состояния
  // ============================================================
  let pollTimer = null;
  let busy = false;
  let consecutiveErrors = 0;

  // sendId, который мы ожидаем от MAIN world
  let awaitedSendId = null;
  let awaitedSendResolve = null;
  let awaitedSendReject = null;

  // ============================================================
  //  лог
  // ============================================================
  function hhLog(level, text) {
    const msg = TAG + " [HH] " + text;
    if (level === "err") console.error(msg);
    else if (level === "warn") console.warn(msg);
    else console.info(msg);
    try { NS.postLog(level || "info", "[HH] " + text); } catch (_) {}
  }

  // ============================================================
  //  подписки на события MAIN world
  // ============================================================
  window.addEventListener(NS.EVT_SEND_START, function (evt) {
    const d = evt.detail || {};
    if (d.sendId) {
      // если мы ещё ждём — резолвим
      if (awaitedSendResolve) {
        const id = d.sendId;
        const res = awaitedSendResolve;
        awaitedSendResolve = null;
        awaitedSendReject = null;
        awaitedSendId = id;
        try { res(id); } catch (_) {}
      }
    }
  });

  window.addEventListener(NS.EVT_SEND_END, function (evt) {
    const d = evt.detail || {};
    if (!d.sendId) return;
    if (awaitedSendId && d.sendId === awaitedSendId) {
      // запоминаем результат; resolve/reject по EVT_SEND_END
      const ok = !!d.ok;
      const err = d.error || "";
      const id = d.sendId;
      awaitedSendId = null;
      if (awaitedSendReject && !ok) {
        const rej = awaitedSendReject;
        awaitedSendResolve = null;
        awaitedSendReject = null;
        try { rej(new Error(err || "send failed")); } catch (_) {}
      } else if (awaitedSendResolve) {
        const res = awaitedSendResolve;
        awaitedSendReject = null;
        awaitedSendResolve = null;
        try { res(id); } catch (_) {}
      }
    }
  });

  // ============================================================
  //  HTTP-хелперы к HH-серверу
  // ============================================================
  async function hhPull(limit) {
    const url = NS.HH_SERVER + "/api/pull?limit=" + (limit || 1);
    const resp = await fetch(url, { method: "GET", cache: "no-store" });
    if (!resp.ok) throw new Error("pull HTTP " + resp.status);
    return resp.json();
  }

  async function hhConfirm(id) {
    const url = NS.HH_SERVER + "/api/confirm/" + encodeURIComponent(String(id));
    const resp = await fetch(url, { method: "POST" });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new Error("confirm HTTP " + resp.status + " " + text);
    }
    return resp.json().catch(() => ({}));
  }

  // ============================================================
  //  отправка в DeepSeek и ожидание EVT_SEND_END
  // ============================================================
  function waitForSendStart(timeoutMs) {
    return new Promise(function (resolve, reject) {
      let settled = false;
      const timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        awaitedSendResolve = null;
        awaitedSendReject = null;
        reject(new Error("send start timeout (" + timeoutMs + "ms)"));
      }, timeoutMs || 15000);

      // Если EVT_SEND_START уже был — резолвим сразу
      // (не бывает — мы сами инициируем send; но на всякий случай)
      awaitedSendResolve = function (id) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(id);
      };
      awaitedSendReject = function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };
    });
  }

  function waitForSendEnd(sendId, timeoutMs) {
    return new Promise(function (resolve, reject) {
      let settled = false;
      const timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        awaitedSendResolve = null;
        awaitedSendReject = null;
        reject(new Error("send end timeout (" + (timeoutMs || 20000) + "ms)"));
      }, timeoutMs || 20000);

      // уже завершено раньше? см. обработчик EVT_SEND_END вверху файла
      // Если он уже обработал и очистил awaitedSendId — этот промис
      // отвалится по таймауту; это крайне маловероятно, т.к. sendId
      // мы получаем в момент EVT_SEND_START и сразу подписываемся.
      awaitedSendId = sendId;
      awaitedSendResolve = function (id) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(id);
      };
      awaitedSendReject = function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };
    });
  }

  // ============================================================
  //  преобразование сообщения → (text, files)
  // ============================================================
  function buildTextAndFiles(msg) {
    const prompt = msg.prompt || "";
    const text = msg.text || "";

    let finalText = "";
    if (prompt && text) finalText = prompt + "\n\n" + text;
    else if (prompt)     finalText = prompt;
    else if (text)       finalText = text;

    const files = [];
    const images = Array.isArray(msg.images) ? msg.images : [];
    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      if (!img || !img.base64) continue;
      const rawId = (img.id && String(img.id).trim()) || ("IMG_" + (i + 1));
      const name = rawId + ".png";
      files.push({
        name: name,
        mime: "image/png",
        size: Math.ceil((img.base64.length * 3) / 4),
        path: name,
        dataBase64: img.base64
      });
    }

    return { text: finalText, files: files };
  }

  // ============================================================
  //  обработка одного сообщения
  // ============================================================
  async function processMessage(msg) {
    hhLog("info", "processing message #" + msg.id + " type=" + msg.type +
        " prompt=" + ((msg.prompt || "").length) + "ch text=" +
        ((msg.text || "").length) + "ch images=" + (msg.images ? msg.images.length : 0));

    const { text, files } = buildTextAndFiles(msg);

    if (!text && files.length === 0) {
      hhLog("warn", "message #" + msg.id + " is empty — skipping (will confirm)");
      await hhConfirm(msg.id);
      return;
    }

    // Ждём, пока MAIN world готов (content/50-sse.js выставит)
    if (!NS.isContentReady || !NS.isContentReady()) {
      hhLog("warn", "MAIN world not ready — postponing");
      throw new Error("MAIN not ready");
    }

    const startPromise = waitForSendStart(15000);

    NS.dispatchToMain({
      type: "send",
      text: text,
      files: files,
      clipboard: false,
      skipAttach: false,
      strict: false
    });

    let sendId;
    try {
      sendId = await startPromise;
    } catch (e) {
      hhLog("err", "send start failed: " + (e && e.message ? e.message : e));
      throw e;
    }

    hhLog("info", "send started: sendId=" + sendId);

    try {
      await waitForSendEnd(sendId, 20000);
      hhLog("info", "send end OK for sendId=" + sendId);
    } catch (e) {
      hhLog("err", "send end failed for sendId=" + sendId + ": " +
          (e && e.message ? e.message : e));
      throw e;
    }

    // Подтверждаем на сервере — сообщение уйдёт из pending
    try {
      const r = await hhConfirm(msg.id);
      hhLog("info", "confirmed #" + msg.id + " → " + JSON.stringify(r));
    } catch (e) {
      hhLog("warn", "confirm failed for #" + msg.id + ": " +
          (e && e.message ? e.message : e));
      // не критично — на следующем poll сообщение вернётся и будет отправлено снова
    }
  }

  // ============================================================
  //  один тик опроса
  // ============================================================
  async function pollOnce() {
    if (busy) return;
    if (!NS.HH_ENABLED) return;

    busy = true;
    try {
      let data;
      try {
        data = await hhPull(1);
      } catch (e) {
        consecutiveErrors++;
        if (consecutiveErrors === 1 || consecutiveErrors % 10 === 0) {
          hhLog("warn", "pull failed (" + consecutiveErrors + "): " +
              (e && e.message ? e.message : e));
        }
        return;
      }
      consecutiveErrors = 0;

      if (!data || !data.ok || !Array.isArray(data.messages) ||
          data.messages.length === 0) {
        return; // пусто
      }

      const msg = data.messages[0];
      if (!msg || msg.id == null) return;

      try {
        await processMessage(msg);
      } catch (e) {
        hhLog("err", "processMessage #" + msg.id + " failed: " +
            (e && e.message ? e.message : e));
        // сообщение остаётся pending на сервере — попробуем на следующем тике
      }
    } finally {
      busy = false;
    }
  }

  // ============================================================
  //  запуск
  // ============================================================
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(pollOnce, NS.HH_POLL_INTERVAL_MS || 5000);
    // первый тик — чуть позже, чтобы MAIN world успел загрузиться
    setTimeout(pollOnce, 3000);
    hhLog("info", "poller started, server=" + NS.HH_SERVER +
        ", interval=" + (NS.HH_POLL_INTERVAL_MS || 5000) + "ms");
  }

  // Перезапуск при смене интервала / сервера
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      if (changes.hhPollIntervalMs || changes.hhEnabled) {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        startPolling();
      }
    });
  } catch (_) {}

  if (NS.DS_HOST === location.hostname) {
    startPolling();
  }

  console.info(TAG + " HH poller module loaded");
})();