package ru.miacomsoft;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import javax.imageio.ImageIO;
import javax.swing.*;
import java.awt.*;
import java.awt.event.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

public class Main {

    static final int PORT = 9095;

    // GUI
    static DefaultListModel<Message> listModel = new DefaultListModel<>();
    static JList<Message> list;
    static JTextArea promptArea;
    static JTextArea textArea;
    static JPanel imagesPanel;
    static JLabel headerLabel;
    static JLabel statusLabel;

    // ===== Внутреннее состояние (для API) =====
    static final AtomicLong nextId = new AtomicLong(1);
    static final ConcurrentHashMap<Long, Message> messagesById = new ConcurrentHashMap<>();

    public static void main(String[] args) throws Exception {
        SwingUtilities.invokeLater(Main::buildGui);
        startServer();
    }

    // ============================================================
    //  HTTP-сервер
    // ============================================================

    static void startServer() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(PORT), 0);
        server.createContext("/", Main::handle);
        server.setExecutor(Executors.newFixedThreadPool(4));
        server.start();
        System.out.println("✅ PostServerHH слушает порт " + PORT);
    }

    static void handle(HttpExchange ex) throws IOException {
        String method = ex.getRequestMethod();
        String path = ex.getRequestURI().getPath();

        // CORS preflight
        if ("OPTIONS".equalsIgnoreCase(method)) {
            addCorsHeaders(ex);
            ex.sendResponseHeaders(204, -1);
            ex.close();
            return;
        }

        try {
            // ===== API =====
            if ("GET".equalsIgnoreCase(method) && "/api/pull".equals(path)) {
                handlePull(ex);
                return;
            }
            if ("POST".equalsIgnoreCase(method) && path.startsWith("/api/confirm/")) {
                handleConfirm(ex, path);
                return;
            }
            if ("GET".equalsIgnoreCase(method) && "/api/status".equals(path)) {
                handleStatus(ex);
                return;
            }

            // ===== Корневая HTML-страница (GET /) =====
            if (!"POST".equalsIgnoreCase(method)) {
                String html = "<html><body style='font-family:Arial'>"
                        + "<h2>PostServerHH</h2>"
                        + "<p>Порт: <b>" + PORT + "</b></p>"
                        + "<p>Сообщений: <b>" + messagesById.size() + "</b>"
                        + " (pending: <b>" + countPending() + "</b>)</p>"
                        + "<p>API:</p>"
                        + "<ul>"
                        + "<li><code>GET /api/pull?limit=N</code> — забрать неподтверждённые сообщения</li>"
                        + "<li><code>POST /api/confirm/{id}</code> — подтвердить обработку</li>"
                        + "<li><code>GET /api/status</code> — статистика</li>"
                        + "</ul>"
                        + "</body></html>";
                addCorsHeaders(ex);
                byte[] b = html.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "text/html; charset=UTF-8");
                ex.sendResponseHeaders(200, b.length);
                ex.getResponseBody().write(b);
                ex.close();
                return;
            }

            // ===== Приём сообщения (POST /) =====
            handlePostMessage(ex);
        } catch (Exception e) {
            e.printStackTrace();
            try {
                sendJson(ex, 500,
                        "{\"ok\":false,\"error\":\"" + escapeJson(String.valueOf(e)) + "\"}");
            } catch (Exception ignored) {}
        }
    }

    static void addCorsHeaders(HttpExchange ex) {
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
    }

    static void sendJson(HttpExchange ex, int code, String json) throws IOException {
        addCorsHeaders(ex);
        byte[] b = json.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
        ex.sendResponseHeaders(code, b.length);
        ex.getResponseBody().write(b);
        ex.close();
    }

    static void sendText(HttpExchange ex, int code, String text) throws IOException {
        addCorsHeaders(ex);
        byte[] b = text.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "text/plain; charset=UTF-8");
        ex.sendResponseHeaders(code, b.length);
        ex.getResponseBody().write(b);
        ex.close();
    }

    // ============================================================
    //  POST / — приём сообщения
    // ============================================================

    static void handlePostMessage(HttpExchange ex) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (InputStream is = ex.getRequestBody()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) baos.write(buf, 0, n);
        }
        String rawBody = baos.toString(StandardCharsets.UTF_8);

        String decoded;
        try {
            decoded = URLDecoder.decode(rawBody, StandardCharsets.UTF_8);
        } catch (Exception e) {
            decoded = rawBody;
        }

        Message msg = parseMessage(decoded);
        if (msg == null) {
            sendText(ex, 400, "ERR: не удалось разобрать сообщение");
            return;
        }

        msg.id = nextId.getAndIncrement();
        messagesById.put(msg.id, msg);

        SwingUtilities.invokeLater(() -> {
            listModel.addElement(msg);
            list.setSelectedIndex(listModel.size() - 1);
            updateStatus();
        });

        sendText(ex, 200, "OK: accepted, id=" + msg.id +
                ", total=" + messagesById.size() +
                ", pending=" + countPending());
    }

    // ============================================================
    //  API: GET /api/pull?limit=N
    // ============================================================

    static void handlePull(HttpExchange ex) throws IOException {
        String query = ex.getRequestURI().getQuery();
        int limit = 10;
        if (query != null) {
            for (String part : query.split("&")) {
                if (part.startsWith("limit=")) {
                    try { limit = Integer.parseInt(part.substring(6)); }
                    catch (NumberFormatException ignored) {}
                }
            }
        }
        if (limit < 1) limit = 1;
        if (limit > 100) limit = 100;

        List<Message> pending = new ArrayList<>();
        for (Message m : messagesById.values()) {
            if (!m.confirmed) pending.add(m);
        }
        pending.sort(Comparator.comparingLong(m -> m.id));

        int n = Math.min(limit, pending.size());
        StringBuilder sb = new StringBuilder();
        sb.append("{\"ok\":true,\"messages\":[");
        for (int i = 0; i < n; i++) {
            if (i > 0) sb.append(",");
            sb.append(toJson(pending.get(i)));
        }
        sb.append("]}");

        sendJson(ex, 200, sb.toString());
    }

    // ============================================================
    //  API: POST /api/confirm/{id}
    // ============================================================

    static void handleConfirm(HttpExchange ex, String path) throws IOException {
        String idStr = path.substring("/api/confirm/".length());
        long id;
        try { id = Long.parseLong(idStr); }
        catch (NumberFormatException e) {
            sendJson(ex, 400, "{\"ok\":false,\"error\":\"invalid id\"}");
            return;
        }
        Message m = messagesById.get(id);
        if (m == null) {
            sendJson(ex, 404, "{\"ok\":false,\"error\":\"not found\"}");
            return;
        }
        m.confirmed = true;
        SwingUtilities.invokeLater(() -> {
            list.repaint();
            updateStatus();
        });
        sendJson(ex, 200, "{\"ok\":true,\"id\":" + id + "}");
    }

    // ============================================================
    //  API: GET /api/status
    // ============================================================

    static void handleStatus(HttpExchange ex) throws IOException {
        int pending = countPending();
        int total = messagesById.size();
        sendJson(ex, 200,
                "{\"ok\":true,\"pending\":" + pending +
                        ",\"total\":" + total + "}");
    }

    static int countPending() {
        int c = 0;
        for (Message m : messagesById.values()) {
            if (!m.confirmed) c++;
        }
        return c;
    }

    // ============================================================
    //  JSON serialization
    // ============================================================

    static String toJson(Message m) {
        StringBuilder sb = new StringBuilder();
        sb.append("{");
        sb.append("\"id\":").append(m.id).append(",");
        sb.append("\"type\":\"").append(escapeJson(m.type)).append("\",");
        sb.append("\"author\":\"").append(escapeJson(m.author)).append("\",");
        sb.append("\"prompt\":\"").append(escapeJson(m.prompt != null ? m.prompt : "")).append("\",");
        sb.append("\"text\":\"").append(escapeJson(m.text != null ? m.text : "")).append("\",");
        sb.append("\"images\":[");
        boolean first = true;
        for (ImageData img : m.images) {
            if (img.base64 == null || img.base64.isEmpty()) continue;
            if (!first) sb.append(",");
            first = false;
            sb.append("{\"id\":\"").append(escapeJson(img.id != null ? img.id : "")).append("\",");
            sb.append("\"alt\":\"").append(escapeJson(img.alt != null ? img.alt : "")).append("\",");
            sb.append("\"base64\":\"").append(img.base64).append("\",");
            sb.append("\"width\":").append(img.width).append(",");
            sb.append("\"height\":").append(img.height).append("}");
        }
        sb.append("]}");
        return sb.toString();
    }

    static String escapeJson(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\b': sb.append("\\b"); break;
                case '\f': sb.append("\\f"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
            }
        }
        return sb.toString();
    }

    // ============================================================
    //  Разбор входящего сообщения
    // ============================================================

    static Message parseMessage(String decoded) {
        if (decoded == null || !decoded.startsWith("[")) return null;
        int close1 = decoded.indexOf(']');
        if (close1 < 0) return null;
        String type = decoded.substring(1, close1);

        int open2 = decoded.indexOf('[', close1 + 1);
        if (open2 < 0) return null;
        int close2 = decoded.indexOf(']', open2 + 1);
        if (close2 < 0) return null;
        String author = decoded.substring(open2 + 1, close2);

        String body = decoded.substring(close2 + 1);

        Message m = new Message();
        m.type = type;
        m.author = author;
        m.timestamp = System.currentTimeMillis();
        m.rawBody = body;

        switch (type) {
            case "RECOGNIZED":
                m.text = body;
                break;

            case "IMAGE": {
                m.imageBase64 = body;
                ImageData im = new ImageData();
                im.id = "IMG_1";
                im.alt = "image";
                im.base64 = body;
                im.width = 0;
                im.height = 0;
                m.images.add(im);
                break;
            }

            case "RICH":
            case "DOC":
                try {
                    Object parsed = JsonParser.parse(body);
                    if (parsed instanceof Map) {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> obj = (Map<String, Object>) parsed;

                        if (type.equals("DOC")) {
                            m.prompt = str(obj.get("prompt"));
                        }
                        m.text = str(obj.get("text"));

                        Object imgs = obj.get("images");
                        if (imgs instanceof List) {
                            for (Object o : (List<?>) imgs) {
                                if (o instanceof Map) {
                                    @SuppressWarnings("unchecked")
                                    Map<String, Object> io = (Map<String, Object>) o;
                                    ImageData d = new ImageData();
                                    d.id = str(io.get("id"));
                                    d.alt = str(io.get("alt"));
                                    d.base64 = str(io.get("base64"));
                                    d.width = num(io.get("width"));
                                    d.height = num(io.get("height"));
                                    if (!d.base64.isEmpty()) m.images.add(d);
                                }
                            }
                        }
                    }
                } catch (Exception e) {
                    e.printStackTrace();
                    m.text = "(ошибка разбора JSON: " + e.getMessage() + ")\n" + body;
                }
                break;

            default:
                m.text = body;
        }
        return m;
    }

    static String str(Object o) { return o == null ? "" : String.valueOf(o); }
    static int num(Object o) { return o instanceof Number ? ((Number) o).intValue() : 0; }

    // ============================================================
    //  GUI
    // ============================================================

    static void buildGui() {
        JFrame frame = new JFrame("PostServerHH — приём сообщений (порт 9095)");
        frame.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
        frame.setSize(1280, 820);
        frame.setLocationRelativeTo(null);

        JPanel topBar = new JPanel(new BorderLayout(8, 8));
        topBar.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8));

        statusLabel = new JLabel("Порт: " + PORT + " | Сообщений: 0");
        statusLabel.setFont(new Font("SansSerif", Font.BOLD, 13));
        topBar.add(statusLabel, BorderLayout.WEST);

        JButton clearAllBtn = new JButton("Очистить всё");
        clearAllBtn.addActionListener(e -> {
            if (listModel.isEmpty()) return;
            int r = JOptionPane.showConfirmDialog(frame,
                    "Удалить все сообщения?", "Подтвердите",
                    JOptionPane.YES_NO_OPTION);
            if (r == JOptionPane.YES_OPTION) {
                listModel.clear();
                messagesById.clear();
                clearDetails();
                updateStatus();
            }
        });
        topBar.add(clearAllBtn, BorderLayout.EAST);

        list = new JList<>(listModel);
        list.setCellRenderer(new MessageRenderer());
        list.setSelectionMode(ListSelectionModel.SINGLE_SELECTION);
        list.addListSelectionListener(e -> {
            if (!e.getValueIsAdjusting()) showDetails(list.getSelectedValue());
        });
        JScrollPane leftScroll = new JScrollPane(list);
        leftScroll.setPreferredSize(new Dimension(380, 600));

        JPanel detail = new JPanel(new BorderLayout(8, 8));
        detail.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8));

        headerLabel = new JLabel("<html><i>Выберите сообщение слева</i></html>");
        headerLabel.setFont(new Font("SansSerif", Font.BOLD, 13));
        detail.add(headerLabel, BorderLayout.NORTH);

        promptArea = new JTextArea(4, 40);
        promptArea.setEditable(false);
        promptArea.setLineWrap(true);
        promptArea.setWrapStyleWord(true);
        promptArea.setFont(new Font("Monospaced", Font.PLAIN, 12));

        textArea = new JTextArea(12, 40);
        textArea.setEditable(false);
        textArea.setLineWrap(true);
        textArea.setWrapStyleWord(true);
        textArea.setFont(new Font("Monospaced", Font.PLAIN, 12));

        imagesPanel = new JPanel();
        imagesPanel.setLayout(new BoxLayout(imagesPanel, BoxLayout.Y_AXIS));

        JPanel promptBlock = new JPanel(new BorderLayout(4, 4));
        promptBlock.setBorder(BorderFactory.createEmptyBorder(4, 4, 4, 4));
        promptBlock.add(new JLabel("Промпт:"), BorderLayout.NORTH);
        JScrollPane promptScroll = new JScrollPane(promptArea);
        promptScroll.setPreferredSize(new Dimension(700, 100));
        promptBlock.add(promptScroll, BorderLayout.CENTER);

        JPanel textBlock = new JPanel(new BorderLayout(4, 4));
        textBlock.setBorder(BorderFactory.createEmptyBorder(4, 4, 4, 4));
        textBlock.add(new JLabel("Текст:"), BorderLayout.NORTH);
        JScrollPane textScroll = new JScrollPane(textArea);
        textScroll.setPreferredSize(new Dimension(700, 260));
        textBlock.add(textScroll, BorderLayout.CENTER);

        JPanel imgBlock = new JPanel(new BorderLayout(4, 4));
        imgBlock.setBorder(BorderFactory.createEmptyBorder(4, 4, 4, 4));
        imgBlock.add(new JLabel("Изображения:"), BorderLayout.NORTH);
        JScrollPane imgScroll = new JScrollPane(imagesPanel);
        imgScroll.setPreferredSize(new Dimension(700, 260));
        imgBlock.add(imgScroll, BorderLayout.CENTER);

        JPanel centerContent = new JPanel();
        centerContent.setLayout(new BoxLayout(centerContent, BoxLayout.Y_AXIS));
        centerContent.add(promptBlock);
        centerContent.add(textBlock);
        centerContent.add(imgBlock);

        detail.add(new JScrollPane(centerContent), BorderLayout.CENTER);

        JButton deleteBtn = new JButton("Удалить выбранное");
        deleteBtn.addActionListener(e -> {
            int idx = list.getSelectedIndex();
            if (idx >= 0) {
                Message m = listModel.get(idx);
                messagesById.remove(m.id);
                listModel.remove(idx);
                clearDetails();
                updateStatus();
            }
        });
        JPanel bottomBar = new JPanel(new FlowLayout(FlowLayout.RIGHT));
        bottomBar.add(deleteBtn);
        detail.add(bottomBar, BorderLayout.SOUTH);

        JSplitPane split = new JSplitPane(JSplitPane.HORIZONTAL_SPLIT, leftScroll, detail);
        split.setDividerLocation(380);

        frame.add(topBar, BorderLayout.NORTH);
        frame.add(split, BorderLayout.CENTER);
        frame.setVisible(true);
    }

    static void updateStatus() {
        statusLabel.setText("Порт: " + PORT +
                " | Всего: " + messagesById.size() +
                " | Pending: " + countPending());
    }

    static void clearDetails() {
        headerLabel.setText("<html><i>Выберите сообщение слева</i></html>");
        promptArea.setText("");
        textArea.setText("");
        imagesPanel.removeAll();
        imagesPanel.revalidate();
        imagesPanel.repaint();
    }

    static void showDetails(Message m) {
        if (m == null) { clearDetails(); return; }

        String time = new SimpleDateFormat("HH:mm:ss").format(new Date(m.timestamp));
        String mark = m.confirmed ? " ✓" : "";
        headerLabel.setText(String.format(
                "<html><b>[%s]</b> #%d%s от <b>%s</b> в %s</html>",
                m.type, m.id, mark, m.author, time));

        promptArea.setText(m.prompt != null ? m.prompt : "");
        promptArea.setCaretPosition(0);

        textArea.setText(m.text != null ? m.text : "");
        textArea.setCaretPosition(0);

        imagesPanel.removeAll();
        for (ImageData img : m.images) addImageToPanel(img);
        imagesPanel.revalidate();
        imagesPanel.repaint();
    }

    static void addImageToPanel(ImageData img) {
        if (img.base64 == null || img.base64.isEmpty()) return;
        try {
            byte[] bytes = Base64.getDecoder().decode(img.base64);
            BufferedImage bi = ImageIO.read(new ByteArrayInputStream(bytes));
            if (bi == null) {
                imagesPanel.add(new JLabel("Не удалось декодировать: " + img.id));
                return;
            }

            int maxW = 700;
            int w = bi.getWidth(), h = bi.getHeight();
            int dw = w, dh = h;
            if (w > maxW) {
                double s = (double) maxW / w;
                dw = maxW;
                dh = (int) (h * s);
            }

            BufferedImage scaled = new BufferedImage(dw, dh, BufferedImage.TYPE_INT_RGB);
            Graphics2D g = scaled.createGraphics();
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,
                    RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.drawImage(bi, 0, 0, dw, dh, null);
            g.dispose();

            JPanel wrapper = new JPanel();
            wrapper.setLayout(new BoxLayout(wrapper, BoxLayout.Y_AXIS));
            wrapper.setBorder(BorderFactory.createEmptyBorder(4, 4, 8, 4));

            String label = String.format("%s%s — %d×%d",
                    img.id != null && !img.id.isEmpty() ? "[" + img.id + "] " : "",
                    img.alt != null && !img.alt.isEmpty() ? img.alt : "",
                    w, h);
            JLabel l = new JLabel(label);
            l.setAlignmentX(Component.LEFT_ALIGNMENT);
            wrapper.add(l);

            JLabel imgLabel = new JLabel(new ImageIcon(scaled));
            imgLabel.setAlignmentX(Component.LEFT_ALIGNMENT);
            imgLabel.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
            imgLabel.setToolTipText("Клик — открыть в полном размере");
            imgLabel.addMouseListener(new MouseAdapter() {
                @Override
                public void mouseClicked(MouseEvent e) {
                    showFullImage(bi, img.alt != null && !img.alt.isEmpty()
                            ? img.alt : (img.id != null ? img.id : "image"));
                }
            });
            wrapper.add(imgLabel);
            wrapper.add(Box.createVerticalStrut(4));

            imagesPanel.add(wrapper);
        } catch (Exception ex) {
            ex.printStackTrace();
            imagesPanel.add(new JLabel("Ошибка декодирования " + img.id
                    + ": " + ex.getMessage()));
        }
    }

    static void showFullImage(BufferedImage img, String title) {
        JFrame f = new JFrame(title);
        f.add(new JScrollPane(new JLabel(new ImageIcon(img))));
        f.setSize(Math.min(img.getWidth() + 60, 1400),
                Math.min(img.getHeight() + 100, 900));
        f.setLocationRelativeTo(null);
        f.setVisible(true);
    }

    // ============================================================
    //  Модели
    // ============================================================

    static class Message {
        long id;
        String type;
        String author;
        String rawBody;
        String prompt;
        String text;
        String imageBase64;
        List<ImageData> images = new ArrayList<>();
        long timestamp;
        volatile boolean confirmed = false;
    }

    static class ImageData {
        String id;
        String alt;
        String base64;
        int width;
        int height;
    }

    static class MessageRenderer extends DefaultListCellRenderer {
        @Override
        public Component getListCellRendererComponent(JList<?> list, Object value,
                                                      int index, boolean isSelected,
                                                      boolean cellHasFocus) {
            super.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus);
            if (value instanceof Message) {
                Message m = (Message) value;
                String time = new SimpleDateFormat("HH:mm:ss")
                        .format(new Date(m.timestamp));

                StringBuilder preview = new StringBuilder();
                if ("DOC".equals(m.type) && m.prompt != null && !m.prompt.isEmpty()) {
                    preview.append("[промпт: ")
                            .append(truncate(m.prompt, 22)).append("] ");
                }
                String content = m.text != null ? m.text : "";
                if (content.isEmpty() && !m.images.isEmpty()) {
                    content = "(image)";
                }
                preview.append(truncate(content, 42));

                int imgCount = m.images.size();
                if (imgCount > 0) preview.append(" [🖼 ").append(imgCount).append("]");

                String mark = m.confirmed ? " <span style='color:#2a7a2a'>✓</span>" : "";

                setText(String.format(
                        "<html><b>#%d</b> [%s][%s] %s%s<br>" +
                                "<span style='color:#888'>%s</span></html>",
                        m.id, m.type, m.author, time, mark,
                        escapeHtml(preview.toString())));
            }
            return this;
        }

        static String truncate(String s, int max) {
            if (s == null) return "";
            s = s.replaceAll("\\s+", " ").trim();
            return s.length() > max ? s.substring(0, max) + "…" : s;
        }

        static String escapeHtml(String s) {
            return s.replace("&", "&amp;")
                    .replace("<", "&lt;")
                    .replace(">", "&gt;");
        }
    }

    // ============================================================
    //  Минимальный JSON-парсер (без внешних зависимостей)
    // ============================================================

    static class JsonParser {
        private final String s;
        private int pos;

        private JsonParser(String s) { this.s = s; }

        static Object parse(String s) {
            JsonParser p = new JsonParser(s);
            p.skipWs();
            return p.parseValue();
        }

        private void skipWs() {
            while (pos < s.length()) {
                char c = s.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos++;
                else break;
            }
        }

        private Object parseValue() {
            skipWs();
            if (pos >= s.length()) return null;
            char c = s.charAt(pos);
            if (c == '{') return parseObject();
            if (c == '[') return parseArray();
            if (c == '"') return parseString();
            if (c == 't') { pos += 4; return Boolean.TRUE; }
            if (c == 'f') { pos += 5; return Boolean.FALSE; }
            if (c == 'n') { pos += 4; return null; }
            return parseNumber();
        }

        private Map<String, Object> parseObject() {
            Map<String, Object> m = new LinkedHashMap<>();
            pos++; skipWs();
            if (pos < s.length() && s.charAt(pos) == '}') { pos++; return m; }
            while (true) {
                skipWs();
                String key = parseString();
                skipWs();
                if (pos >= s.length() || s.charAt(pos) != ':') return m;
                pos++;
                Object val = parseValue();
                m.put(key, val);
                skipWs();
                if (pos >= s.length()) return m;
                char c = s.charAt(pos);
                if (c == ',') { pos++; continue; }
                if (c == '}') { pos++; return m; }
                return m;
            }
        }

        private List<Object> parseArray() {
            List<Object> list = new ArrayList<>();
            pos++; skipWs();
            if (pos < s.length() && s.charAt(pos) == ']') { pos++; return list; }
            while (true) {
                list.add(parseValue());
                skipWs();
                if (pos >= s.length()) return list;
                char c = s.charAt(pos);
                if (c == ',') { pos++; continue; }
                if (c == ']') { pos++; return list; }
                return list;
            }
        }

        private String parseString() {
            StringBuilder sb = new StringBuilder();
            if (pos >= s.length() || s.charAt(pos) != '"') return sb.toString();
            pos++;
            while (pos < s.length()) {
                char c = s.charAt(pos++);
                if (c == '"') return sb.toString();
                if (c == '\\') {
                    if (pos >= s.length()) break;
                    char e = s.charAt(pos++);
                    switch (e) {
                        case '"': sb.append('"'); break;
                        case '\\': sb.append('\\'); break;
                        case '/': sb.append('/'); break;
                        case 'b': sb.append('\b'); break;
                        case 'f': sb.append('\f'); break;
                        case 'n': sb.append('\n'); break;
                        case 'r': sb.append('\r'); break;
                        case 't': sb.append('\t'); break;
                        case 'u':
                            if (pos + 4 <= s.length()) {
                                String hex = s.substring(pos, pos + 4);
                                pos += 4;
                                try { sb.append((char) Integer.parseInt(hex, 16)); }
                                catch (NumberFormatException ignored) {}
                            }
                            break;
                        default: sb.append(e);
                    }
                } else {
                    sb.append(c);
                }
            }
            return sb.toString();
        }

        private Object parseNumber() {
            int start = pos;
            if (pos < s.length() && s.charAt(pos) == '-') pos++;
            while (pos < s.length()) {
                char c = s.charAt(pos);
                if ((c >= '0' && c <= '9') || c == '.' || c == 'e'
                        || c == 'E' || c == '+' || c == '-') pos++;
                else break;
            }
            String num = s.substring(start, pos);
            try {
                if (num.contains(".") || num.contains("e") || num.contains("E")) {
                    return Double.parseDouble(num);
                }
                return Long.parseLong(num);
            } catch (NumberFormatException e) {
                return 0;
            }
        }
    }
}