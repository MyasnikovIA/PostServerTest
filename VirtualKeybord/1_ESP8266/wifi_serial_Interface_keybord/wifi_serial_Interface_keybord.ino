#include <Wire.h>
#include <ESP8266WiFi.h>
#include <WiFiClient.h>
#include <WiFiServer.h>
#include <EEPROM.h>

// ============================================================
//  Константы
// ============================================================

#define SLAVE_ADDR          18
#define EEPROM_SIZE         512
#define EEPROM_MAGIC_LO     0
#define EEPROM_MAGIC_HI     1
#define EEPROM_LEN_LO       2
#define EEPROM_LEN_HI       3
#define EEPROM_DATA         4
#define CONFIG_MAGIC        0xCAFE

// Протокол кадров
#define FRAME_START_HOST    0xAA   // Java -> ESP
#define FRAME_START_DEV     0xAB   // ESP  -> Java

// Команды
#define CMD_SET_CONFIG      0x01
#define CMD_GET_CONFIG      0x02
#define CMD_RESET_CONFIG    0x03
#define CMD_REBOOT          0x04

// Статусы ответа
#define STATUS_OK           0x00
#define STATUS_ERROR        0x01

// ============================================================
//  Конфиг
// ============================================================

struct Config {
  String wifiMode;        // "sta" | "ap"
  String staSsid;
  String staPassword;
  String apSsid;
  String apPassword;
  int    apChannel;
  int    tcpPort;
};

Config cfg;
WiFiServer* tcpServer = nullptr;
int         serverPort = -1;   // порт, на котором сейчас слушаем (-1 = не запущен)

// ============================================================
//  State machine для приёма кадров по Serial
// ============================================================

enum SerialState { ST_IDLE, ST_CMD, ST_LEN_HI, ST_LEN_LO, ST_PAYLOAD };
SerialState serState = ST_IDLE;
uint8_t  serCmd  = 0;
uint16_t serLen  = 0;
uint16_t serGot  = 0;
String   serPayload;

// ============================================================
//  Defaults / load / save / parse / serialize
// ============================================================

void setDefaults() {
  cfg.wifiMode     = "sta";
  cfg.staSsid      = "ELTEX-87A2";
  cfg.staPassword  = "GP08004568";
  cfg.apSsid       = "ESP_Keyboard";
  cfg.apPassword   = "12345678";
  cfg.apChannel    = 1;
  cfg.tcpPort      = 8200;
}

void parseConfig(const String& text) {
  int start = 0;
  while (start < text.length()) {
    int end = text.indexOf('\n', start);
    if (end == -1) end = text.length();
    String line = text.substring(start, end);
    line.trim();
    if (line.length() > 0) {
      int eq = line.indexOf('=');
      if (eq > 0) {
        String key   = line.substring(0, eq);
        String value = line.substring(eq + 1);
        key.trim();
        value.trim();
        if      (key == "wifiMode")     cfg.wifiMode    = value;
        else if (key == "staSsid")      cfg.staSsid     = value;
        else if (key == "staPassword")  cfg.staPassword = value;
        else if (key == "apSsid")       cfg.apSsid      = value;
        else if (key == "apPassword")   cfg.apPassword  = value;
        else if (key == "apChannel")    cfg.apChannel   = value.toInt();
        else if (key == "tcpPort")      cfg.tcpPort     = value.toInt();
        // прочие поля (wifiStatus, ip) игнорируем
      }
    }
    start = end + 1;
  }

  // Валидация
  if (cfg.wifiMode != "sta" && cfg.wifiMode != "ap") cfg.wifiMode = "sta";
  if (cfg.apChannel < 1 || cfg.apChannel > 13)       cfg.apChannel = 1;
  if (cfg.tcpPort < 1 || cfg.tcpPort > 65535)        cfg.tcpPort = 8200;
}

const char* wifiStatusName() {
  if (cfg.wifiMode == "ap") {
    return (WiFi.softAPIP() != IPAddress(0, 0, 0, 0)) ? "AP_Active" : "AP_Starting";
  }
  switch (WiFi.status()) {
    case WL_IDLE_STATUS:     return "Idle";
    case WL_NO_SSID_AVAIL:   return "NoSSID";
    case WL_SCAN_COMPLETED:  return "ScanDone";
    case WL_CONNECTED:       return "Connected";
    case WL_CONNECT_FAILED:  return "ConnectFailed";
    case WL_CONNECTION_LOST: return "ConnectionLost";
    case WL_DISCONNECTED:    return "Disconnected";
    default:                 return "Unknown";
  }
}

String currentIp() {
  if (cfg.wifiMode == "ap") return WiFi.softAPIP().toString();
  if (WiFi.status() == WL_CONNECTED) return WiFi.localIP().toString();
  return "0.0.0.0";
}

String serializeConfig() {
  String s;
  s.reserve(320);
  s += "wifiMode="    + cfg.wifiMode    + "\n";
  s += "staSsid="     + cfg.staSsid     + "\n";
  s += "staPassword=" + cfg.staPassword + "\n";
  s += "apSsid="      + cfg.apSsid      + "\n";
  s += "apPassword="  + cfg.apPassword  + "\n";
  s += "apChannel="   + String(cfg.apChannel) + "\n";
  s += "tcpPort="     + String(cfg.tcpPort)   + "\n";

  // Доп. инфо для GUI (не конфиг)
  s += "wifiStatus="  + String(wifiStatusName()) + "\n";
  s += "ip="          + currentIp() + "\n";
  return s;
}

void saveConfig() {
  String s = serializeConfig();
  uint16_t len = s.length();
  if (len > EEPROM_SIZE - EEPROM_DATA) {
    len = EEPROM_SIZE - EEPROM_DATA;
  }

  EEPROM.write(EEPROM_MAGIC_LO, CONFIG_MAGIC & 0xFF);
  EEPROM.write(EEPROM_MAGIC_HI, (CONFIG_MAGIC >> 8) & 0xFF);
  EEPROM.write(EEPROM_LEN_LO,   len & 0xFF);
  EEPROM.write(EEPROM_LEN_HI,   (len >> 8) & 0xFF);
  for (uint16_t i = 0; i < len; i++) {
    EEPROM.write(EEPROM_DATA + i, (uint8_t)s[i]);
  }
  EEPROM.commit();
}

bool loadConfig() {
  uint16_t magic = EEPROM.read(EEPROM_MAGIC_LO)
                 | ((uint16_t)EEPROM.read(EEPROM_MAGIC_HI) << 8);
  if (magic != CONFIG_MAGIC) return false;

  uint16_t len = EEPROM.read(EEPROM_LEN_LO)
               | ((uint16_t)EEPROM.read(EEPROM_LEN_HI) << 8);
  if (len == 0 || len > EEPROM_SIZE - EEPROM_DATA) return false;

  String s;
  s.reserve(len);
  for (uint16_t i = 0; i < len; i++) {
    s += (char)EEPROM.read(EEPROM_DATA + i);
  }
  parseConfig(s);
  return true;
}

// ============================================================
//  WiFi: применить конфиг (только переключение режима,
//  TCP-сервер поднимется лениво в loop() когда WiFi готов)
// ============================================================

void stopTcpServer() {
  if (tcpServer != nullptr) {
    tcpServer->close();
    tcpServer->stop();
    delete tcpServer;
    tcpServer = nullptr;
  }
  serverPort = -1;
}

bool wifiReady() {
  if (cfg.wifiMode == "ap") {
    return WiFi.softAPIP() != IPAddress(0, 0, 0, 0);
  }
  return WiFi.status() == WL_CONNECTED;
}

void startTcpServerIfNeeded() {
  if (!wifiReady()) return;

  // Если порт изменился — пересоздать сервер
  if (tcpServer != nullptr && serverPort != cfg.tcpPort) {
    Serial.printf("TCP port changed %d -> %d, restarting server\n",
                  serverPort, cfg.tcpPort);
    stopTcpServer();
  }

  if (tcpServer == nullptr) {
    tcpServer = new WiFiServer(cfg.tcpPort);
    tcpServer->begin();
    tcpServer->setNoDelay(true);
    serverPort = cfg.tcpPort;
    Serial.printf("TCP server started on port %d, IP=%s\n",
                  cfg.tcpPort, currentIp().c_str());
  }
}

void applyWifiConfig() {
  // Останавливаем текущий сервер
  stopTcpServer();

  Serial.printf("applyWifiConfig: mode=%s\n", cfg.wifiMode.c_str());

  // Полный сброс WiFi
  WiFi.persistent(false);
  WiFi.disconnect(true, false);  // не стирать конфиг SDK
  WiFi.mode(WIFI_OFF);
  delay(200);

  if (cfg.wifiMode == "ap") {
    WiFi.mode(WIFI_AP);
    delay(100);
    bool ok = WiFi.softAP(cfg.apSsid.c_str(),
                          cfg.apPassword.c_str(),
                          cfg.apChannel);
    Serial.printf("AP mode: %s, SSID=%s, IP=%s\n",
                  ok ? "OK" : "FAIL",
                  cfg.apSsid.c_str(),
                  WiFi.softAPIP().toString().c_str());
    // Сервер стартует в loop() когда softAPIP() != 0.0.0.0
  } else {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    delay(100);
    WiFi.begin(cfg.staSsid.c_str(), cfg.staPassword.c_str());
    Serial.printf("STA connecting to '%s' (async, wait for IP in loop)\n",
                  cfg.staSsid.c_str());
  }
}

// ============================================================
//  Ответ и обработка команд
// ============================================================

void sendResponse(uint8_t status, const String& payload) {
  uint8_t header[4] = {
    FRAME_START_DEV,
    status,
    (uint8_t)((payload.length() >> 8) & 0xFF),
    (uint8_t)(payload.length() & 0xFF)
  };
  Serial.write(header, 4);
  if (payload.length() > 0) {
    Serial.write((const uint8_t*)payload.c_str(), payload.length());
  }
}

void processConfigCommand() {
  if (serCmd == CMD_GET_CONFIG) {
    sendResponse(STATUS_OK, serializeConfig());

  } else if (serCmd == CMD_SET_CONFIG) {
    parseConfig(serPayload);
    saveConfig();
    // Отвечаем ДО applyWifiConfig — чтобы Java не ждала долгий коннект.
    // IP в ответе будет старый; актуальный пользователь увидит после повторного GET.
    sendResponse(STATUS_OK, serializeConfig());
    applyWifiConfig();

  } else if (serCmd == CMD_RESET_CONFIG) {
    setDefaults();
    saveConfig();
    sendResponse(STATUS_OK, serializeConfig());
    applyWifiConfig();

  } else if (serCmd == CMD_REBOOT) {
    sendResponse(STATUS_OK, "");
    delay(200);
    ESP.restart();

  } else {
    sendResponse(STATUS_ERROR, "Unknown command");
  }
}

// ============================================================
//  I2C: один байт в ATmega32U4
// ============================================================

void sendToI2C(uint8_t b) {
  Wire.beginTransmission(SLAVE_ADDR);
  Wire.write(b);
  byte err = Wire.endTransmission();
  if (err != 0) {
    Serial.printf("I2C error: %d (byte=0x%02X)\n", err, b);
  }
}

// ============================================================
//  State machine по Serial
// ============================================================

void handleSerialByte(uint8_t b) {
  switch (serState) {
    case ST_IDLE:
      if (b == FRAME_START_HOST) {
        serState = ST_CMD;
      } else {
        sendToI2C(b);
      }
      break;

    case ST_CMD:
      serCmd = b;
      serState = ST_LEN_HI;
      break;

    case ST_LEN_HI:
      serLen = ((uint16_t)b) << 8;
      serState = ST_LEN_LO;
      break;

    case ST_LEN_LO:
      serLen |= b;
      serGot = 0;
      serPayload = "";
      serPayload.reserve(serLen);
      if (serLen == 0) {
        processConfigCommand();
        serState = ST_IDLE;
      } else {
        serState = ST_PAYLOAD;
      }
      break;

    case ST_PAYLOAD:
      serPayload += (char)b;
      serGot++;
      if (serGot >= serLen) {
        processConfigCommand();
        serState = ST_IDLE;
      }
      break;
  }
}

void readSerialPort() {
  while (Serial.available() > 0) {
    handleSerialByte((uint8_t)Serial.read());
  }
}

// ============================================================
//  WiFi-клиент → I2C (только клавиатура)
// ============================================================

void handleWifiClient(WiFiClient& client) {
  Serial.print("WiFi client connected from ");
  Serial.println(client.remoteIP());
  while (client.connected()) {
    readSerialPort();

    while (client.available() > 0) {
      uint8_t b = (uint8_t)client.read();
      sendToI2C(b);
    }
    delay(5);
  }
  client.stop();
  Serial.println("WiFi client disconnected");
}

// ============================================================
//  Setup / loop
// ============================================================

void setup() {
  Serial.begin(9600);
  delay(500);

  Serial.println();
  Serial.println("=== ESP8266 Keyboard Bridge ===");

  EEPROM.begin(EEPROM_SIZE);
  Wire.begin();  // I2C master

  // Не даём SDK писать в свой сектор flash — используем только наш EEPROM
  WiFi.persistent(false);

  if (!loadConfig()) {
    Serial.println("No config in EEPROM — using defaults");
    setDefaults();
    saveConfig();
  } else {
    Serial.println("Config loaded from EEPROM");
  }

  applyWifiConfig();

  Serial.println("=== Ready (waiting for WiFi) ===");
}

void loop() {
  readSerialPort();

  // Ленивый старт TCP-сервера — только когда WiFi реально готов
  startTcpServerIfNeeded();

  // Приём WiFi-клиентов
  if (tcpServer != nullptr && wifiReady()) {
    WiFiClient client = tcpServer->available();
    if (client) {
      handleWifiClient(client);
    }
  }

  // Периодический лог статуса (раз в 5 сек), только когда меняется
  static unsigned long lastStatusMs = 0;
  static String lastStatusStr = "";
  if (millis() - lastStatusMs > 5000) {
    lastStatusMs = millis();
    String cur = String(wifiStatusName()) + " | IP=" + currentIp();
    if (cur != lastStatusStr) {
      lastStatusStr = cur;
      Serial.print("WiFi: ");
      Serial.println(cur);
    }
  }

  delay(5);
}
