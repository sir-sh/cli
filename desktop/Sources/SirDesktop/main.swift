import AppKit
import SirSession
import WebKit

@MainActor
final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow?
    private var view: WKWebView?
    private var session: Session?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1060, height: 760),
                              styleMask: [.titled, .closable, .resizable, .miniaturizable],
                              backing: .buffered, defer: false)
        window.title = "Sir · Local"
        window.minSize = NSSize(width: 380, height: 420)
        window.isReleasedWhenClosed = false
        self.window = window
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = .all
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        self.view = web
        window.contentView = web
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        DispatchQueue.global(qos: .userInitiated).async {
            var connected = false
            while let line = readLine() {
                if !connected, let session = Session(line) {
                    connected = true
                    DispatchQueue.main.async { self.connect(session) }
                }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    func connect(_ session: Session) {
        self.session = session
        view?.load(URLRequest(url: session.initial, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard action.targetFrame?.isMainFrame == true, !action.shouldPerformDownload,
              let url = action.request.url, session?.permits(url) == true else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

guard isatty(STDIN_FILENO) == 0 else {
    FileHandle.standardError.write(Data("Start from your project with sir start | SirDesktop\n".utf8))
    exit(2)
}
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let desktop = Desktop()
    app.delegate = desktop
    app.setActivationPolicy(.regular)
    let menu = NSMenu()
    let item = menu.addItem(withTitle: "Sir", action: nil, keyEquivalent: "")
    item.submenu = NSMenu()
    item.submenu?.addItem(withTitle: "Quit Sir", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let edit = menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
    edit.submenu = NSMenu()
    for (name, action, key) in [("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] {
        edit.submenu?.addItem(withTitle: name, action: NSSelectorFromString(action), keyEquivalent: key)
    }
    app.mainMenu = menu
    app.run()
}
