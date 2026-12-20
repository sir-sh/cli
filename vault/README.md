# Sir Vault · macOS capability preview

The built-in `vault.github-quota` task asks a native helper for the remaining GitHub REST API quota. This source preview supports macOS 13 or later with a graphical login and Swift 5.9 or later. Other hosts and missing helpers fail closed. No task arguments, arbitrary URLs or credential export commands are available.

## Build a trusted copy

Build in a trusted Sir CLI checkout, separate from the projects where you use it. Review the helper source and protect that checkout and its build outputs from edits by others.

```sh
cd vault
swift test
swift build -c release
helper="$PWD/.build/release/SirVault"
```

The tests use synthetic values and simulated responses. No Keychain account or live API request is needed for testing. The PHP adapter expects the release binary in this checkout. Packaged CLI archives are unsupported.

## Connect a project

Use the same terminal to change to the trusted project root. Use a short-lived GitHub token with minimal access for the [quota endpoint](https://docs.github.com/en/rest/rate-limit/rate-limit). Only supply it to the native secure field after launching enrollment yourself. Keep it out of prompts, YAML, command arguments, environment variables and logs.

1. Run `"$helper" enroll` from the project root and check the folder in the native prompt. Cancel unexpected prompts. Enrollment adds one generic password in the user's Keychain under service `sh.sir.github-quota.v1`. It refuses to overwrite an existing entry.
2. Save the example below as `.sir/workflows/quota.yml` in the same project. Run `sir run quota --dry-run --non-interactive` to preview it.
3. Use `sir plan quota` to review the interactive and network effects. Only a direct interactive terminal run may open the dialog. Both `--yes` and `--non-interactive` refuse the operation. Run `sir run quota` when you want to make the request. Confirm the project, workflow filename, SHA-256 revision and destination in the native window. Cancel is the default. Each call needs a new approval within the CLI timeout. The helper sends a single HTTPS GET to GitHub with the credential, with no redirects or shared cookie storage. Only the numeric counters reach the workflow.
4. To remove the local connection run `"$helper" forget` and confirm in the native window. Revoke the token separately at GitHub. To rotate, remove the entry and enroll again. Do this before moving or replacing the folder.

```yaml
description: Read my GitHub REST quota
steps:
  - task: vault.github-quota
    saveAs: quota
  - name: Show numeric counters
    shell: "echo {{shellQuote(quota.remaining)}} of {{shellQuote(quota.limit)}} remaining"
```

## Boundaries

The helper derives the account from the absolute folder path and filesystem identity. It currently accepts short ASCII project paths containing letters, digits, spaces and `_./+-`. A moved folder, changed signing identity, denied access or unavailable Keychain may require manual recovery using Keychain Access. Never grant broad access to the item.

Approval covers one operation for a displayed project-local YAML file and revision. The helper checks its SHA-256 before and after the dialog. Symbolic links, inherited definitions, files over 1 MiB and non-ASCII names are ineligible. This binds the file, not its inputs or external dependencies. Any local program in the project could request the same dialog. The credential enters the trusted native helper's memory and GitHub's HTTPS request. This is a fixed connector for trusted projects. It does not sandbox other workflows, protect against a compromised login session, isolate a hostile same-user process, or remove credentials already present in the surrounding shell. Never run untrusted code under your login. The CLI does not use this capability for unattended routines or hosted approvals.
