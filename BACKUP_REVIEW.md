# Wizard and backup review

Branch `fix/wizard-backup-recovery` starts at `v0.5.1` (`257b95d0`). Review with `git diff v0.5.1...HEAD`. There is no database migration, new RPC, or backup format change.

## Remote destination change

`BACKUP_REMOTE` is the only remote selector. An explicit environment value overwrites the saved setting. With neither present, Pub selects `disabled`. Existing installer nodes will not contact the managed service for uploads by default. The wizard and dashboard keep their existing RPC shapes. Local copies can accompany any mode.

**Upgrade impact** — Operators relying on legacy remote backups must set `BACKUP_REMOTE=cloud` or `BACKUP_REMOTE=sftp` before startup or restore to continue uploads. Legacy flags are ignored. Confirm this change is in the release notes before tagging.

## What failed

On an empty destination, a failed startup address lookup left Pub with no `indexes` row. The publisher skipped that row, committed the other files, and let a swap flush succeed. The restore reader rejected the same manifest. The failure could persist until the next address or restart.

## Where to look

| Area | Expected behavior |
| --- | --- |
| [Publisher](src/services/backup/backupManager.ts) and [startup](src/services/main/init.ts) | The first publish requires a full snapshot. Retry missing keys and LND snapshots before opening the export transaction. A missing required manifest entry blocks a partial publish and schedules a full one. Keep the previous manifest on failure. |
| [Swap gate](src/services/backup/backupManager.ts) | With a destination configured, an immediate flush must commit to at least one destination. No destination keeps the manual backup behavior. A working local copy can still satisfy this gate during a remote outage. |
| [LND reconnect](src/services/main/unlocker.ts) | Attach the stream before requesting a fresh channel backup. A newer stream update wins over a slow export. Failed exports retry while the subscription is live. |
| [Wizard server](src/services/wizard/index.ts) and [client](static/js/app.js) | Reject unavailable or environment-locked choices before writing setup. Read back the saved destination before advancing. A missing manifest and a missing file inside a backup lead to different recovery screens. |
| [Recovery phrase](static/index.html) | Clear restore words and SFTP credentials on success, including when the next state request fails. After enrollment, the operator checks the words offline using the admin wallet. The guest wizard stores only an acknowledgement keyed by app ID for this reminder. |

## Review boundaries

- Managed access policy belongs in PubFTPService. A rejected SFTP login triggers a provisioning request with the seed-derived public key. Check eligibility during provisioning and enforce it for existing accounts too. Preserve recovery access if a subscription ends.
- A saved setting does not establish that the first upload succeeded. Destination health, last success, and dashboard reporting over Nostr remain separate work.
- The manifest check covers required entries. It does not re-download and decrypt unchanged files on every update. An external deletion of a named file can still break recovery.
- A missing initial LND snapshot delays all new backup data. Watch for repeated retry logs. The previous snapshot may be stale.
- The seed acknowledgement is voluntary and browser-local. It cannot prove the user has the words. The existing admin-only seed RPC is unchanged.
- Managed backups retain the built-in host key. For a custom SFTP host, setup still permits an unknown fingerprint. Restore requires the verified fingerprint.

## Verification

TypeScript compilation passed with `tsc -p tsconfig.test.json`. All seven targeted suites passed, including `wizardBackup`, `backupLocal`, `backupCloud`, `backupCrypto`, `adminNodeSettings`, `swapBackupExport`, and `reverseSwapResume`. The storage fixtures use `ALLOW_BALANCE_MIGRATION=true` in the test process only. The loopback SFTP tests allow more time for socket latency while keeping the transfer longer than the idle timeout. Production deadlines are unchanged.

For an appliance smoke test, use disposable wallets and a separate backup directory.

1. Fail the first address lookup, then let it recover without creating an address. Check that the previous manifest remains unchanged, a configured swap flush fails during the outage, and the retry produces a readable backup.
2. Interrupt the backup stream, change channel state, and reconnect without another channel event. Verify that the next backup contains the new channel state.
3. Set `BACKUP_REMOTE=disabled` in the environment. Selecting managed backup should show an error. Keeping **No remote backup** should work.
4. Complete a restore, use Back, and verify empty secret fields. Pair the admin wallet, acknowledge the offline copy, then reload. Check that another app still gets its own reminder.

The automated checks used a simulated LND stream and local SFTP servers. Mobile-width Chrome checks with mocked wizard responses passed for Back navigation, rejected backup settings, and acknowledgement persistence after reload. A live appliance restore and managed-service upload still need integration coverage.
