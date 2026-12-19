// content/50-sse.js
// Инициализация всего content script:
//   • два SSE-соединения (main 11434 + plugin 11435)
//   • буферизация команд из MAIN world до готовности injected.js
//   • регистрация в background.js (chrome.tabs)
//   • периодический register_tab в background
// Загружается ПОСЛЕДНИМ в isolated world.
(function () {
  "use strict";

  const NS = window.__DS_CONTENT__;
  if (!NS || !NS.enabled) return;

  const TAG = NS.TAG;
  const EVT_EXEC    = NS.EVT_EXEC;
  const EVT_READY   = NS.EVT_READY;

  // ============================================================
  //  буфер команд: pending до EVT_READY из MAIN world
  // ============================================================
  let ready = false;
  const pendingCmds = [];

  function flushPending() {
    ready = true;
    while (pendingCmds.length) NS.dispatchToMain(pendingCmds.shift());
  }

  NS.dispatchToMain = function (data) {
    try {
      window.dispatchEvent(new CustomEvent(EVT_EXEC, { detail: data }));
    } catch (_) {}
  };

  NS.isContentReady = function () { return ready; };

  window.addEventListener(EVT_READY, flushPending);
  // Fallback: если MAIN world не прислал EVT_READY за 1 секунду — считаем готовым
  setTimeout(function () { if (!ready) flushPending(); }, 1000);

  // ============================================================
  //  регистрация в background.js (chrome.tabs)
  // ============================================================
  function registerWithBackground() {
    if (NS.DS_HOST !== location.hostname) return;
    try {
      chrome.runtime.sendMessage(
          { type: "register_tab", tabId: NS.TAB_ID },
          function (_resp) { /* ignore */ }
      );
    } catch (_) {}
  }

  registerWithBackground();
  setInterval(registerWithBackground, 30000);

  // ============================================================
  //  MAIN SSE (11434): /events?tabId=…
  //  Принимает команды send/… из bridge и пересылает в MAIN world
  //  через EVT_EXEC. Команды openTab/closeTab/closeAllTabs —
  //  обрабатываются локально через NS.handleTabCommand.
  // ============================================================
  let es = null;
  let reconnectTimer = null;

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connectSSE();
    }, NS.RECONNECT_MS);
  }

  function registerTabMain() {
    NS.postLog("hello", JSON.stringify({
      url: location.href,
      ua:  navigator.userAgent
    }));
    NS.dispatchToMain({ type: "getState" });
    setTimeout(function () {
      if (NS.reportModes) NS.reportModes(true);
    }, 500);
    NS.pluginRegister();

    // Прокидываем настройки в MAIN world (задержка загрузки картинок).
    try {
      window.dispatchEvent(new CustomEvent("__ds_set_config__", {
        detail: {
          imageUploadDelayMs: NS.IMAGE_UPLOAD_DELAY_MS,
          sendButtonWaitMs:   NS.SEND_BUTTON_WAIT_MS
        }
      }));
    } catch (_) {}
  }

  function connectSSE() {
    if (NS.DS_HOST !== location.hostname) return;
    if (es) { try { es.close(); } catch (_) {} es = null; }
    try {
      es = new EventSource(NS.SERVER + "/events?tabId=" + encodeURIComponent(NS.TAB_ID));
    } catch (_) { scheduleReconnect(); return; }

    es.onopen = function () {
      console.info(TAG + " EventSource connected, tabId=" + NS.TAB_ID);
      registerTabMain();
    };

    es.onerror = function () {
      try { es.close(); } catch (_) {}
      es = null;
      scheduleReconnect();
    };

    es.onmessage = function (e) {
      let data = e.data;
      try { data = JSON.parse(data); } catch (_) {}

      // Команды управления вкладками обрабатываем локально
      if (data && typeof data === "object" && (
          data.type === "openTab" ||
          data.type === "closeTab" ||
          data.type === "closeAllTabs"
      )) {
        NS.handleTabCommand(data);
        return;
      }

      // Все остальные — в MAIN world (send / setText / eval / newChat / …)
      if (!ready) { pendingCmds.push(data); return; }
      NS.dispatchToMain(data);
    };
  }

  // ============================================================
  //  PLUGIN SSE (11435): /api/plugin/events?tabId=…
  //  Служебные события: account-updated, account-deleted.
  //  (В текущей версии только логируются — как в исходнике.)
  // ============================================================
  let esPlugin = null;
  let pluginReconnectTimer = null;

  function schedulePluginReconnect() {
    if (pluginReconnectTimer) return;
    pluginReconnectTimer = setTimeout(function () {
      pluginReconnectTimer = null;
      connectPluginSSE();
    }, NS.RECONNECT_MS);
  }

  function connectPluginSSE() {
    if (NS.DS_HOST !== location.hostname) return;
    if (esPlugin) { try { esPlugin.close(); } catch (_) {} esPlugin = null; }

    try {
      esPlugin = new EventSource(
          NS.PLUGIN_SERVER + "/api/plugin/events?tabId=" + encodeURIComponent(NS.TAB_ID));
    } catch (_) { schedulePluginReconnect(); return; }

    esPlugin.onopen = function () {
      console.info(TAG + " plugin SSE connected to " + NS.PLUGIN_SERVER);
      if (!NS.isRegisterOk()) {
        NS.pluginRegister();
      }
    };

    esPlugin.onerror = function () {
      try { esPlugin.close(); } catch (_) {}
      esPlugin = null;
      schedulePluginReconnect();
    };

    esPlugin.onmessage = function (e) {
      let data = e.data;
      try { data = JSON.parse(data); } catch (_) { return; }
      if (!data || typeof data !== "object") return;

      switch (data.type) {
        case "account-updated":
          console.info(TAG + " account-updated (reason=" + data.reason + "):", data);
          break;
        case "account-deleted":
          console.warn(TAG + " account-deleted:", data.accountId);
          break;
        default:
          console.info(TAG + " plugin event:", data);
      }
    };
  }

  // ============================================================
  //  старт
  // ============================================================
  connectSSE();
  connectPluginSSE();

  console.info(TAG + " listener installed, tabId=" + NS.TAB_ID +
      ", plugin=" + NS.PLUGIN_SERVER + ", version=" + NS.PLUGIN_VERSION);
})();