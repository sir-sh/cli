// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SirVault",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "SirCapability"),
        .executableTarget(name: "SirVault", dependencies: ["SirCapability"]),
        .testTarget(name: "SirCapabilityTests", dependencies: ["SirCapability"]),
    ]
)
