package ru.miacomsoft;

import java.util.HashMap;
import java.util.Map;

/**
 * Таблица кодов клавиш для протокола устройства.
 *
 * Управляющие коды:
 *   134  — CAPS_LOCK / переключение раскладки (Alt+Shift)
 *   231  — Enter / новая строка (историческое имя HOME)
 *   232  — Home (курсор в начало строки)
 *   233  — Left Arrow (IDE-режим: пропустить автозакрытие)
 *   32   — Space
 *
 * Русские символы приходят через KEY_CODES_RUS (Character -> int).
 */
public class KeyCodes {
    public static final int CAPS_LOCK  = 134;
    public static final int HOME       = 231;   // Enter / новая строка
    public static final int HOME_KEY   = 232;   // настоящая клавиша Home
    public static final int LEFT_ARROW = 233;   // стрелка влево
    public static final int SPACE      = 32;

    public static final Map<Character, Integer> KEY_CODES_RUS = new HashMap<>();

    static {
        // Русские строчные — собственные коды протокола
        KEY_CODES_RUS.put('ф', 140);
        KEY_CODES_RUS.put('и', 141);
        KEY_CODES_RUS.put('с', 142);
        KEY_CODES_RUS.put('в', 143);
        KEY_CODES_RUS.put('у', 144);
        KEY_CODES_RUS.put('а', 145);
        KEY_CODES_RUS.put('п', 146);
        KEY_CODES_RUS.put('р', 147);
        KEY_CODES_RUS.put('ш', 148);
        KEY_CODES_RUS.put('о', 149);
        KEY_CODES_RUS.put('л', 150);
        // 151 — пропущен; 'д' остаётся на 108 ('l' ASCII)
        KEY_CODES_RUS.put('ь', 152);
        KEY_CODES_RUS.put('т', 153);
        KEY_CODES_RUS.put('щ', 154);
        KEY_CODES_RUS.put('з', 155);
        KEY_CODES_RUS.put('й', 156);
        KEY_CODES_RUS.put('к', 157);
        KEY_CODES_RUS.put('ы', 158);
        KEY_CODES_RUS.put('е', 159);
        KEY_CODES_RUS.put('г', 160);
        KEY_CODES_RUS.put('м', 161);
        KEY_CODES_RUS.put('ц', 162);
        KEY_CODES_RUS.put('ч', 163);
        KEY_CODES_RUS.put('н', 164);
        KEY_CODES_RUS.put('я', 165);
        KEY_CODES_RUS.put('д', 108);

        // Русские заглавные — ASCII-коды латинских заглавных (65-90)
        KEY_CODES_RUS.put('Ф', 65);
        KEY_CODES_RUS.put('И', 66);
        KEY_CODES_RUS.put('С', 67);
        KEY_CODES_RUS.put('В', 68);
        KEY_CODES_RUS.put('У', 69);
        KEY_CODES_RUS.put('А', 70);
        KEY_CODES_RUS.put('П', 71);
        KEY_CODES_RUS.put('Р', 72);
        KEY_CODES_RUS.put('Ш', 73);
        KEY_CODES_RUS.put('О', 74);
        KEY_CODES_RUS.put('Л', 75);
        KEY_CODES_RUS.put('Д', 76);
        KEY_CODES_RUS.put('Ь', 77);
        KEY_CODES_RUS.put('Т', 78);
        KEY_CODES_RUS.put('Щ', 79);
        KEY_CODES_RUS.put('З', 80);
        KEY_CODES_RUS.put('Й', 81);
        KEY_CODES_RUS.put('К', 82);
        KEY_CODES_RUS.put('Ы', 83);
        KEY_CODES_RUS.put('Е', 84);
        KEY_CODES_RUS.put('Г', 85);
        KEY_CODES_RUS.put('М', 86);
        KEY_CODES_RUS.put('Ц', 87);
        KEY_CODES_RUS.put('Ч', 88);
        KEY_CODES_RUS.put('Н', 89);
        KEY_CODES_RUS.put('Я', 90);

        // Русские спецсимволы — собственные коды
        KEY_CODES_RUS.put('-', 181);
        KEY_CODES_RUS.put('=', 182);
        KEY_CODES_RUS.put('х', 183);
        KEY_CODES_RUS.put('ъ', 184);
        KEY_CODES_RUS.put('\\', 186);
        KEY_CODES_RUS.put('ж', 187);
        KEY_CODES_RUS.put('э', 188);
        KEY_CODES_RUS.put('ё', 189);
        KEY_CODES_RUS.put('б', 190);
        KEY_CODES_RUS.put('ю', 191);
        KEY_CODES_RUS.put('.', 192);

        // Остальные русские спецсимволы
        KEY_CODES_RUS.put('Э', 34);
        KEY_CODES_RUS.put('№', 35);
        KEY_CODES_RUS.put(';', 36);
        KEY_CODES_RUS.put('%', 37);
        KEY_CODES_RUS.put('?', 38);
        KEY_CODES_RUS.put('э', 39);   // перекрыт выше (188)
        KEY_CODES_RUS.put(')', 40);
        KEY_CODES_RUS.put('(', 41);
        KEY_CODES_RUS.put('*', 42);
        KEY_CODES_RUS.put('+', 43);
        KEY_CODES_RUS.put('б', 44);   // перекрыт выше (190)
        KEY_CODES_RUS.put('ю', 46);   // перекрыт выше (191)
        KEY_CODES_RUS.put('.', 47);   // перекрыт выше (192)
        KEY_CODES_RUS.put('Ж', 58);
        KEY_CODES_RUS.put('Б', 60);
        KEY_CODES_RUS.put('Ю', 62);
        KEY_CODES_RUS.put(',', 63);
        KEY_CODES_RUS.put('"', 64);
        KEY_CODES_RUS.put(':', 94);
        KEY_CODES_RUS.put('_', 95);
        KEY_CODES_RUS.put('Х', 123);
        KEY_CODES_RUS.put('/', 124);
        KEY_CODES_RUS.put('Ъ', 125);
        KEY_CODES_RUS.put('Ё', 126);
        KEY_CODES_RUS.put('ё', 96);   // перекрыт выше (189)
    }

    public static boolean isCyrillic(char c) {
        return Character.UnicodeBlock.of(c) == Character.UnicodeBlock.CYRILLIC;
    }
}