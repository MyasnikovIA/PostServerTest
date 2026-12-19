package ru.miacomsoft;

import com.fazecast.jSerialComm.SerialPort;

import javax.swing.*;
import java.awt.*;
import java.awt.event.WindowAdapter;
import java.awt.event.WindowEvent;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Модальное окно настройки WiFi ESP8266 через COM порт.
 *
 * Протокол обмена (см. wifi_serial_Interface_keybord.ino):
 *   Java -> ESP: [0xAA][CMD][LEN_HI][LEN_LO][PAYLOAD]
 *   ESP  -> Java: [0xAB][STATUS][LEN_HI][LEN_LO][PAYLOAD]
 *
 * Команды:
 *   0x01 SET_CONFIG   — применить переданный payload (key=value\n)
 *   0x02 GET_CONFIG   — прочитать текущий конфиг
 *   0x03 RESET_CONFIG — сбросить к дефолтам
 *   0x04 REBOOT       — перезагрузить ESP
 *
 * Статусы: 0x00 OK, 0x01 ERROR.
 */
public class WifiConfigDialog extends JDialog {

    // -------- Протокол --------
    private static final int FRAME_START_HOST = 0xAA;
    private static final int FRAME_START_DEV  = 0xAB;

    private static final int CMD_SET_CONFIG   = 0x01;
    private static final int CMD_GET_CONFIG   = 0x02;
    private static final int CMD_RESET_CONFIG = 0x03;
    private static final int CMD_REBOOT       = 0x04;

    private static final int STATUS_OK = 0x00;

    private static final int READ_TIMEOUT_MS   = 3000;
    private static final int PORT_SETTLE_MS    = 300;
    private static final int AUTO_REFRESH_MS   = 6000;

    // -------- UI: порт и кнопки --------
    private final JComboBox<String> portCombo  = new JComboBox<>();
    private final JButton refreshPortsBtn      = new JButton("Обновить");
    private final JButton readBtn              = new JButton("Прочитать конфиг");
    private final JButton applyBtn             = new JButton("Применить");
    private final JButton resetBtn             = new JButton("Сбросить к дефолтам");
    private final JButton rebootBtn            = new JButton("Перезагрузить");
    private final JButton closeBtn             = new JButton("Закрыть");

    // -------- UI: режим WiFi --------
    private final JRadioButton staRadio = new JRadioButton("STA (клиент WiFi)", true);
    private final JRadioButton apRadio  = new JRadioButton("AP (точка доступа)");

    // -------- UI: параметры --------
    private final JTextField     staSsidField     = new JTextField(28);
    private final JPasswordField staPassField     = new JPasswordField(28);
    private final JTextField     apSsidField      = new JTextField(28);
    private final JPasswordField apPassField      = new JPasswordField(28);
    private final JSpinner       apChannelSpinner = new JSpinner(new SpinnerNumberModel(1, 1, 13, 1));
    private final JTextField     tcpPortField     = new JTextField("8200", 8);

    // -------- UI: статус --------
    private final JLabel statusLabel = new JLabel(" ");
    private final JLabel infoLabel   = new JLabel(" ");

    // -------- COM --------
    private SerialPort port;

    // -------- Состояние --------
    private volatile boolean disposed = false;
    private Timer autoRefreshTimer;
    private boolean busy = false;

    public WifiConfigDialog(Window owner) {
        super(owner, "Настройки WiFi ESP8266", ModalityType.APPLICATION_MODAL);
        setSize(600, 560);
        setLocationRelativeTo(owner);
        setDefaultCloseOperation(DISPOSE_ON_CLOSE);

        initUI();
        refreshPorts();

        addWindowListener(new WindowAdapter() {
            @Override
            public void windowClosing(WindowEvent e) {
                cleanup();
            }
            @Override
            public void windowClosed(WindowEvent e) {
                cleanup();
            }
        });
    }

    private void cleanup() {
        disposed = true;
        if (autoRefreshTimer != null) {
            autoRefreshTimer.stop();
            autoRefreshTimer = null;
        }
        closePort();
    }

    // ============================================================
    //  UI
    // ============================================================

    private void initUI() {
        JPanel root = new JPanel(new BorderLayout(10, 10));
        root.setBorder(BorderFactory.createEmptyBorder(12, 12, 12, 12));

        // --- Верх: порт + чтение ---
        JPanel portPanel = new JPanel(new FlowLayout(FlowLayout.LEFT));
        portPanel.add(new JLabel("COM порт:"));
        portPanel.add(portCombo);
        portPanel.add(refreshPortsBtn);
        portPanel.add(readBtn);
        root.add(portPanel, BorderLayout.NORTH);

        // --- Центр: форма ---
        JPanel form = new JPanel(new GridBagLayout());
        GridBagConstraints c = new GridBagConstraints();
        c.insets = new Insets(4, 5, 4, 5);
        c.anchor = GridBagConstraints.WEST;
        int row = 0;

        // Режим
        ButtonGroup bg = new ButtonGroup();
        bg.add(staRadio);
        bg.add(apRadio);
        c.gridx = 0; c.gridy = row++; c.gridwidth = 2;
        c.fill = GridBagConstraints.HORIZONTAL; c.weightx = 1;
        JPanel modePanel = new JPanel(new FlowLayout(FlowLayout.LEFT));
        modePanel.add(new JLabel("Режим WiFi:"));
        modePanel.add(staRadio);
        modePanel.add(apRadio);
        form.add(modePanel, c);

        // --- STA ---
        c.gridx = 0; c.gridy = row++; c.gridwidth = 2;
        c.fill = GridBagConstraints.HORIZONTAL;
        JLabel staHeader = new JLabel("STA — подключение к WiFi роутеру:");
        staHeader.setFont(staHeader.getFont().deriveFont(Font.BOLD));
        form.add(staHeader, c);

        c.gridx = 0; c.gridy = row; c.gridwidth = 1; c.weightx = 0;
        c.fill = GridBagConstraints.NONE;
        form.add(new JLabel("SSID:"), c);
        c.gridx = 1; c.weightx = 1; c.fill = GridBagConstraints.HORIZONTAL;
        form.add(staSsidField, c);
        row++;

        c.gridx = 0; c.gridy = row; c.gridwidth = 1; c.weightx = 0; c.fill = GridBagConstraints.NONE;
        form.add(new JLabel("Пароль:"), c);
        c.gridx = 1; c.weightx = 1; c.fill = GridBagConstraints.HORIZONTAL;
        form.add(staPassField, c);
        row++;

        // --- AP ---
        c.gridx = 0; c.gridy = row++; c.gridwidth = 2;
        c.fill = GridBagConstraints.HORIZONTAL;
        JLabel apHeader = new JLabel("AP — точка доступа ESP8266:");
        apHeader.setFont(apHeader.getFont().deriveFont(Font.BOLD));
        form.add(apHeader, c);

        c.gridx = 0; c.gridy = row; c.gridwidth = 1; c.weightx = 0; c.fill = GridBagConstraints.NONE;
        form.add(new JLabel("SSID точки доступа:"), c);
        c.gridx = 1; c.weightx = 1; c.fill = GridBagConstraints.HORIZONTAL;
        form.add(apSsidField, c);
        row++;

        c.gridx = 0; c.gridy = row; c.gridwidth = 1; c.weightx = 0; c.fill = GridBagConstraints.NONE;
        form.add(new JLabel("Пароль (≥ 8 символов):"), c);
        c.gridx = 1; c.weightx = 1; c.fill = GridBagConstraints.HORIZONTAL;
        form.add(apPassField, c);
        row++;

        c.gridx = 0; c.gridy = row; c.gridwidth = 1; c.weightx = 0; c.fill = GridBagConstraints.NONE;
        form.add(new JLabel("Канал (1..13):"), c);
        c.gridx = 1; c.weightx = 1; c.fill = GridBagConstraints.HORIZONTAL;
        form.add(apChannelSpinner, c);
        row++;

        // --- Общие ---
        c.gridx = 0; c.gridy = row; c.gridwidth = 1; c.weightx = 0; c.fill = GridBagConstraints.NONE;
        form.add(new JLabel("TCP порт для WiFi-клиентов:"), c);
        c.gridx = 1; c.weightx = 1; c.fill = GridBagConstraints.HORIZONTAL;
        form.add(tcpPortField, c);
        row++;

        // --- Инфо-строка ---
        c.gridx = 0; c.gridy = row++; c.gridwidth = 2;
        c.fill = GridBagConstraints.HORIZONTAL;
        infoLabel.setForeground(new Color(0, 100, 200));
        form.add(infoLabel, c);

        root.add(form, BorderLayout.CENTER);

        // --- Низ: кнопки ---
        JPanel south = new JPanel(new BorderLayout(5, 5));

        JPanel btnRow = new JPanel(new FlowLayout(FlowLayout.LEFT, 5, 5));
        btnRow.add(applyBtn);
        btnRow.add(resetBtn);
        btnRow.add(rebootBtn);
        south.add(btnRow, BorderLayout.NORTH);

        JPanel statusRow = new JPanel(new BorderLayout(5, 5));
        statusRow.add(statusLabel, BorderLayout.CENTER);
        statusRow.add(closeBtn, BorderLayout.EAST);
        south.add(statusRow, BorderLayout.SOUTH);

        root.add(south, BorderLayout.SOUTH);

        add(root);

        // --- Слушатели ---
        refreshPortsBtn.addActionListener(e -> refreshPorts());
        readBtn.addActionListener(e -> readConfigAsync(false));
        applyBtn.addActionListener(e -> doApply());
        resetBtn.addActionListener(e -> doReset());
        rebootBtn.addActionListener(e -> doReboot());
        closeBtn.addActionListener(e -> { cleanup(); dispose(); });
    }

    private void refreshPorts() {
        portCombo.removeAllItems();
        for (SerialPort p : SerialPort.getCommPorts()) {
            portCombo.addItem(p.getSystemPortName());
        }
    }

    private void setBusy(boolean value) {
        busy = value;
        readBtn.setEnabled(!value);
        applyBtn.setEnabled(!value);
        resetBtn.setEnabled(!value);
        rebootBtn.setEnabled(!value);
        portCombo.setEnabled(!value);
        refreshPortsBtn.setEnabled(!value);
    }

    // ============================================================
    //  Операции
    // ============================================================

    private void readConfigAsync(boolean silent) {
        if (busy) return;
        setBusy(true);
        if (!silent) setStatus("Чтение конфига…", Color.GRAY);

        new SwingWorker<String, Void>() {
            @Override protected String doInBackground() throws Exception {
                ensurePortOpen();
                drainInput();
                sendFrame(CMD_GET_CONFIG, "");
                Response r = readResponse();
                if (r.status != STATUS_OK) throw new Exception("ESP вернул ошибку: " + r.status);
                return r.payload;
            }
            @Override protected void done() {
                setBusy(false);
                if (disposed) return;
                try {
                    String payload = get();
                    fillFields(parseConfig(payload));
                    updateInfo(payload);
                    if (!silent) setStatus("✓ Конфиг прочитан", new Color(46, 125, 50));
                } catch (Exception ex) {
                    setStatus("✗ " + rootMessage(ex), new Color(180, 0, 0));
                }
            }
        }.execute();
    }

    private void doApply() {
        if (busy) return;

        String payload = buildConfigPayload();
        setBusy(true);
        setStatus("Применение настроек…", Color.GRAY);

        new SwingWorker<String, Void>() {
            @Override protected String doInBackground() throws Exception {
                ensurePortOpen();
                drainInput();
                sendFrame(CMD_SET_CONFIG, payload);
                Response r = readResponse();
                if (r.status != STATUS_OK) throw new Exception("ESP вернул ошибку: " + r.status);
                return r.payload;
            }
            @Override protected void done() {
                setBusy(false);
                if (disposed) return;
                try {
                    String responsePayload = get();
                    fillFields(parseConfig(responsePayload));
                    updateInfo(responsePayload);
                    setStatus("✓ Конфиг сохранён. ESP переподключает WiFi…",
                            new Color(46, 125, 50));
                    scheduleAutoRefresh();
                } catch (Exception ex) {
                    setStatus("✗ " + rootMessage(ex), new Color(180, 0, 0));
                }
            }
        }.execute();
    }

    private void scheduleAutoRefresh() {
        if (autoRefreshTimer != null) {
            autoRefreshTimer.stop();
        }
        autoRefreshTimer = new Timer(AUTO_REFRESH_MS, e -> {
            autoRefreshTimer.stop();
            autoRefreshTimer = null;
            if (disposed || busy) return;
            setStatus("Обновление статуса после переподключения…", Color.GRAY);
            readConfigAsync(true);
        });
        autoRefreshTimer.setRepeats(false);
        autoRefreshTimer.start();
    }

    private void doReset() {
        if (busy) return;

        int confirm = JOptionPane.showConfirmDialog(this,
                "Сбросить настройки ESP8266 к значениям по умолчанию?",
                "Подтверждение", JOptionPane.YES_NO_OPTION);
        if (confirm != JOptionPane.YES_OPTION) return;

        setBusy(true);
        setStatus("Сброс к дефолтам…", Color.GRAY);

        new SwingWorker<String, Void>() {
            @Override protected String doInBackground() throws Exception {
                ensurePortOpen();
                drainInput();
                sendFrame(CMD_RESET_CONFIG, "");
                Response r = readResponse();
                if (r.status != STATUS_OK) throw new Exception("ESP вернул ошибку: " + r.status);
                return r.payload;
            }
            @Override protected void done() {
                setBusy(false);
                if (disposed) return;
                try {
                    String payload = get();
                    fillFields(parseConfig(payload));
                    updateInfo(payload);
                    setStatus("✓ Настройки сброшены. ESP переподключает WiFi…",
                            new Color(46, 125, 50));
                    scheduleAutoRefresh();
                } catch (Exception ex) {
                    setStatus("✗ " + rootMessage(ex), new Color(180, 0, 0));
                }
            }
        }.execute();
    }

    private void doReboot() {
        if (busy) return;

        int confirm = JOptionPane.showConfirmDialog(this,
                "Перезагрузить ESP8266?",
                "Подтверждение", JOptionPane.YES_NO_OPTION);
        if (confirm != JOptionPane.YES_OPTION) return;

        setBusy(true);
        setStatus("Перезагрузка ESP…", Color.GRAY);

        new SwingWorker<Void, Void>() {
            @Override protected Void doInBackground() throws Exception {
                ensurePortOpen();
                drainInput();
                sendFrame(CMD_REBOOT, "");
                try { readResponse(); } catch (Exception ignored) {}
                return null;
            }
            @Override protected void done() {
                setBusy(false);
                if (disposed) return;
                try {
                    get();
                    setStatus("✓ Команда на перезагрузку отправлена", new Color(46, 125, 50));
                } catch (Exception ex) {
                    setStatus("✗ " + rootMessage(ex), new Color(180, 0, 0));
                } finally {
                    closePort();
                }
            }
        }.execute();
    }

    // ============================================================
    //  COM и протокол
    // ============================================================

    private void ensurePortOpen() throws Exception {
        String portName = (String) portCombo.getSelectedItem();
        if (portName == null) throw new Exception("Не выбран COM порт");

        if (port != null && port.isOpen()) {
            if (port.getSystemPortName().equals(portName)) return;
            closePort();
        }

        port = SerialPort.getCommPort(portName);
        if (!port.openPort()) throw new Exception("Не удалось открыть " + portName);
        port.setComPortParameters(9600, 8, 1, 0);
        Thread.sleep(PORT_SETTLE_MS);
    }

    private void closePort() {
        if (port != null && port.isOpen()) {
            try { port.closePort(); } catch (Exception ignored) {}
        }
        port = null;
    }

    private void drainInput() {
        try {
            InputStream in = port.getInputStream();
            while (in.available() > 0) in.read();
        } catch (Exception ignored) {}
    }

    private void sendFrame(int cmd, String payload) throws Exception {
        byte[] data = payload.getBytes(StandardCharsets.UTF_8);
        byte[] frame = new byte[4 + data.length];
        frame[0] = (byte) FRAME_START_HOST;
        frame[1] = (byte) cmd;
        frame[2] = (byte) ((data.length >> 8) & 0xFF);
        frame[3] = (byte) (data.length & 0xFF);
        System.arraycopy(data, 0, frame, 4, data.length);

        OutputStream out = port.getOutputStream();
        out.write(frame);
        out.flush();
    }

    private static final class Response {
        final int status;
        final String payload;
        Response(int status, String payload) {
            this.status = status;
            this.payload = payload;
        }
    }

    private Response readResponse() throws Exception {
        InputStream in = port.getInputStream();
        long deadline = System.currentTimeMillis() + READ_TIMEOUT_MS;

        boolean found = false;
        while (System.currentTimeMillis() < deadline) {
            if (in.available() > 0) {
                if (in.read() == FRAME_START_DEV) { found = true; break; }
            } else {
                Thread.sleep(10);
            }
        }
        if (!found) throw new Exception("Таймаут ожидания ответа от ESP8266");

        int status = readByte(in, deadline);
        int lenHi  = readByte(in, deadline);
        int lenLo  = readByte(in, deadline);
        int len = (lenHi << 8) | lenLo;

        byte[] payload = new byte[len];
        int got = 0;
        while (got < len) {
            if (System.currentTimeMillis() >= deadline)
                throw new Exception("Таймаут чтения payload");
            if (in.available() > 0) {
                int n = in.read(payload, got, len - got);
                if (n > 0) got += n;
            } else {
                Thread.sleep(10);
            }
        }
        return new Response(status, new String(payload, StandardCharsets.UTF_8));
    }

    private int readByte(InputStream in, long deadline) throws Exception {
        while (System.currentTimeMillis() < deadline) {
            if (in.available() > 0) return in.read();
            Thread.sleep(10);
        }
        throw new Exception("Таймаут чтения байта");
    }

    // ============================================================
    //  Парсинг / заполнение / сборка
    // ============================================================

    private Map<String, String> parseConfig(String text) {
        Map<String, String> map = new HashMap<>();
        if (text == null) return map;
        for (String line : text.split("\n")) {
            line = line.trim();
            if (line.isEmpty()) continue;
            int eq = line.indexOf('=');
            if (eq > 0) map.put(line.substring(0, eq).trim(), line.substring(eq + 1).trim());
        }
        return map;
    }

    private void fillFields(Map<String, String> cfg) {
        String mode = cfg.getOrDefault("wifiMode", "sta");
        if ("ap".equals(mode)) apRadio.setSelected(true);
        else staRadio.setSelected(true);

        staSsidField.setText(cfg.getOrDefault("staSsid", ""));
        staPassField.setText(cfg.getOrDefault("staPassword", ""));
        apSsidField.setText(cfg.getOrDefault("apSsid", ""));
        apPassField.setText(cfg.getOrDefault("apPassword", ""));
        try {
            apChannelSpinner.setValue(Integer.parseInt(cfg.getOrDefault("apChannel", "1")));
        } catch (Exception e) { apChannelSpinner.setValue(1); }
        tcpPortField.setText(cfg.getOrDefault("tcpPort", "8200"));
    }

    private void updateInfo(String payload) {
        Map<String, String> cfg = parseConfig(payload);
        String mode = cfg.getOrDefault("wifiMode", "");
        String ip   = cfg.getOrDefault("ip", "");
        String ws   = cfg.getOrDefault("wifiStatus", "");

        String statusRu = decodeWifiStatus(ws);
        boolean ipValid = ip != null && !ip.isEmpty() && !"0.0.0.0".equals(ip);

        String text;
        if ("ap".equals(mode)) {
            text = "ESP в режиме AP. Статус: " + statusRu
                    + ". IP точки доступа: " + (ipValid ? ip : "нет")
                    + " (SSID: " + cfg.getOrDefault("apSsid", "?") + ")";
        } else {
            text = "ESP в режиме STA. Статус: " + statusRu
                    + ". IP: " + (ipValid ? ip : "нет");
            if (!"Connected".equals(ws)) {
                text += " — подождите или нажмите «Прочитать конфиг» позже";
            }
        }
        infoLabel.setText(text);
    }

    private static String decodeWifiStatus(String ws) {
        if (ws == null || ws.isEmpty()) return "неизвестно";
        switch (ws) {
            case "Connected":       return "Подключено (STA)";
            case "Connecting":
            case "Idle":            return "Подключение…";
            case "NoSSID":          return "Сеть не найдена (проверьте SSID / 5 ГГц)";
            case "ConnectFailed":   return "Ошибка подключения (неверный пароль?)";
            case "ConnectionLost":  return "Связь потеряна";
            case "Disconnected":    return "Отключено";
            case "ScanDone":        return "Сканирование завершено";
            case "AP_Active":       return "Точка доступа активна";
            case "AP_Starting":     return "Точка доступа запускается…";
            default:                return ws;
        }
    }

    private String buildConfigPayload() {
        StringBuilder sb = new StringBuilder();
        sb.append("wifiMode=").append(staRadio.isSelected() ? "sta" : "ap").append("\n");
        sb.append("staSsid=").append(staSsidField.getText()).append("\n");
        sb.append("staPassword=").append(new String(staPassField.getPassword())).append("\n");
        sb.append("apSsid=").append(apSsidField.getText()).append("\n");
        sb.append("apPassword=").append(new String(apPassField.getPassword())).append("\n");
        sb.append("apChannel=").append(apChannelSpinner.getValue()).append("\n");
        sb.append("tcpPort=").append(tcpPortField.getText().trim()).append("\n");
        return sb.toString();
    }

    // ============================================================
    //  Утилиты
    // ============================================================

    private void setStatus(String text, Color color) {
        if (disposed) return;
        statusLabel.setText(text);
        statusLabel.setForeground(color);
    }

    private static String rootMessage(Throwable t) {
        Throwable c = t;
        while (c.getCause() != null) c = c.getCause();
        return c.getMessage() != null ? c.getMessage() : c.getClass().getSimpleName();
    }
}