import Foundation

/// Accept exactly one start URL from the trusted CLI's stdout.
public struct Session {
    public let initial: URL
    private let port: Int

    public init?(_ line: String) {
        guard line.utf8.count < 128,
              line.wholeMatch(of: #/http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}\/\?key=[0-9a-f]{64}/#) != nil,
              let url = URL(string: line), let port = url.port,
              (1024...65535).contains(port) else { return nil }
        self.initial = url
        self.port = port
    }

    public func permits(_ url: URL) -> Bool {
        guard url.scheme == "http", url.host == "127.0.0.1",
              url.port == port, url.user == nil, url.password == nil else { return false }
        if url == initial { return true }
        return url.path().wholeMatch(of: #/\/dashboard-[0-9a-f]{64}\/[^\\]*/#) != nil
    }
}
