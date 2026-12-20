import XCTest
@testable import SirCapability

final class QuotaTests: XCTestCase {
    func testApprovalUsesTheMainThread() async {
        do {
            _ = try await QuotaBroker.read(authorize: {
                XCTAssertTrue(Thread.isMainThread)
                return false
            }, credential: { XCTFail("No Keychain lookup expected"); throw Denied.unavailable },
               send: { _ in XCTFail("No transport expected"); throw Denied.unavailable })
            XCTFail("Denied operation")
        } catch { XCTAssertTrue(error is Denied) }
    }

    func testProjectsTwoIntegersOnly() async throws {
        let output = try await QuotaBroker.read(authorize: { true }, credential: { Data("fixture".utf8) }) { request in
            XCTAssertEqual(request.url?.absoluteString, "https://api.github.com/rate_limit")
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer fixture")
            return (Data(#"{"unexpected":"fixture","rate":{"remaining":3,"limit":5,"other":"private"}}"#.utf8), 200)
        }
        let result = try JSONSerialization.jsonObject(with: JSONEncoder().encode(output)) as? [String:Int]
        XCTAssertEqual(result, ["remaining":3, "limit":5])
    }

    func testDenyLockAndRevocationPreventSending() async {
        for authorized in [false, true] {
            do {
                _ = try await QuotaBroker.read(authorize: { authorized }, credential: {
                    XCTAssertTrue(authorized)
                    throw Denied.unavailable
                }, send: { _ in XCTFail("No network permitted"); throw Denied.unavailable })
                XCTFail("Expected failure")
            } catch { XCTAssertTrue(error is Denied) }
        }
    }

    func testInvalidAndRedirectedRepliesFailClosed() async {
        let invalid = Data(#"{"rate":{"remaining":6,"limit":5}}"#.utf8)
        for (data, status) in [(invalid, 200), (Data("private".utf8), 401), (Data(), 302)] {
            do {
                _ = try await QuotaBroker.read(authorize: { true }, credential: { Data("fixture".utf8) },
                                               send: { _ in (data, status) })
                XCTFail("Expected failure")
            } catch { XCTAssertTrue(error is Denied) }
        }
    }
}

extension QuotaTests {
    func testWorkflowRevisionAndPath() throws {
        let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent(UUID().uuidString)
        let directory = root.appendingPathComponent(".sir/workflows")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let path = directory.appendingPathComponent("quota.yml")
        try Data("abc".utf8).write(to: path)
        let json = #"{"file":"quota.yml","revision":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}"#
        let binding = try JSONDecoder().decode(Binding.self, from: Data(json.utf8))
        try binding.validate(in: root.path)
        try Data("changed".utf8).write(to: path)
        XCTAssertThrowsError(try binding.validate(in: root.path))
        let invalid = json.replacingOccurrences(of: "quota.yml", with: "../quota.yml")
        XCTAssertThrowsError(try JSONDecoder().decode(Binding.self, from: Data(invalid.utf8)).validate(in: root.path))
    }
}
