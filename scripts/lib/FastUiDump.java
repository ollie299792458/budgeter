import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Fast, no-idle-wait Accessibility UI hierarchy dumper for Android ADB automation.
 * Supports one-shot stdout mode (default), `--server [port]` HTTP mode over `adb forward`,
 * and `--daemon` stdin/stdout mode.
 */
public final class FastUiDump {
  private static final int MAX_DEPTH = 80;
  private static final int DEFAULT_PORT = 17389;
  private static final String END_MARKER = "<<<END_DUMP>>>";

  public static void main(String[] args) throws Exception {
    boolean daemonMode = args != null && args.length > 0 && "--daemon".equals(args[0]);
    boolean serverMode = args != null && args.length > 0 && "--server".equals(args[0]);
    int serverPort = DEFAULT_PORT;
    if (serverMode && args.length > 1) {
      serverPort = Integer.parseInt(args[1]);
    }

    Class<?> wrapperClass = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
    Object wrapper = wrapperClass.getDeclaredConstructor().newInstance();
    Method connect = wrapperClass.getMethod("connect");
    Method disconnect = wrapperClass.getMethod("disconnect");
    Method getUiAutomation = wrapperClass.getMethod("getUiAutomation");

    connect.invoke(wrapper);
    try {
      UiAutomation ui = (UiAutomation) getUiAutomation.invoke(wrapper);
      if (ui == null) {
        throw new IllegalStateException("UiAutomation is null");
      }

      AccessibilityServiceInfo info = ui.getServiceInfo();
      if (info != null) {
        info.flags |= AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
            | AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        ui.setServiceInfo(info);
      }

      if (serverMode) {
        runHttpServer(ui, serverPort);
        return;
      }

      if (!daemonMode) {
        System.out.print(dumpOnce(ui, 15, 150));
        System.out.flush();
        return;
      }

      System.out.println("READY");
      System.out.flush();

      BufferedReader reader = new BufferedReader(
          new InputStreamReader(System.in, StandardCharsets.UTF_8));
      String line;
      while ((line = reader.readLine()) != null) {
        String cmd = line.trim();
        if (cmd.isEmpty()) continue;
        if ("QUIT".equalsIgnoreCase(cmd)) break;
        if ("PING".equalsIgnoreCase(cmd)) {
          System.out.println("PONG");
          System.out.flush();
          continue;
        }
        if ("DUMP".equalsIgnoreCase(cmd)) {
          try {
            System.out.print(dumpOnce(ui, 10, 100));
          } catch (Throwable err) {
            System.out.println("<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>");
            System.out.println("<hierarchy rotation=\"0\"></hierarchy>");
          }
          System.out.println(END_MARKER);
          System.out.flush();
        }
      }
    } finally {
      try {
        disconnect.invoke(wrapper);
      } catch (Throwable ignored) {
        // ignore cleanup failure
      }
    }
  }

  private static void runHttpServer(UiAutomation ui, int port) throws Exception {
    ServerSocket server = new ServerSocket();
    server.setReuseAddress(true);
    server.bind(new java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 8);
    try {
      while (true) {
        boolean shouldQuit = false;
        try (Socket sock = server.accept()) {
          sock.setSoTimeout(5000);
          BufferedReader in = new BufferedReader(
              new InputStreamReader(sock.getInputStream(), StandardCharsets.US_ASCII));
          String reqLine = in.readLine();
          if (reqLine == null) continue;
          // Drain HTTP headers until blank line
          String headerLine;
          while ((headerLine = in.readLine()) != null && !headerLine.isEmpty()) {
            // discard headers
          }

          OutputStream out = sock.getOutputStream();
          if (reqLine.startsWith("GET /quit")) {
            writeHttpResponse(out, "text/plain; charset=utf-8", "BYE\n".getBytes(StandardCharsets.UTF_8));
            shouldQuit = true;
          } else if (reqLine.startsWith("GET /ping")) {
            writeHttpResponse(out, "text/plain; charset=utf-8", "PONG".getBytes(StandardCharsets.UTF_8));
          } else {
            String xml;
            try {
              xml = dumpOnce(ui, 10, 100);
            } catch (Throwable err) {
              xml = "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<hierarchy rotation=\"0\"></hierarchy>\n";
            }
            writeHttpResponse(out, "application/xml; charset=utf-8", xml.getBytes(StandardCharsets.UTF_8));
          }
        } catch (Throwable ignored) {
          // keep server alive on transient client error
        }
        if (shouldQuit) break;
      }
    } finally {
      try {
        server.close();
      } catch (Throwable ignored) {
        // ignore
      }
    }
  }

  private static void writeHttpResponse(OutputStream out, String contentType, byte[] body)
      throws Exception {
    String headers = "HTTP/1.1 200 OK\r\n"
        + "Content-Type: " + contentType + "\r\n"
        + "Content-Length: " + body.length + "\r\n"
        + "Connection: close\r\n\r\n";
    out.write(headers.getBytes(StandardCharsets.US_ASCII));
    out.write(body);
    out.flush();
  }

  private static String dumpOnce(UiAutomation ui, int maxAttempts, int sleepMs)
      throws InterruptedException {
    AccessibilityNodeInfo root = null;
    for (int attempt = 0; attempt < maxAttempts; attempt++) {
      root = ui.getRootInActiveWindow();
      if (root != null) break;
      Thread.sleep(sleepMs);
    }

    StringBuilder sb = new StringBuilder(32768);
    sb.append("<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n");
    sb.append("<hierarchy rotation=\"0\">\n");

    if (root != null) {
      appendNode(root, sb, 0);
    } else {
      List<AccessibilityWindowInfo> windows = ui.getWindows();
      if (windows != null) {
        for (AccessibilityWindowInfo win : windows) {
          if (win == null || win.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
          AccessibilityNodeInfo winRoot = win.getRoot();
          if (winRoot != null) {
            appendNode(winRoot, sb, 0);
          }
        }
      }
    }

    sb.append("</hierarchy>\n");
    return sb.toString();
  }

  private static void appendNode(AccessibilityNodeInfo node, StringBuilder sb, int depth) {
    if (node == null || depth > MAX_DEPTH) return;

    boolean visible = node.isVisibleToUser();
    if (visible) {
      Rect bounds = new Rect();
      node.getBoundsInScreen(bounds);
      if (bounds.right > bounds.left && bounds.bottom > bounds.top) {
        sb.append("  <node");
        appendAttr(sb, "text", safeCharSeq(node.getText()));
        appendAttr(sb, "resource-id", safeString(node.getViewIdResourceName()));
        appendAttr(sb, "class", safeCharSeq(node.getClassName()));
        appendAttr(sb, "content-desc", safeCharSeq(node.getContentDescription()));
        appendAttr(sb, "clickable", node.isClickable() ? "true" : "false");
        sb.append(" bounds=\"[")
            .append(bounds.left)
            .append(',')
            .append(bounds.top)
            .append("][")
            .append(bounds.right)
            .append(',')
            .append(bounds.bottom)
            .append("]\" />\n");
      }
    }

    int count = 0;
    try {
      count = node.getChildCount();
    } catch (Throwable ignored) {
      return;
    }
    for (int i = 0; i < count; i++) {
      try {
        AccessibilityNodeInfo child = node.getChild(i);
        if (child != null) {
          appendNode(child, sb, depth + 1);
        }
      } catch (Throwable ignored) {
        // Skip detached RecyclerView child
      }
    }
  }

  private static String safeCharSeq(CharSequence cs) {
    return cs == null ? "" : cs.toString();
  }

  private static String safeString(String s) {
    return s == null ? "" : s;
  }

  private static void appendAttr(StringBuilder sb, String name, String raw) {
    sb.append(' ').append(name).append("=\"");
    for (int i = 0; i < raw.length(); i++) {
      char c = raw.charAt(i);
      switch (c) {
        case '&':
          sb.append("&amp;");
          break;
        case '<':
          sb.append("&lt;");
          break;
        case '>':
          sb.append("&gt;");
          break;
        case '"':
          sb.append("&quot;");
          break;
        case '\r':
        case '\n':
        case '\t':
          sb.append(' ');
          break;
        default:
          sb.append(c);
          break;
      }
    }
    sb.append('"');
  }
}
