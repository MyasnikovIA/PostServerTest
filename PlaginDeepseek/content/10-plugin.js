// content/10-plugin.js
// Регистрация вкладки на plugin-сервере (11435), heartbeat, unregister,
// token-limit, status, sendBye (в 11434).
// Загружается ПОСЛЕ 00-core.js.
(function () {
  "use strict";

  const NS = window.__DS_CONTENT__;
  if (!NS || !NS.enabled) return;

  const TAG = NS.TAG;

  // ============================================================
  //  состояние регистрации
  // ============================================================
  let registerOk        = false;
  let registerAttempts  = 0;
  let registerTimer     = null;

  NS.isRegisterOk = function () { return registerOk; };

  function scheduleRegisterRetry() {
    if (registerTimer) return;
    registerTimer = setTimeout(function () {
      registerTimer = null;
      if (!registerOk) NS.pluginRegister();
    }, NS.REGISTER_RETRY_MS);
  }

  // ============================================================
  //  register
  // ============================================================
  NS.pluginRegister = function () {
    registerAttempts++;
    return NS.pluginPost("/api/plugin/register", {
      tabId:         NS.TAB_ID,
      accountId:     NS.URL_ACCOUNT_ID,
      email:         NS.URL_EMAIL,
      url:           location.href,
      userAgent:     navigator.userAgent,
      pluginVersion: NS.PLUGIN_VERSION
    }).then(function (resp) {
      if (resp && resp.ok) {
        if (!registerOk) {
          registerOk = true;
          console.info(
              "%c" + TAG + " ✅ plugin registered on " + NS.PLUGIN_SERVER +
              " (tab=" + NS.TAB_ID + ", account=" + (NS.URL_ACCOUNT_ID || "—") + ")",
              "color:#2a7a2a;font-weight:bold"
          );
          if (registerTimer) {
            clearTimeout(registerTimer);
            registerTimer = null;
          }
          NS.pluginHeartbeat(true);
        } else {
          console.info(TAG + " plugin register ACK (repeat) — serverAck OK");
        }
      } else {
        console.warn(
            "%c" + TAG + " ⚠ plugin register failed " +
            "(attempt " + registerAttempts + ", server=" + NS.PLUGIN_SERVER + ")",
            "color:#a06000;font-weight:bold"
        );
        if (registerAttempts >= 3) {
          console.error(
              "%c" + TAG + " ❌ НЕ УДАЛОСЬ ЗАРЕГИСТРИРОВАТЬСЯ НА " + NS.PLUGIN_SERVER + "\n" +
              "   Проверьте:\n" +
              "     1. Запущен ли LLM_adapter_deepseek.jar (сервер 11435)\n" +
              "     2. Не блокирует ли брандмауэр порт 11435\n" +
              "     3. Открыта ли эта вкладка на chat.deepseek.com\n" +
              "   Плагин БУДЕТ ПЕРЕЗАПУСКАТЬ ПОПЫТКИ каждые " + (NS.REGISTER_RETRY_MS / 1000) + " сек.\n" +
              "   Сервер пометит этот аккаунт как PLUGIN_MISSING через 60 сек.",
              "color:#b00020;font-weight:bold"
          );
        }
        scheduleRegisterRetry();
      }
      return resp;
    });
  };

  // ============================================================
  //  heartbeat
  // ============================================================
  NS.pluginHeartbeat = function (loggedIn) {
    return NS.pluginPost("/api/plugin/heartbeat", {
      tabId:    NS.TAB_ID,
      loggedIn: !!loggedIn,
      url:      location.href
    });
  };

  // ============================================================
  //  unregister (при pagehide)
  // ============================================================
  NS.pluginUnregister = function (reason) {
    if (NS.DS_HOST !== location.hostname) return;
    try {
      const body = JSON.stringify({ tabId: NS.TAB_ID, reason: reason || "pagehide" });
      if (navigator.sendBeacon) {
        const ok = navigator.sendBeacon(
            NS.PLUGIN_SERVER + "/api/plugin/unregister",
            new Blob([body], { type: "application/json" })
        );
        if (ok) return;
      }
    } catch (_) {}
    NS.pluginPost("/api/plugin/unregister", {
      tabId: NS.TAB_ID, reason: reason || "pagehide"
    });
  };

  // ============================================================
  //  token-limit → 11435 через sendBeacon
  // ============================================================
  NS.pluginTokenLimit = function (resetOn) {
    console.warn(TAG + " plugin server notified: token-limit (resetOn=" + resetOn + ")");
    try {
      const body = JSON.stringify({
        tabId: NS.TAB_ID,
        resetOn: resetOn || ""
      });
      if (navigator.sendBeacon) {
        const ok = navigator.sendBeacon(
            NS.PLUGIN_SERVER + "/api/plugin/token-limit",
            new Blob([body], { type: "application/json" })
        );
        if (ok) return;
      }
    } catch (_) {}
    // Fallback
    NS.pluginPost("/api/plugin/token-limit", {
      tabId: NS.TAB_ID,
      resetOn: resetOn || ""
    });
  };

  // ============================================================
  //  status (для 30-modes.js — расширяет accountId/email/url)
  // ============================================================
  NS.pluginStatus = function (extra) {
    const body = Object.assign({
      tabId:     NS.TAB_ID,
      accountId: NS.URL_ACCOUNT_ID,
      email:     NS.URL_EMAIL,
      url:       location.href
    }, extra || {});
    return NS.pluginPost("/api/plugin/status", body);
  };

  // ============================================================
  //  bye (в 11434) — pagehide
  // ============================================================
  let byeSent = false;

  NS.sendBye = function (reason) {
    if (byeSent) return;
    byeSent = true;
    try {
      const body = JSON.stringify({
        level:  "bye",
        tabId:  NS.TAB_ID,
        reason: reason || "pagehide",
        text:   reason || "pagehide"
      });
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

  window.addEventListener("pagehide", function (e) {
    const reason = (e && e.persisted) ? "pagehide-persisted" : "pagehide";
    NS.sendBye(reason);
    NS.pluginUnregister(reason);
  }, { capture: true });

  // ============================================================
  //  начальная регистрация + периодический heartbeat
  // ============================================================
  NS.pluginRegister();

  setInterval(function () {
    if (registerOk) {
      NS.pluginHeartbeat(true);
    } else {
      NS.pluginRegister();
    }
  }, 25000);

  console.info(TAG + " plugin module loaded");
})();