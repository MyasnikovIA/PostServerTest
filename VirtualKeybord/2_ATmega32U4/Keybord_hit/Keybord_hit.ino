#include <Wire.h>
#include "Keyboard.h"

// I2C адрес ATmega32U4 (должен совпадать с SLAVE_ADDR в ESP8266)
#define I2C_ADDRESS 18
#define CHAR_DELAY 50

// Управляющие коды протокола (см. KeyCodes.java)
#define CODE_CAPS_LOCK  134   // переключение раскладки (Alt+Shift)
#define CODE_HOME       231   // Enter / новая строка
#define CODE_HOME_KEY   232   // клавиша Home
#define CODE_LEFT_ARROW 233   // стрелка влево (IDE-режим)
#define CODE_SPACE      32

bool isRussianMode = false;

// ============================================================
//  Переключение раскладки через Alt+Shift с задержкой,
//  чтобы ОС успела применить смену раскладки.
// ============================================================
void switchLayoutAltShift() {
  Keyboard.press(KEY_LEFT_ALT);
  Keyboard.press(KEY_LEFT_SHIFT);
  delay(80);
  Keyboard.releaseAll();
  delay(350);   // ждём, пока Windows применит раскладку
}

// ============================================================
//  Русские строчные → латинские клавиши
// ============================================================
char russianLowerToLatin(uint8_t code) {
  if (code == 108) return 'l'; // 'д' -> физическая клавиша L
  if ((code >= 140 && code <= 150) || (code >= 152 && code <= 165)) {
    return (char)(code - 43);
  }
  return 0;
}

// ============================================================
//  Русские спецсимволы → латинские клавиши
// ============================================================
char russianSpecialToLatin(uint8_t code) {
  switch (code) {
    case 183: return '[';
    case 184: return ']';
    case 186: return '\\';
    case 187: return ';';
    case 188: return '\'';
    case 189: return '`';
    case 190: return ',';
    case 191: return '.';
    case 192: return '/';
    default:  return 0;
  }
}

void handleByte(uint8_t b) {
  // ---- переключение раскладки ----
  if (b == CODE_CAPS_LOCK) {
    isRussianMode = !isRussianMode;
    switchLayoutAltShift();
    return;
  }

  // ---- Enter / новая строка ----
  if (b == CODE_HOME) {
    Keyboard.write('\n');
    delay(CHAR_DELAY);
    return;
  }

  // ---- клавиша Home ----
  if (b == CODE_HOME_KEY) {
    Keyboard.press(KEY_HOME);
    delay(20);
    Keyboard.releaseAll();
    delay(CHAR_DELAY);
    return;
  }

  // ---- стрелка влево (IDE-режим: пропустить автозакрытие) ----
  if (b == CODE_LEFT_ARROW) {
    Keyboard.press(KEY_LEFT_ARROW);
    delay(20);
    Keyboard.releaseAll();
    delay(CHAR_DELAY);
    return;
  }

  // ---- в русском режиме разбираем спец-коды ----
  if (isRussianMode) {
    char lower = russianLowerToLatin(b);
    if (lower != 0) {
      Keyboard.write(lower);
      delay(CHAR_DELAY);
      return;
    }

    char special = russianSpecialToLatin(b);
    if (special != 0) {
      Keyboard.write(special);
      delay(CHAR_DELAY);
      return;
    }
  }

  // ---- ASCII (латиница, цифры, пробел, знаки) ----
  if (b >= 32 && b <= 126) {
    Keyboard.write((char)b);
    delay(CHAR_DELAY);
  }
}

void receiveEvent(int howMany) {
  while (Wire.available() > 0) {
    handleByte((uint8_t)Wire.read());
  }
}

void setup() {
  delay(5000);
  Keyboard.begin();
  Wire.begin(I2C_ADDRESS);
  Wire.onReceive(receiveEvent);
}

void loop() {
  delay(1000);
}