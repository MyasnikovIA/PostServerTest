// content/00-core.js
// Guard + shared namespace + константы + BRIDGE_INFO + postLog/pluginPost
// + константы HH-сервера + настройки задержки загрузки картинок.
(function () {
  "use strict";

  const DS_HOST = "chat.deepseek.com";
  const PLUGIN_VERSION = "2.0.0";

  function isDeepSeekPage() {
    try {
      return location.protocol === "https:" && location.hostname === DS_HOST;
    } catch (_) {
      return false;
    }
  }

  if (!isDeepSeekPage()) return;
  if (window.top !== window) return;

  const NS = window.__DS_CONTENT__ = window.__DS_CONTENT__ || {};
  NS.enabled = true;

  NS.DS_HOST = DS_HOST;
  NS.PLUGIN_VERSION = PLUGIN_VERSION;
  NS.TAG = "[DS-INTERCEPT]";

  NS.CHANNEL      = "__ds_stream_chunk__";
  NS.EVT_EXEC     = "__ds_execute_cmd__";
  NS.EVT_CONSOLE  = "__ds_console__";
  NS.EVT_RESULT   = "__ds_eval_result__";
  NS.EVT_READY    = "__ds_injected_ready__";
  NS.EVT_MODE_STATE  = "__ds_mode_state__";
  NS.EVT_TOKEN_LIMIT = "__ds_token_limit__";

  NS.EVT_SEND_START = "__ds_send_start__";
  NS.EVT_SEND_END   = "__ds_send_end__";

  NS.SERVER = "http://127.0.0.1:11434";

  NS.RECONNECT_MS = 5000;
  NS.REGISTER_RETRY_MS = 8000;

  // ============================================================
  //  HH-сервер
  // ============================================================
  NS.HH_SERVER_DEFAULT = "http://192.168.131.111:9095";
  NS.HH_SERVER = NS.HH_SERVER_DEFAULT;
  NS.HH_POLL_INTERVAL_MS_DEFAULT = 5000;
  NS.HH_POLL_INTERVAL_MS = NS.HH_POLL_INTERVAL_MS_DEFAULT;
  NS.HH_ENABLED = true;

  // ============================================================
  //  Задержка загрузки картинок (мс на каждое изображение)
  //  Используется в sendToDeepSeek после attachFiles/clipboardAttach
  //  перед clickSend, чтобы кнопка «Отправить» не была ещё заблокирована.
  // ============================================================
  NS.IMAGE_UPLOAD_DELAY_MS_DEFAULT = 5000;
  NS.IMAGE_UPLOAD_DELAY_MS = NS.IMAGE_UPLOAD_DELAY_MS_DEFAULT;

  // Дополнительная подстраховка: если кнопка всё ещё заблокирована,
  // content-скрипт (или сам injected) подождёт ещё.
  NS.SEND_BUTTON_WAIT_MS_DEFAULT = 15000;
  NS.SEND_BUTTON_WAIT_MS = NS.SEND_BUTTON_WAIT_MS_DEFAULT;

  try {
    chrome.storage.local.get(
        {
          hhServer: NS.HH_SERVER_DEFAULT,
          hhEnabled: true,
          hhPollIntervalMs: NS.HH_POLL_INTERVAL_MS_DEFAULT,
          imageUploadDelayMs: NS.IMAGE_UPLOAD_DELAY_MS_DEFAULT,
          sendButtonWaitMs: NS.SEND_BUTTON_WAIT_MS_DEFAULT
        },
        function (data) {
          if (!data) return;
          NS.HH_SERVER = data.hhServer || NS.HH_SERVER_DEFAULT;
          NS.HH_ENABLED = data.hhEnabled !== false;
          NS.HH_POLL_INTERVAL_MS = Number(data.hhPollIntervalMs) ||
              NS.HH_POLL_INTERVAL_MS_DEFAULT;
          NS.IMAGE_UPLOAD_DELAY_MS = Number(data.imageUploadDelayMs) ||
              NS.IMAGE_UPLOAD_DELAY_MS_DEFAULT;
          NS.SEND_BUTTON_WAIT_MS = Number(data.sendButtonWaitMs) ||
              NS.SEND_BUTTON_WAIT_MS_DEFAULT;
          console.info(NS.TAG + " HH settings loaded: server=" +
              NS.HH_SERVER + ", enabled=" + NS.HH_ENABLED +
              ", interval=" + NS.HH_POLL_INTERVAL_MS + "ms" +
              ", imageDelay=" + NS.IMAGE_UPLOAD_DELAY_MS + "ms" +
              ", sendButtonWait=" + NS.SEND_BUTTON_WAIT_MS + "ms");
        }
    );
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      if (changes.hhServer) {
        NS.HH_SERVER = changes.hhServer.newValue || NS.HH_SERVER_DEFAULT;
      }
      if (changes.hhEnabled) {
        NS.HH_ENABLED = changes.hhEnabled.newValue !== false;
      }
      if (changes.hhPollIntervalMs) {
        NS.HH_POLL_INTERVAL_MS = Number(changes.hhPollIntervalMs.newValue) ||
            NS.HH_POLL_INTERVAL_MS_DEFAULT;
      }
      if (changes.imageUploadDelayMs) {
        NS.IMAGE_UPLOAD_DELAY_MS = Number(changes.imageUploadDelayMs.newValue) ||
            NS.IMAGE_UPLOAD_DELAY_MS_DEFAULT;
        try {
          window.dispatchEvent(new CustomEvent("__ds_set_config__", {
            detail: {
              imageUploadDelayMs: NS.IMAGE_UPLOAD_DELAY_MS,
              sendButtonWaitMs:   NS.SEND_BUTTON_WAIT_MS
            }
          }));
        } catch (_) {}
      }
      if (changes.sendButtonWaitMs) {
        NS.SEND_BUTTON_WAIT_MS = Number(changes.sendButtonWaitMs.newValue) ||
            NS.SEND_BUTTON_WAIT_MS_DEFAULT;
      }
    });
  } catch (_) {}

  // ----- TAB_ID -----
  NS.TAB_ID = "tab-" + (
      (typeof crypto !== "undefined" && crypto.randomUUID)
          ? crypto.randomUUID()
          : (Date.now() + "-" + Math.random().toString(36).slice(2, 10))
  );

  // ============================================================
  //  BRIDGE_INFO
  // ============================================================
  const BRIDGE_INFO_KEY = "__ds_bridge_info__";
  const BRIDGE_INFO = (function () {
    const params = new URLSearchParams(location.search);
    let accountId = params.get("accountId");
    let email     = params.get("email");
    let bridge    = params.get("bridge");

    if (accountId || email || bridge) {
      try {
        localStorage.setItem(BRIDGE_INFO_KEY,
            JSON.stringify({ accountId: accountId, email: email, bridge: bridge }));
      } catch (_) {}
    } else {
      try {
        const stored = localStorage.getItem(BRIDGE_INFO_KEY);
        if (stored) {
          const o = JSON.parse(stored);
          accountId = o.accountId;
          email     = o.email;
          bridge    = o.bridge;
        }
      } catch (_) {}
    }
    return {
      accountId: accountId || null,
      email:     email || null,
      bridge:    bridge || "http://127.0.0.1:11435"
    };
  })();

  NS.BRIDGE_INFO     = BRIDGE_INFO;
  NS.PLUGIN_SERVER   = BRIDGE_INFO.bridge;
  NS.URL_ACCOUNT_ID  = BRIDGE_INFO.accountId;
  NS.URL_EMAIL       = BRIDGE_INFO.email;

  // ============================================================
  //  postLog
  // ============================================================
  let postQueue = Promise.resolve();

  NS.postLog = function (level, text, streamId, streamType) {
    if (!isDeepSeekPage()) return postQueue;
    const payload = { level: level, text: text, tabId: NS.TAB_ID };
    if (streamId) payload.streamId = streamId;
    if (streamType) payload.streamType = streamType;
    const body = JSON.stringify(payload);
    postQueue = postQueue.then(function () {
      return fetch(NS.SERVER + "/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body
      }).catch(function () {});
    });
    return postQueue;
  };

  // ============================================================
  //  postTabOp
  // ============================================================
  NS.postTabOp = function (text) {
    if (!isDeepSeekPage()) return;
    try {
      const body = JSON.stringify({ level: "tab-op", text: text, tabId: NS.TAB_ID });
      if (navigator.sendBeacon) {
        const ok = navigator.sendBeacon(
            NS.SERVER + "/log",
            new Blob([body], { type: "application/json" })
        );
        if (ok) return;
      }
      fetch(NS.SERVER + "/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body,
        keepalive: true
      }).catch(function () {});
    } catch (_) {}
  };

  // ============================================================
  //  pluginPost
  // ============================================================
  NS.pluginPost = function (path, body) {
    if (!isDeepSeekPage()) return Promise.resolve(null);
    try {
      return fetch(NS.PLUGIN_SERVER + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }).then(function (resp) {
        if (!resp || !resp.ok) return null;
        return resp.json().catch(function () { return {}; });
      }).catch(function () { return null; });
    } catch (_) { return Promise.resolve(null); }
  };

  console.info(NS.TAG + " content core loaded, tabId=" + NS.TAB_ID
      + ", plugin=" + NS.PLUGIN_SERVER
      + ", version=" + PLUGIN_VERSION);
})();