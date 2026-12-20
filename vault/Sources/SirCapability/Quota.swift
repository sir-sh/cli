import Foundation
import CryptoKit

public struct Quota: Equatable, Codable {
    public let remaining: Int
    public let limit: Int
}

public enum Denied: Error { case unavailable }

/// A single, non-configurable operation. The caller receives two counters only.
public enum QuotaBroker {
    private struct Reply: Decodable { let rate: Quota }

    public static func read(authorize: @MainActor () -> Bool, credential: () throws -> Data,
                            send: (URLRequest) async throws -> (Data, Int)) async throws -> Quota {
        guard await authorize() else { throw Denied.unavailable }
        do {
            let bytes = try credential()
            guard (1...512).contains(bytes.count),
                  let token = String(data: bytes, encoding: .ascii),
                  token.wholeMatch(of: #/[a-zA-Z0-9_-]+/#) != nil else { throw Denied.unavailable }
            var request = URLRequest(url: URL(string: "https://api.github.com/rate_limit")!)
            request.httpMethod = "GET"
            request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
            request.setValue("Sir-Quota", forHTTPHeaderField: "User-Agent")
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            let (body, status) = try await send(request)
            guard status == 200, body.count <= 65536 else { throw Denied.unavailable }
            let quota = try JSONDecoder().decode(Reply.self, from: body).rate
            guard (0...100000000).contains(quota.limit), (0...quota.limit).contains(quota.remaining)
            else { throw Denied.unavailable }
            return quota
        } catch {
            throw Denied.unavailable
        }
    }
}

public final class FixedDestination: NSObject, URLSessionTaskDelegate {
    public func urlSession(_ session: URLSession, task: URLSessionTask,
                           willPerformHTTPRedirection response: HTTPURLResponse,
                           newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    public static func send(_ request: URLRequest) async throws -> (Data, Int) {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForResource = 12
        let session = URLSession(configuration: config, delegate: FixedDestination(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.url == request.url else { throw Denied.unavailable }
        return (data, http.statusCode)
    }
}


public struct Binding: Decodable {
    public let file: String
    public let revision: String

    public func validate(in project: String) throws {
        guard file.wholeMatch(of: #/[a-zA-Z0-9][a-zA-Z0-9_.\-]{0,79}\.ya?ml/#) != nil,
              revision.wholeMatch(of: #/[0-9a-f]{64}/#) != nil else { throw Denied.unavailable }
        let source = URL(fileURLWithPath: project).appendingPathComponent(".sir/workflows/" + file)
        guard source.resolvingSymlinksInPath().path == source.path,
              try source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
        else { throw Denied.unavailable }
        let handle = try FileHandle(forReadingFrom: source)
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: 1048577), data.count <= 1048576 else { throw Denied.unavailable }
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        guard digest == revision else { throw Denied.unavailable }
    }
}
