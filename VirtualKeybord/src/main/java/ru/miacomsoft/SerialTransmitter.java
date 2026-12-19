package ru.miacomsoft;

import com.fazecast.jSerialComm.SerialPort;

import javax.swing.*;
import javax.swing.event.DocumentEvent;
import javax.swing.event.DocumentListener;
import javax.swing.text.AbstractDocument;
import javax.swing.text.AttributeSet;
import javax.swing.text.BadLocationException;
import javax.swing.text.DefaultHighlighter;
import javax.swing.text.DocumentFilter;
import javax.swing.text.Highlighter;
import java.awt.*;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Random;
import java.util.concurrent.atomic.AtomicBoolean;

import static ru.miacomsoft.KeyCodes.CAPS_LOCK;
import static ru.miacomsoft.KeyCodes.HOME;
import static ru.miacomsoft.KeyCodes.HOME_KEY;
import static ru.miacomsoft.KeyCodes.LEFT_ARROW;
import static ru.miacomsoft.KeyCodes.KEY_CODES_RUS;
import static ru.miacomsoft.KeyCodes.isCyrillic;

public class SerialTransmitter extends JFrame {
    private static final byte CAPS_LOCK_B  = (byte) CAPS_LOCK;
    private static final byte HOME_B       = (byte) HOME;
    private static final int  DEFAULT_TCP_TIMEOUT_MS = 5000;

    private static final long ATMEGA_CHAR_DELAY_MS = 50;
    private static final long LAYOUT_SWITCH_MS     = 600;
    private static final int  LARGE_TEXT_WARN      = 5000;

    /**
     * Дополнительная пауза после Enter (HOME), чтобы ОС/приложение
     * гарантированно обработали переход на новую строку до отправки
     * Home (HOME_KEY) и первого символа следующей строки.
     */
    private static final long ENTER_EXTRA_PAUSE_MS = 200;

    // ---------- COM ----------
    private final JComboBox<String> portComboBox = new JComboBox<>();
    private final JButton refreshButton = new JButton("Обновить");
    private final JButton espSettingsButton = new JButton("⚙ Настройки ESP");

    // ---------- WiFi ----------
    private final JTextField wifiIpField   = new JTextField("192.168.131.196", 15);
    private final JTextField wifiPortField = new JTextField("8200", 6);

    // ---------- Выбор транспорта ----------
    private final JRadioButton comRadio  = new JRadioButton("COM-порт", true);
    private final JRadioButton wifiRadio = new JRadioButton("WiFi (TCP)");
    private final JPanel paramsPanel = new JPanel(new CardLayout());

    // ---------- Общее ----------
    private final JTextArea messageTextArea = new JTextArea();
    private final JButton pauseButton  = new JButton("Пауза");
    private final JButton stopButton   = new JButton("Стоп");
    private final JButton startButton  = new JButton("Старт");
    private final JLabel  lineNumberLabel = new JLabel("Строка: 0");
    private final JLabel  etaLabel        = new JLabel("Осталось: —");
    private final JProgressBar progressBar = new JProgressBar(0, 1000);
    private final JSpinner speedSpinner   = new JSpinner(new SpinnerNumberModel(70, 1, 1000, 1));

    // ---------- Опции ----------
    private final JCheckBox homeAfterEnterCheck = new JCheckBox("Home после Enter", false);
    private final JCheckBox ideModeCheck        = new JCheckBox("IDE-режим (пропуск автозакрытия)", false);
    private final JCheckBox humanTypingCheck    = new JCheckBox("Живой набор (задержки человека)", false);

    // ---------- Состояние ----------
    private Transport transport;
    private Thread transmissionThread;
    private final AtomicBoolean isPaused  = new AtomicBoolean(false);
    private final AtomicBoolean isStopped = new AtomicBoolean(false);
    private volatile boolean isEnglish = true;
    private volatile int transmissionSpeed = 70;
    private final Random random = new Random();

    // ---------- Визуализация отправки ----------
    private final Highlighter.HighlightPainter sentPainter =
            new DefaultHighlighter.DefaultHighlightPainter(new Color(215, 215, 215));

    /** Количество символов, реально отправленных в устройство. */
    private volatile int transmittedChars = 0;

    /** Флаг «хвост отредактирован пользователем». */
    private volatile boolean tailEdited = false;

    /** Флаг: изменение документа вызвано программно (подсветка). */
    private volatile boolean applyingHighlight = false;

    private int lastHighlightedSent = -1;

    // ---------- ETA (адаптивная) ----------
    private volatile boolean transmitting    = false;
    private volatile long    estimatedTotalMs = 0;
    private volatile long    estimatedDoneMs  = 0;
    private volatile int     totalCharsCount  = 0;

    private volatile long startNanos          = 0;
    private volatile long pausedNanos         = 0;
    private volatile long pauseStartedNanos   = 0;

    private final Timer uiTimer = new Timer(200, e -> updateProgressUi());

    public SerialTransmitter() {
        setTitle("Serial Transmitter");
        setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
        setSize(800, 620);
        setLocationRelativeTo(null);
        initComponents();
        layoutComponents();
        refreshPorts();
        installDocumentFilter();
        installDocumentListener();
        uiTimer.start();
        setVisible(true);
    }

    // ============================================================
    //  UI: инициализация / раскладка
    // ============================================================

    private void initComponents() {
        pauseButton.addActionListener(e -> togglePause());
        stopButton.addActionListener(e  -> stopTransmission());
        startButton.addActionListener(e -> startTransmission());
        refreshButton.addActionListener(e -> refreshPorts());
        espSettingsButton.addActionListener(e -> openEspSettings());

        ButtonGroup bg = new ButtonGroup();
        bg.add(comRadio);
        bg.add(wifiRadio);

        comRadio.addActionListener(e  -> showTransportPanel("COM"));
        wifiRadio.addActionListener(e -> showTransportPanel("WiFi"));

        progressBar.setStringPainted(true);
        progressBar.setString("0%");
        progressBar.setPreferredSize(new Dimension(500, 18));

        updateButtonStates(false);
    }

    private void showTransportPanel(String name) {
        ((CardLayout) paramsPanel.getLayout()).show(paramsPanel, name);
    }

    private void openEspSettings() {
        WifiConfigDialog dlg = new WifiConfigDialog(this);
        dlg.setVisible(true);
    }

    private void layoutComponents() {
        setLayout(new BorderLayout(10, 10));

        JPanel topContainer = new JPanel();
        topContainer.setLayout(new BoxLayout(topContainer, BoxLayout.Y_AXIS));

        JPanel transportRow = new JPanel(new FlowLayout(FlowLayout.LEFT));
        transportRow.add(new JLabel("Транспорт:"));
        transportRow.add(comRadio);
        transportRow.add(wifiRadio);
        transportRow.add(Box.createHorizontalStrut(20));
        transportRow.add(espSettingsButton);
        topContainer.add(transportRow);

        JPanel comPanel = new JPanel(new FlowLayout(FlowLayout.LEFT));
        comPanel.add(new JLabel("COM порт:"));
        comPanel.add(portComboBox);
        comPanel.add(refreshButton);

        JPanel wifiPanel = new JPanel(new FlowLayout(FlowLayout.LEFT));
        wifiPanel.add(new JLabel("IP:"));
        wifiPanel.add(wifiIpField);
        wifiPanel.add(new JLabel("Порт:"));
        wifiPanel.add(wifiPortField);

        paramsPanel.add(comPanel,  "COM");
        paramsPanel.add(wifiPanel, "WiFi");
        topContainer.add(paramsPanel);

        JPanel speedRow = new JPanel(new FlowLayout(FlowLayout.LEFT));
        speedRow.add(new JLabel("Скорость (мс задержки между байтами):"));
        speedRow.add(speedSpinner);
        topContainer.add(speedRow);

        JPanel optionsRow = new JPanel(new FlowLayout(FlowLayout.LEFT));
        optionsRow.add(homeAfterEnterCheck);
        optionsRow.add(ideModeCheck);
        optionsRow.add(humanTypingCheck);
        topContainer.add(optionsRow);

        JPanel bottomContainer = new JPanel(new BorderLayout(5, 5));

        JPanel buttonPanel = new JPanel(new FlowLayout(FlowLayout.CENTER, 10, 5));
        buttonPanel.add(startButton);
        buttonPanel.add(pauseButton);
        buttonPanel.add(stopButton);
        bottomContainer.add(buttonPanel, BorderLayout.NORTH);

        JPanel statusPanel = new JPanel(new BorderLayout(5, 4));
        JPanel labelsRow = new JPanel(new FlowLayout(FlowLayout.CENTER, 15, 0));
        labelsRow.add(lineNumberLabel);
        labelsRow.add(etaLabel);
        statusPanel.add(labelsRow, BorderLayout.NORTH);
        statusPanel.add(progressBar, BorderLayout.SOUTH);
        bottomContainer.add(statusPanel, BorderLayout.SOUTH);

        add(topContainer,                     BorderLayout.NORTH);
        add(new JScrollPane(messageTextArea), BorderLayout.CENTER);
        add(bottomContainer,                  BorderLayout.SOUTH);
        ((JComponent) getContentPane()).setBorder(
                BorderFactory.createEmptyBorder(10, 10, 10, 10));
    }

    private void refreshPorts() {
        portComboBox.removeAllItems();
        for (SerialPort p : SerialPort.getCommPorts()) {
            portComboBox.addItem(p.getSystemPortName());
        }
    }

    // ============================================================
    //  Визуализация: фильтр, слушатель, подсветка
    // ============================================================

    private void installDocumentFilter() {
        AbstractDocument doc = (AbstractDocument) messageTextArea.getDocument();
        doc.setDocumentFilter(new DocumentFilter() {
            @Override
            public void insertString(FilterBypass fb, int offset,
                                     String string, AttributeSet attr)
                    throws BadLocationException {
                if (offset < getLockedPosition()) return;
                super.insertString(fb, offset, prepareMessage(string), attr);
            }

            @Override
            public void remove(FilterBypass fb, int offset, int length)
                    throws BadLocationException {
                if (offset < getLockedPosition()) return;
                super.remove(fb, offset, length);
            }

            @Override
            public void replace(FilterBypass fb, int offset, int length,
                                String text, AttributeSet attrs)
                    throws BadLocationException {
                if (offset < getLockedPosition()) return;
                super.replace(fb, offset, length, prepareMessage(text), attrs);
            }
        });
    }

    private int getLockedPosition() {
        if (!transmitting || !isPaused.get()) return 0;
        int docLen = messageTextArea.getDocument().getLength();
        int lock = transmittedChars;
        if (lock < 0) lock = 0;
        if (lock > docLen) lock = docLen;
        return lock;
    }

    private void installDocumentListener() {
        messageTextArea.getDocument().addDocumentListener(new DocumentListener() {
            @Override public void insertUpdate(DocumentEvent e)  { onTextChanged(); }
            @Override public void removeUpdate(DocumentEvent e)  { onTextChanged(); }
            @Override public void changedUpdate(DocumentEvent e) { /* ignore */ }
        });
    }

    private void onTextChanged() {
        if (applyingHighlight) return;
        if (!transmitting) return;
        tailEdited = true;
        applySentHighlight(transmittedChars);
    }

    private void applySentHighlight(int sentChars) {
        Highlighter h = messageTextArea.getHighlighter();
        int docLen = messageTextArea.getDocument().getLength();
        int s = Math.max(0, Math.min(sentChars, docLen));

        applyingHighlight = true;
        try {
            h.removeAllHighlights();
            if (s > 0) {
                h.addHighlight(0, s, sentPainter);
            }
        } catch (BadLocationException ignored) {
        } finally {
            applyingHighlight = false;
        }
        messageTextArea.repaint();
    }

    private void clearSentHighlight() {
        applyingHighlight = true;
        try {
            messageTextArea.getHighlighter().removeAllHighlights();
        } finally {
            applyingHighlight = false;
        }
        messageTextArea.repaint();
    }

    // ============================================================
    //  Запуск / остановка
    // ============================================================

    private synchronized void startTransmission() {
        if (transmissionThread != null && transmissionThread.isAlive()) return;

        String raw = messageTextArea.getText();
        if (raw.isEmpty()) {
            JOptionPane.showMessageDialog(this, "Введите текст для отправки!");
            return;
        }

        String prepared = prepareMessage(raw);
        if (prepared.isEmpty()) {
            JOptionPane.showMessageDialog(this, "Нет текста для отправки после очистки!");
            return;
        }

        // Синхронно приводим JTextArea к prepared, чтобы индексы transmittedChars
        // и подсветки точно совпадали с текстом документа (без \r и \t).
        if (!prepared.equals(raw)) {
            applyingHighlight = true;
            try {
                messageTextArea.setText(prepared);
            } finally {
                applyingHighlight = false;
            }
        }

        if (prepared.length() > LARGE_TEXT_WARN) {
            int ans = JOptionPane.showConfirmDialog(this,
                    "Текст очень большой: " + prepared.length() + " символов.\n"
                            + "При текущих настройках набор может занять десятки минут.\n"
                            + "Продолжить?",
                    "Большой текст", JOptionPane.YES_NO_OPTION, JOptionPane.WARNING_MESSAGE);
            if (ans != JOptionPane.YES_OPTION) return;
        }

        if (comRadio.isSelected()) {
            String portName = (String) portComboBox.getSelectedItem();
            if (portName == null) {
                JOptionPane.showMessageDialog(this, "Выберите COM порт!");
                return;
            }
            transport = new SerialTransport(portName);
        } else {
            String ip = wifiIpField.getText().trim();
            String portStr = wifiPortField.getText().trim();
            if (ip.isEmpty() || portStr.isEmpty()) {
                JOptionPane.showMessageDialog(this, "Укажите IP и порт WiFi-сервера!");
                return;
            }
            int portNum;
            try {
                portNum = Integer.parseInt(portStr);
                if (portNum < 1 || portNum > 65535) throw new NumberFormatException();
            } catch (NumberFormatException e) {
                JOptionPane.showMessageDialog(this, "Порт должен быть числом 1..65535");
                return;
            }
            transport = new WifiTransport(ip, portNum);
        }

        try {
            transport.open();
        } catch (Exception e) {
            JOptionPane.showMessageDialog(this,
                    "Не удалось открыть соединение: " + e.getMessage(),
                    "Ошибка", JOptionPane.ERROR_MESSAGE);
            transport = null;
            return;
        }

        transmissionSpeed = (Integer) speedSpinner.getValue();
        isStopped.set(false);
        isPaused.set(false);
        isEnglish = true;

        transmittedChars = 0;
        tailEdited = false;
        lastHighlightedSent = 0;
        clearSentHighlight();

        final boolean homeAfterEnter = homeAfterEnterCheck.isSelected();
        final boolean ideMode        = ideModeCheck.isSelected();
        final boolean humanTyping    = humanTypingCheck.isSelected();

        final long[] humanDelays = humanTyping
                ? generateHumanDelays(prepared.length(), random)
                : new long[prepared.length()];

        final long[] cumulativeMs = buildCumulativeEstimates(
                prepared, homeAfterEnter, ideMode, humanTyping, transmissionSpeed, humanDelays);
        final long totalMs = cumulativeMs[cumulativeMs.length - 1];

        estimatedTotalMs = totalMs;
        estimatedDoneMs  = 0;
        totalCharsCount  = prepared.length();

        startNanos        = System.nanoTime();
        pausedNanos       = 0;
        pauseStartedNanos = 0;
        transmitting      = true;

        progressBar.setValue(0);
        progressBar.setString("0%");
        etaLabel.setText("Осталось: " + formatDuration(totalMs)
                + " | Символов: " + totalCharsCount);

        updateButtonStates(true);

        final String preparedCopy = prepared;
        transmissionThread = new Thread(() -> {
            boolean completedNormally = false;
            try {
                transmitMessage(preparedCopy, cumulativeMs, humanDelays,
                        homeAfterEnter, ideMode, humanTyping);
                completedNormally = !isStopped.get();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                SwingUtilities.invokeLater(() ->
                        JOptionPane.showMessageDialog(this,
                                "Ошибка передачи: " + e.getMessage(),
                                "Ошибка", JOptionPane.ERROR_MESSAGE));
            } finally {
                transmitting = false;

                transmittedChars = 0;
                tailEdited = false;
                SwingUtilities.invokeLater(() -> {
                    clearSentHighlight();
                    messageTextArea.setEditable(true);
                });

                if (!isEnglish && transport != null) {
                    try { transport.write(CAPS_LOCK_B); } catch (Exception ignored) {}
                }

                final boolean completed = completedNormally;
                SwingUtilities.invokeLater(() -> {
                    updateButtonStates(false);
                    lineNumberLabel.setText("Строка: 0");

                    if (isStopped.get()) {
                        etaLabel.setText("Остановлено");
                    } else if (completed) {
                        estimatedDoneMs = estimatedTotalMs;
                        progressBar.setValue(1000);
                        progressBar.setString("100%");
                        etaLabel.setText("Готово");
                    } else {
                        etaLabel.setText("Прервано");
                    }

                    if (transport != null) {
                        try { transport.close(); } catch (Exception ignored) {}
                        transport = null;
                    }
                });
            }
        }, "SerialTransmitter");
        transmissionThread.start();
    }

    private static String prepareMessage(String message) {
        if (message == null) return "";
        StringBuilder sb = new StringBuilder(message.length());
        for (int i = 0; i < message.length(); i++) {
            char c = message.charAt(i);
            if (c == '\t') sb.append("    ");
            else if (c == '\n') sb.append('\n');
            else if (c >= 32 && c != 127) sb.append(c);
        }
        return sb.toString();
    }

    // ============================================================
    //  Генерация «человеческих» задержек
    // ============================================================

    private static long[] generateHumanDelays(int charCount, Random random) {
        long[] delays = new long[charCount];
        for (int i = 0; i < charCount; i++) {
            long d = 20 + random.nextInt(60);
            if (random.nextInt(100) < 10) {
                d += 150 + random.nextInt(250);
            }
            delays[i] = d;
        }
        return delays;
    }

    // ============================================================
    //  Предварительный расчёт ETA
    // ============================================================

    private static long[] buildCumulativeEstimates(String message,
                                                   boolean homeAfterEnter,
                                                   boolean ideMode,
                                                   boolean humanTyping,
                                                   int speed,
                                                   long[] humanDelays) {
        char[] chars = message.toCharArray();
        long[] cum = new long[chars.length + 1];

        long byteMs = Math.max(speed, ATMEGA_CHAR_DELAY_MS);

        boolean isEnglishLocal = true;
        Deque<Character> expectedClosing = new ArrayDeque<>();
        char prevSourceChar = 0;
        long total = 0;

        for (int i = 0; i < chars.length; i++) {
            long step = 0;
            char c = chars[i];

            if (c == '\n') {
                step += byteMs;                    // HOME (Enter)
                step += ENTER_EXTRA_PAUSE_MS;      // доп. пауза после Enter
                if (homeAfterEnter) step += byteMs; // HOME_KEY
                if (humanTyping) step += humanDelays[i];
                prevSourceChar = c;
                total += step;
                cum[i + 1] = total;
                continue;
            }

            boolean cyr = isCyrillic(c);
            boolean isNumero = (c == '№');
            boolean needRussian = cyr || isNumero;

            if (needRussian) {
                if (isEnglishLocal) {
                    step += LAYOUT_SWITCH_MS + byteMs;
                    isEnglishLocal = false;
                }
            } else {
                char checkChar = c;
                if (checkChar > 255) {
                    Character mapped = mapSpecialChar(checkChar);
                    if (mapped != null) checkChar = mapped;
                }
                if (!isEnglishLocal && needsEnglishLayout(checkChar)) {
                    step += LAYOUT_SWITCH_MS + byteMs;
                    isEnglishLocal = true;
                }
            }

            boolean skippedByIde = false;
            if (ideMode && !needRussian) {
                char checkChar = c;
                if (checkChar > 255) {
                    Character mapped = mapSpecialChar(checkChar);
                    if (mapped != null) checkChar = mapped;
                }
                boolean escaped = (prevSourceChar == '\\');
                if (!escaped && checkChar <= 255) {
                    if (isQuote(checkChar)) {
                        if (!expectedClosing.isEmpty() && expectedClosing.peek() == checkChar) {
                            expectedClosing.pop();
                            skippedByIde = true;
                        } else {
                            expectedClosing.push(checkChar);
                        }
                    } else if (isOpeningBracket(checkChar)) {
                        expectedClosing.push(closingFor(checkChar));
                    } else if (isClosingBracket(checkChar)) {
                        if (!expectedClosing.isEmpty() && expectedClosing.peek() == checkChar) {
                            expectedClosing.pop();
                            skippedByIde = true;
                        }
                    }
                }
            }

            if (skippedByIde) {
                step += byteMs;
                prevSourceChar = c;
                if (humanTyping) step += humanDelays[i];
                total += step;
                cum[i + 1] = total;
                continue;
            }

            if (needRussian) {
                Integer code = KEY_CODES_RUS.get(c);
                if (code != null) step += byteMs;
                prevSourceChar = c;
                if (humanTyping) step += humanDelays[i];
            } else {
                char sendChar = c;
                if (sendChar > 255) {
                    Character mapped = mapSpecialChar(sendChar);
                    if (mapped == null) {
                        prevSourceChar = c;
                        total += step;
                        cum[i + 1] = total;
                        continue;
                    }
                    sendChar = mapped;
                }
                if (sendChar <= 255) step += byteMs;
                prevSourceChar = c;
                if (humanTyping) step += humanDelays[i];
            }

            total += step;
            cum[i + 1] = total;
        }
        return cum;
    }

    // ============================================================
    //  Передача
    // ============================================================

    private void transmitMessage(String message,
                                 long[] cumulativeMs,
                                 long[] humanDelays,
                                 boolean homeAfterEnter,
                                 boolean ideMode,
                                 boolean humanTyping) throws Exception {
        String  workText  = message;
        long[]  workCum   = cumulativeMs;
        long[]  workHuman = humanDelays;

        int idx = transmittedChars;

        String[] lines = workText.split("\n", -1);
        int totalLines = lines.length;
        int currentLine = 1 + countNewlinesBefore(workText, idx);
        updateLineLabel(currentLine, totalLines);

        Deque<Character> expectedClosing = new ArrayDeque<>();
        char prevSourceChar = 0;

        while (idx < workText.length()) {
            if (isStopped.get()) break;

            // --- tailEdited проверяется на КАЖДОЙ итерации ---
            if (tailEdited) {
                final String[] holder = new String[1];
                try {
                    SwingUtilities.invokeAndWait(
                            () -> holder[0] = messageTextArea.getText());
                } catch (Exception e) {
                    holder[0] = workText;
                }
                String newText = holder[0] == null ? workText : holder[0];

                if (transmittedChars > newText.length()) {
                    transmittedChars = newText.length();
                }
                idx = transmittedChars;

                String newTail = newText.substring(transmittedChars);
                long[] newTailHuman = humanTyping
                        ? generateHumanDelays(newTail.length(), random)
                        : new long[newTail.length()];
                long[] newTailCum = buildCumulativeEstimates(
                        newTail, homeAfterEnter, ideMode, humanTyping,
                        transmissionSpeed, newTailHuman);

                long prefixDoneMs = estimatedDoneMs;
                int newLen = newText.length();

                long[] newWorkCum = new long[newLen + 1];
                long[] newWorkHuman = new long[newLen];
                int prefixLen = Math.min(transmittedChars, newLen);
                for (int k = 0; k <= prefixLen; k++) {
                    newWorkCum[k] = prefixDoneMs;
                }
                for (int k = 0; k <= newTail.length()
                        && (transmittedChars + k) <= newLen; k++) {
                    newWorkCum[transmittedChars + k] = prefixDoneMs + newTailCum[k];
                }
                for (int k = 0; k < newTail.length()
                        && (transmittedChars + k) < newLen; k++) {
                    newWorkHuman[transmittedChars + k] = newTailHuman[k];
                }

                workText  = newText;
                workCum   = newWorkCum;
                workHuman = newWorkHuman;
                tailEdited = false;

                estimatedTotalMs = workCum[newLen];
                totalCharsCount  = newLen;

                lines = workText.split("\n", -1);
                totalLines = lines.length;
                currentLine = 1 + countNewlinesBefore(workText, idx);
                final int cl = currentLine, tl = totalLines;
                SwingUtilities.invokeLater(() -> updateLineLabel(cl, tl));
            }

            if (isPaused.get() && !isStopped.get()) {
                Thread.sleep(100);
                continue;
            }
            if (isStopped.get()) break;

            char c = workText.charAt(idx);

            if (c == '\n') {
                // 1) Enter (HOME)
                sendByteAndMark(HOME, idx + 1);
                // 2) Доп. пауза, чтобы Enter точно сработал
                Thread.sleep(ENTER_EXTRA_PAUSE_MS);
                // 3) Опционально Home (курсор в начало новой строки)
                if (homeAfterEnter) sendByte(HOME_KEY);

                currentLine++;
                final int fl = currentLine, tl = totalLines;
                SwingUtilities.invokeLater(() -> updateLineLabel(fl, tl));
                prevSourceChar = c;
                if (humanTyping && idx < workHuman.length) Thread.sleep(workHuman[idx]);
                estimatedDoneMs = workCum[Math.min(idx + 1, workCum.length - 1)];
                idx++;
                continue;
            }

            boolean cyr = isCyrillic(c);
            boolean isNumero = (c == '№');
            boolean needRussian = cyr || isNumero;

            if (needRussian) {
                if (isEnglish) {
                    Thread.sleep(200);
                    sendByte(CAPS_LOCK);
                    isEnglish = false;
                    Thread.sleep(400);
                }
            } else {
                char checkChar = c;
                if (checkChar > 255) {
                    Character mapped = mapSpecialChar(checkChar);
                    if (mapped != null) checkChar = mapped;
                }
                if (!isEnglish && needsEnglishLayout(checkChar)) {
                    Thread.sleep(200);
                    sendByte(CAPS_LOCK);
                    isEnglish = true;
                    Thread.sleep(400);
                }
            }

            boolean skippedByIde = false;
            if (ideMode && !needRussian) {
                char checkChar = c;
                if (checkChar > 255) {
                    Character mapped = mapSpecialChar(checkChar);
                    if (mapped != null) checkChar = mapped;
                }
                boolean escaped = (prevSourceChar == '\\');
                if (!escaped && checkChar <= 255) {
                    if (isQuote(checkChar)) {
                        if (!expectedClosing.isEmpty() && expectedClosing.peek() == checkChar) {
                            expectedClosing.pop();
                            skippedByIde = true;
                        } else {
                            expectedClosing.push(checkChar);
                        }
                    } else if (isOpeningBracket(checkChar)) {
                        expectedClosing.push(closingFor(checkChar));
                    } else if (isClosingBracket(checkChar)) {
                        if (!expectedClosing.isEmpty() && expectedClosing.peek() == checkChar) {
                            expectedClosing.pop();
                            skippedByIde = true;
                        }
                    }
                }
            }

            if (skippedByIde) {
                sendByteAndMark(LEFT_ARROW, idx + 1);
                prevSourceChar = c;
                if (humanTyping && idx < workHuman.length) Thread.sleep(workHuman[idx]);
                estimatedDoneMs = workCum[Math.min(idx + 1, workCum.length - 1)];
                idx++;
                continue;
            }

            if (needRussian) {
                Integer code = KEY_CODES_RUS.get(c);
                if (code == null) {
                    System.err.println("Нет кода для символа: '" + c + "'");
                    transmittedChars = idx + 1;
                } else {
                    sendByteAndMark(code, idx + 1);
                }
            } else {
                char sendChar = c;
                if (sendChar > 255) {
                    Character mapped = mapSpecialChar(sendChar);
                    if (mapped == null) {
                        prevSourceChar = c;
                        transmittedChars = idx + 1;
                        estimatedDoneMs = workCum[Math.min(idx + 1, workCum.length - 1)];
                        idx++;
                        continue;
                    }
                    sendChar = mapped;
                }
                sendByteAndMark((int) sendChar, idx + 1);
            }

            prevSourceChar = c;
            if (humanTyping && idx < workHuman.length) Thread.sleep(workHuman[idx]);
            estimatedDoneMs = workCum[Math.min(idx + 1, workCum.length - 1)];
            idx++;
        }

        if (!isStopped.get()) {
            estimatedDoneMs = estimatedTotalMs;
        }
    }

    private static int countNewlinesBefore(String s, int end) {
        int count = 0;
        int limit = Math.min(end, s.length());
        for (int i = 0; i < limit; i++) {
            if (s.charAt(i) == '\n') count++;
        }
        return count;
    }

    // ============================================================
    //  Пауза / стоп / кнопки
    // ============================================================

    private void togglePause() {
        boolean paused = !isPaused.get();
        if (paused) {
            pauseStartedNanos = System.nanoTime();
        } else {
            if (pauseStartedNanos > 0) {
                pausedNanos += System.nanoTime() - pauseStartedNanos;
                pauseStartedNanos = 0;
            }
        }
        isPaused.set(paused);
        pauseButton.setText(paused ? "Продолжить" : "Пауза");
        SwingUtilities.invokeLater(() -> {
            messageTextArea.setEditable(paused);
            updateButtonStates(transmitting);
        });
    }

    private void stopTransmission() {
        isStopped.set(true);
        if (transmissionThread != null) {
            transmissionThread.interrupt();
        }
        transmittedChars = 0;
        tailEdited = false;
        SwingUtilities.invokeLater(() -> {
            clearSentHighlight();
            messageTextArea.setEditable(true);
        });
        updateButtonStates(false);
    }

    private void updateButtonStates(boolean running) {
        startButton.setEnabled(!running);
        pauseButton.setEnabled(running);
        stopButton.setEnabled(running);
        if (!running) pauseButton.setText("Пауза");

        comRadio.setEnabled(!running);
        wifiRadio.setEnabled(!running);
        portComboBox.setEnabled(!running);
        refreshButton.setEnabled(!running);
        espSettingsButton.setEnabled(!running);
        wifiIpField.setEnabled(!running);
        wifiPortField.setEnabled(!running);
        speedSpinner.setEnabled(!running);

        homeAfterEnterCheck.setEnabled(!running);
        ideModeCheck.setEnabled(!running);
        humanTypingCheck.setEnabled(!running);

        boolean editable = !running || isPaused.get();
        messageTextArea.setEditable(editable);
    }

    // ============================================================
    //  ETA / прогресс
    // ============================================================

    private void updateProgressUi() {
        if (transmitting) {
            int sent = transmittedChars;
            if (sent != lastHighlightedSent) {
                SwingUtilities.invokeLater(() -> applySentHighlight(sent));
                lastHighlightedSent = sent;
            }
        }

        if (!transmitting) return;
        long total = estimatedTotalMs;
        if (total <= 0) return;

        long done = estimatedDoneMs;
        double progressFraction = (double) done / (double) total;
        if (progressFraction > 1.0) progressFraction = 1.0;

        int permille = (int) Math.min(1000, Math.max(0, (done * 1000) / total));
        progressBar.setValue(permille);
        progressBar.setString((permille / 10) + "%");

        long now = System.nanoTime();
        long activeNanos = now - startNanos - pausedNanos;
        if (isPaused.get() && pauseStartedNanos > 0) {
            activeNanos -= (now - pauseStartedNanos);
        }
        if (activeNanos < 0) activeNanos = 0;
        double activeMs = activeNanos / 1_000_000.0;

        long remainingMs;
        if (progressFraction >= 0.01 && activeMs > 100) {
            double actualTotalMs = activeMs / progressFraction;
            remainingMs = (long) Math.max(0, actualTotalMs - activeMs);
        } else {
            remainingMs = Math.max(0, total - done);
        }

        double charsPerSec = 0;
        if (activeMs > 500) {
            charsPerSec = (totalCharsCount * progressFraction) / (activeMs / 1000.0);
        }

        String prefix = isPaused.get() ? "⏸ Пауза | осталось: " : "Осталось: ";
        StringBuilder sb = new StringBuilder();
        sb.append(prefix).append(formatDuration(remainingMs));
        sb.append(" | Символов: ").append(totalCharsCount);
        if (charsPerSec > 0.05) {
            sb.append(String.format(" | %.1f симв/с", charsPerSec));
        }
        etaLabel.setText(sb.toString());
    }

    private static String formatDuration(long ms) {
        if (ms <= 0) return "0 сек";
        long totalSec = (ms + 500) / 1000;
        if (totalSec < 1) totalSec = 1;
        long h = totalSec / 3600;
        long m = (totalSec % 3600) / 60;
        long s = totalSec % 60;
        if (h > 0) return String.format("%d ч %d мин %d сек", h, m, s);
        if (m > 0) return String.format("%d мин %d сек", m, s);
        return s + " сек";
    }

    // ============================================================
    //  Утилиты
    // ============================================================

    private static Character mapSpecialChar(char c) {
        switch (c) {
            case '—':
            case '–':
            case '−':
                return '-';
            case '«':
            case '»':
            case '“':
            case '”':
                return '"';
            case '…':
                return '.';
            case '•':
                return '-';
            default:
                return null;
        }
    }

    private static boolean isQuote(char c) {
        return c == '"' || c == '\'' || c == '`';
    }

    private static boolean isOpeningBracket(char c) {
        return c == '(' || c == '[' || c == '{';
    }

    private static boolean isClosingBracket(char c) {
        return c == ')' || c == ']' || c == '}';
    }

    private static char closingFor(char opening) {
        switch (opening) {
            case '(': return ')';
            case '[': return ']';
            case '{': return '}';
            default:  return opening;
        }
    }

    private static boolean needsEnglishLayout(char c) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) return true;
        String punct = "[]\\;',./~@#$^&|_`{}:<>?\"";
        return punct.indexOf(c) >= 0;
    }

    private void sendByte(int value) throws Exception {
        if (value < 0 || value > 255) {
            throw new IllegalArgumentException("Byte out of range: " + value);
        }
        if (transport == null) {
            throw new IllegalStateException("Транспорт не открыт");
        }
        transport.write((byte) (value & 0xFF));
        Thread.sleep(Math.max(transmissionSpeed, ATMEGA_CHAR_DELAY_MS));
    }

    private void sendByteAndMark(int value, int newTransmittedChars) throws Exception {
        if (value < 0 || value > 255) {
            throw new IllegalArgumentException("Byte out of range: " + value);
        }
        if (transport == null) {
            throw new IllegalStateException("Транспорт не открыт");
        }
        transport.write((byte) (value & 0xFF));
        if (newTransmittedChars >= 0) {
            transmittedChars = newTransmittedChars;
        }
        Thread.sleep(Math.max(transmissionSpeed, ATMEGA_CHAR_DELAY_MS));
    }

    private void updateLineLabel(int current, int total) {
        lineNumberLabel.setText("Строка: " + current + " из " + total);
    }

    // ============================================================
    //  Транспорт
    // ============================================================

    private interface Transport {
        void open()  throws Exception;
        void close() throws Exception;
        void write(byte b) throws Exception;
    }

    private static final class SerialTransport implements Transport {
        private final String portName;
        private SerialPort port;

        SerialTransport(String portName) { this.portName = portName; }

        @Override public void open() {
            port = SerialPort.getCommPort(portName);
            if (!port.openPort()) {
                throw new IllegalStateException("Не удалось открыть порт: " + portName);
            }
            port.setComPortParameters(9600, 8, 1, 0);
        }

        @Override public void close() {
            if (port != null && port.isOpen()) port.closePort();
        }

        @Override public void write(byte b) {
            if (port == null || !port.isOpen()) {
                throw new IllegalStateException("Порт закрыт");
            }
            int written = port.writeBytes(new byte[]{b}, 1);
            if (written != 1) {
                throw new IllegalStateException(
                        "Ошибка записи в порт (байт=" + (b & 0xFF)
                                + ", записано=" + written + ")");
            }
        }
    }

    private static final class WifiTransport implements Transport {
        private final String host;
        private final int port;
        private Socket socket;
        private OutputStream out;

        WifiTransport(String host, int port) {
            this.host = host;
            this.port = port;
        }

        @Override public void open() throws Exception {
            socket = new Socket();
            socket.setTcpNoDelay(true);
            socket.connect(new InetSocketAddress(host, port), DEFAULT_TCP_TIMEOUT_MS);
            out = socket.getOutputStream();
        }

        @Override public void close() throws Exception {
            try { if (out != null)    out.close();    } catch (Exception ignored) {}
            try { if (socket != null) socket.close(); } catch (Exception ignored) {}
        }

        @Override public void write(byte b) throws Exception {
            if (out == null) throw new IllegalStateException("Нет соединения");
            out.write(b);
            out.flush();
        }
    }
}