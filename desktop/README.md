# Sir Desktop for macOS

This experimental macOS 13+ text client hosts the local dashboard in a private WebKit window. It works with an installed Sir checkout that supports `sir start`. No hosted account is needed.

Build from the root of the trusted CLI checkout with Xcode and Swift 5.9 or later.

```sh
cd desktop
swift test
swift build -c release
client="$PWD/.build/release/SirDesktop"
```

In that shell, change to a trusted project directory and run the following command.

```sh
sir start | "$client"
```

Pipe the installed CLI's standard output directly to the client. Never save, paste or forward the address, which contains a private session key. Use a fresh project terminal for approvals. Review the project, workflow and arguments before approving.

The client reads one loopback URL and limits navigation to the same port. WebKit uses an ephemeral data store. External links, downloads through navigation actions, camera and microphone access are disabled. Leave provider voice unconfigured when using this client. The dashboard can still contact the live registry when asked. No remote subscription is required.

Use Ctrl+C in the original terminal to stop the server. Closing the window alone does not stop the CLI. The desktop client exits when the CLI closes the pipe. External schedule entries have their own lifetime.

This is a source build without a signed app bundle, automatic updates, embedded runtime or OS background service.
