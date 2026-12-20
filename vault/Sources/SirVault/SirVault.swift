import AppKit
import CryptoKit
import LocalAuthentication
import Security
import SirCapability

struct Connection {
    let path: String
    let account: String

    init() throws {
        path = FileManager.default.currentDirectoryPath
        guard path != "/", path.utf8.count <= 260,
              path.wholeMatch(of: #/[a-zA-Z0-9 _./+\-]+/#) != nil else { throw Denied.unavailable }
        let info = try FileManager.default.attributesOfItem(atPath: path)
        guard let disk = info[.systemNumber] as? NSNumber, let file = info[.systemFileNumber] as? NSNumber
        else { throw Denied.unavailable }
        let identity = "\(disk):\(file):\(path)"
        account = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "sh.sir.github-quota.v1",
         kSecAttrAccount as String: account]
    }

    func read() throws -> Data {
        guard try Connection().account == account else { throw Denied.unavailable }
        let context = LAContext()
        context.interactionNotAllowed = true
        var item = query
        item[kSecUseAuthenticationContext as String] = context
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { throw Denied.unavailable }
        return data
    }

    @MainActor func approve(_ title: String, action: String, field: NSSecureTextField? = nil) -> Bool {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = "Project folder\n\(path)\n\nGitHub REST quota only. Allow only if you initiated this operation."
        alert.accessoryView = field
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: action)
        NSApp.activate(ignoringOtherApps: true)
        return alert.runModal() == .alertSecondButtonReturn
    }

    @MainActor func enroll() throws {
        let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.placeholderString = "GitHub token"
        defer { field.stringValue = "" }
        guard approve("Save a new connection in Keychain?", action: "Save", field: field),
              field.stringValue.wholeMatch(of: #/[a-zA-Z0-9_-]{1,512}/#) != nil
        else { throw Denied.unavailable }
        var item = query
        item[kSecValueData as String] = Data(field.stringValue.utf8)
        item[kSecAttrLabel as String] = "Sir GitHub quota · " + String(account.prefix(12))
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Denied.unavailable }
    }
}

@main
struct SirVault {
    @MainActor static func main() async {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        do {
            guard CommandLine.arguments.count == 2 else { throw Denied.unavailable }
            let connection = try Connection()
            switch CommandLine.arguments[1] {
            case "enroll":
                try connection.enroll()
            case "forget":
                guard connection.approve("Delete this connection from Keychain?", action: "Delete"),
                      SecItemDelete(connection.query as CFDictionary) == errSecSuccess else { throw Denied.unavailable }
            case "quota":
                guard let input = try FileHandle.standardInput.read(upToCount: 513), input.count <= 512
                else { throw Denied.unavailable }
                let binding = try JSONDecoder().decode(Binding.self, from: input)
                try binding.validate(in: connection.path)
                let quota = try await QuotaBroker.read(authorize: {
                    connection.approve("Allow one GET to api.github.com/rate_limit?\n\(binding.file)\nSHA-256 \(binding.revision)", action: "Allow once")
                }, credential: {
                    try binding.validate(in: connection.path)
                    return try connection.read()
                }, send: FixedDestination.send)
                FileHandle.standardOutput.write(try JSONEncoder().encode(quota))
            default: throw Denied.unavailable
            }
        } catch {
            FileHandle.standardError.write(Data("Sir Vault operation unavailable.\n".utf8))
            exit(1)
        }
    }
}
