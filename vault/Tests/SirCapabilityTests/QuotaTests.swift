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
