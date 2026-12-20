import XCTest
import SirSession

final class SessionTests: XCTestCase {
    let origin = "http://127.0.0.1:8765"
    let hex = String(repeating: "a", count: 64)

    func testInputBoundary() {
        let start = origin + "/?key=" + hex
        XCTAssertNotNil(Session(start))
        for bad in ["prefix " + start, start + "#more", start + "a", String(start.dropLast()),
                    start.replacingOccurrences(of: "8765", with: "65536"),
                    start.replacingOccurrences(of: "127.0.0.1", with: "localhost")] {
            XCTAssertNil(Session(bad))
        }
    }

    func testNavigation() throws {
        let session = try XCTUnwrap(Session(origin + "/?key=" + hex))
        let path = "/dashboard-" + hex + "/"
        XCTAssertTrue(session.permits(session.initial))
        XCTAssertTrue(session.permits(try XCTUnwrap(URL(string: origin + path + "preview?name=test"))))
        for bad in ["https://example.org", "http://127.0.0.1:8766", "http://user@127.0.0.1:8765",
                    "https://127.0.0.1:8765", "file:///tmp", "http://127.0.0.1.example.org:8765"] {
            XCTAssertFalse(session.permits(try XCTUnwrap(URL(string: bad + path))))
        }
        XCTAssertFalse(session.permits(try XCTUnwrap(URL(string: origin + "/other"))))
    }
}
