const COMMUNITY_RELAY_URL = 'wss://relay.lightning.pub';
const INVITE_LINK_BASE = 'https://my.shockwallet.app/#/sources?addSource=';

function isMissingBackupError(msg) {
    const s = (msg || '').toLowerCase();
    // Local shard errors also mention manifest.json in the directory instructions.
    return s.includes('(missing manifest.json)')
        || s.includes('no backup file manifest.json on the sftp server')
        || s.includes('manifest.json not found or path is not a readable directory');
}

window.wizard = function () {
    return {
        step: 'welcome',
        history: ['welcome'],
        loading: true,
        error: null,

        // Form Data
        nodeName: '',
        avatarUrl: '',
        relayUrl: '',

        // Relay Data
        relayTier: 'free',
        customRelays: [{ url: '', state: 'idle', error: null }],
        useCustomRelay: false,
        automateLiquidity: null,

        // Liquidity / Backup
        liquidityChoice: 'manual',
        seedConfirmed: false,
        backupChoice: 'manual',
        backupHost: '',
        backupPort: 22,
        backupUser: '',
        backupPass: '',
        backupFingerprint: '',
        showLiquidityQuestion: false,

        // Connect
        connectStringRaw: '',
        qrRevealed: false,
        connectPollTimer: null,

        // Status
        serviceState: null,
        editingNodeName: false,
        editingAvatar: false,
        editingNostr: false,
        statusSaving: false,
        showResetBox: false,
        resetBoxContent: '',

        // BACKUP CHANGE: Restore flow state
        restoreIntent: '',
        restorePhrase: '',
        restorePhraseError: '',
        restoreSource: 'cloud',
        restoreSftpHost: '',
        restoreSftpPort: 22,
        restoreSftpUser: '',
        restoreSftpPass: '',
        restoreSftpFingerprint: '',
        restoreLocalPath: '',
        restoreError: '',
        restoreLoading: false,

        async init() {
            await this.loadState();
            document.body.classList.add('wizard-ready');

            window.addEventListener('pagehide', () => {
                this.clearRestoreSecrets();
                this.backupPass = '';
            });

            window.addEventListener('popstate', (event) => {
                if (event.state && event.state.step) {
                    this.step = event.state.step;
                }
            });

            if (this.step === 'connect') this.loadConnectInfo();
            this.$watch('step', (s) => {
                if (!s.startsWith('restore-')) {
                    this.clearRestoreSecrets();
                }
                if (s === 'connect') this.loadConnectInfo();
                if (s !== 'connect') this.stopConnectPoll();
            });

            document.addEventListener('click', (e) => {
                const btn = e.target.closest('.status-copy-btn');
                if (btn && btn.dataset.copyTarget) {
                    e.preventDefault();
                    this.copyTarget(btn.dataset.copyTarget);
                }
            });
        },

        async fetchServiceState() {
            const res = await fetch('/wizard/service_state');
            if (!res.ok) throw new Error('Failed to load state');
            const state = await res.json();
            if (state.status === 'ERROR' || (!state.has_ongoing_recovery && state.source_name === 'Error' && state.provider_name === 'Error loading state')) {
                throw new Error('Could not check wallet and backup settings. Retry setup.');
            }
            return state;
        },

        async refreshServiceState() {
            const data = await this.fetchServiceState();
            this.serviceState = data;

            this.applyServiceFields(data);
            if (data.app_id) {
                try {
                    this.seedConfirmed = localStorage.getItem('pub-seed-confirmed:' + data.app_id) === '1';
                } catch { /* Keep the in-memory acknowledgement in private mode. */ }
            }
            this.automateLiquidity = data.automate_liquidity;
            this.liquidityChoice = this.automateLiquidity === true ? 'automate' : 'manual';
            this.loadRemoteBackup(data.remote_backup);
            if (data.has_ongoing_recovery) {
                this.restoreIntent = 'restore';
            }
            return data;
        },

        async loadState() {
            this.loading = true;
            try {
                const data = await this.refreshServiceState();

                // Recovery-only mode keeps the wizard up to retry restore; do not send
                // the operator to status (config is refused until the checkpoint completes).
                if (data.has_ongoing_recovery && !window.location.hash) {
                    this.step = 'welcome';
                } else if (data.admin_npub && !window.location.hash) {
                    this.goTo('status');
                }
            } catch (e) {
                console.error('Error loading state', e);
                this.error = e.message || 'Failed to connect to backend.';
            } finally {
                this.loading = false;
                // Always apply hash so deep links and back button work (even when backend is down)
                if (window.location.hash) {
                    const hashStep = window.location.hash.substring(1).replace('page-', '');
                    if (['welcome', 'node', 'relay', 'liquidity', 'backup', 'connect', 'status',
                         'restore-intent', 'restore-phrase', 'restore-source', 'restore-nobackup', 'restore-lndonly'].includes(hashStep)) {
                        this.step = hashStep;
                    }
                }
            }
        },

        goTo(nextStep) {
            this.history.push(nextStep);
            this.step = nextStep;
            window.history.pushState({ step: nextStep }, '', `#page-${nextStep}`);
            window.scrollTo(0, 0);
        },

        goBack() {
            if (this.history.length > 1) {
                this.history.pop();
                const prevStep = this.history[this.history.length - 1];
                this.step = prevStep;
                window.history.replaceState({ step: prevStep }, '', `#page-${prevStep}`);
            } else {
                this.step = 'welcome';
            }
        },

        applyServiceFields(data) {
            this.nodeName = data?.source_name !== 'Error' ? (data?.source_name || '') : '';
            this.avatarUrl = data?.avatar_url || '';
            this.relayUrl = data?.relay_url || (data?.relays && data.relays[0]) || '';
            this.syncRelaySelectionFromSaved();
        },

        syncRelaySelectionFromSaved() {
            const saved = (this.relayUrl || '').trim();
            if (!saved || saved === COMMUNITY_RELAY_URL) {
                this.relayTier = 'free';
                this.customRelays = [{ url: '', state: 'idle', error: null }];
                return;
            }
            this.relayTier = 'custom';
            this.customRelays = [{ url: saved, state: 'valid', error: null }];
        },

        savedRelayUrl() {
            return this.serviceState?.relay_url || (this.serviceState?.relays && this.serviceState.relays[0]) || '';
        },

        statusRemoteBackup() {
            const rb = this.serviceState?.remote_backup;
            return {
                enabled: !!rb?.enabled,
                host: rb?.host || '',
                port: Number(rb?.port) || 22,
                user: rb?.user || '',
                pass: rb?.pass || '',
                host_fingerprint: rb?.host_fingerprint || '',
            };
        },

        startEditNodeName() {
            this.error = null;
            this.applyServiceFields(this.serviceState);
            this.editingNodeName = true;
        },

        startEditAvatar() {
            this.error = null;
            this.applyServiceFields(this.serviceState);
            this.editingAvatar = true;
        },

        startEditRelay() {
            this.error = null;
            this.applyServiceFields(this.serviceState);
            this.editingNostr = true;
        },

        cancelNodeName() {
            this.error = null;
            this.applyServiceFields(this.serviceState);
            this.editingNodeName = false;
        },

        cancelAvatar() {
            this.error = null;
            this.applyServiceFields(this.serviceState);
            this.editingAvatar = false;
        },

        cancelRelay() {
            this.error = null;
            this.applyServiceFields(this.serviceState);
            this.editingNostr = false;
        },

        async saveStatusConfig(updates) {
            // The request replaces every setting. Read the server first so fields
            // this save does not change cannot be the snapshot from page load.
            const s = await this.fetchServiceState();
            this.serviceState = s;
            const payload = {
                source_name: updates.source_name ?? (s.source_name !== 'Error' ? (s.source_name || '') : ''),
                relay_url: updates.relay_url ?? this.savedRelayUrl(),
                automate_liquidity: typeof s.automate_liquidity === 'boolean' ? s.automate_liquidity : false,
                remote_backup: this.statusRemoteBackup(),
                avatar_url: updates.avatar_url !== undefined ? updates.avatar_url : (s.avatar_url || ''),
            };
            const res = await fetch('/wizard/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.status === 'ERROR') {
                throw new Error(data.reason || 'Failed to save config');
            }
            await this.refreshServiceState();
        },

        async saveNodeName() {
            const name = (this.nodeName || '').trim();
            if (!name) {
                this.error = 'Please enter a node name';
                return;
            }
            this.statusSaving = true;
            try {
                this.error = null;
                await this.saveStatusConfig({ source_name: name });
                this.editingNodeName = false;
            } catch (e) {
                this.error = e.message || 'Failed to save node name';
            } finally {
                this.statusSaving = false;
            }
        },

        async saveAvatar() {
            this.statusSaving = true;
            try {
                this.error = null;
                await this.saveStatusConfig({ avatar_url: (this.avatarUrl || '').trim() });
                this.editingAvatar = false;
            } catch (e) {
                this.error = e.message || 'Failed to save avatar';
            } finally {
                this.statusSaving = false;
            }
        },

        async saveRelay() {
            const url = (this.relayUrl || '').trim();
            if (!url) {
                this.error = 'Please enter a relay URL';
                return;
            }
            this.statusSaving = true;
            try {
                this.error = null;
                await this.saveStatusConfig({ relay_url: url });
                this.editingNostr = false;
            } catch (e) {
                this.error = e.message || 'Failed to save relay';
            } finally {
                this.statusSaving = false;
            }
        },

        addCustomRelay() {
            if (this.customRelays.length < 2) {
                this.customRelays.push({ url: '', state: 'idle', error: null });
            }
        },

        removeCustomRelay(index) {
            if (this.customRelays.length > 1) {
                this.customRelays.splice(index, 1);
            } else {
                // If only one, just clear it
                this.customRelays[0] = { url: '', state: 'idle', error: null };
            }
        },

        async validateRelay(index) {
            const relay = this.customRelays[index];
            if (!relay.url.trim()) {
                relay.state = 'idle';
                relay.error = null;
                return;
            }

            relay.state = 'validating';
            // Mock validation - in real app, might need a backend check or NIP-11 check
            await new Promise(resolve => setTimeout(resolve, 1000));

            if (relay.url.startsWith('wss://') && relay.url.length > 10) {
                relay.state = 'valid';
                relay.error = null;
            } else {
                relay.state = 'invalid';
                relay.error = 'Invalid Relay URL (must start with wss:// and be > 10 chars)';
            }
        },

        // The server resolves the default, saved choice and environment override.
        loadRemoteBackup(rb) {
            if (!rb) return;
            this.backupHost = rb.host || '';
            this.backupPort = rb.port || 22;
            this.backupUser = rb.user || '';
            this.backupFingerprint = rb.host_fingerprint || '';
            if (rb.enabled) {
                this.backupChoice = rb.host ? 'custom' : 'remote';
            } else {
                this.backupChoice = 'manual';
            }
        },

        remoteBackupPayload() {
            const custom = this.backupChoice === 'custom';
            return {
                enabled: custom || this.backupChoice === 'remote',
                host: custom ? this.backupHost.trim() : '',
                port: custom ? (Number(this.backupPort) || 22) : 22,
                user: custom ? this.backupUser.trim() : '',
                pass: custom ? this.backupPass : '',
                host_fingerprint: custom ? this.backupFingerprint.trim() : '',
            };
        },

        get avatarPreview() {
            if (this.avatarUrl && this.avatarUrl.trim()) return this.avatarUrl;
            return this.serviceState?.app_id
                ? `https://robohash.org/${encodeURIComponent(this.serviceState.app_id)}.png?size=128x128&set=set3`
                : 'img/pub_logo.png';
        },

        get connectStringDisplay() {
            return this.qrRevealed ? this.connectStringRaw : '';
        },

        get lndStatusText() {
            if (!this.serviceState) return '—';
            const s = this.serviceState.lnd_state;
            if (s === 2 || s === 'ONLINE') return 'Online';
            if (s === 1 || s === 'SYNCING') return 'Syncing';
            if (s === 0 || s === 'OFFLINE') return 'Offline';
            return 'Offline';
        },

        get lndStatusDotClass() {
            const s = this.serviceState?.lnd_state;
            if (s === 2 || s === 'ONLINE') return 'status-dot-green';
            if (s === 1 || s === 'SYNCING') return 'status-dot-orange';
            return 'status-dot-red';
        },

        get inviteLinkHttp() {
            const nprofile = this.serviceState?.nprofile;
            return nprofile ? INVITE_LINK_BASE + nprofile : '';
        },

        confirmSeedSaved() {
            this.seedConfirmed = true;
            const id = this.serviceState?.app_id;
            if (id) {
                try { localStorage.setItem('pub-seed-confirmed:' + id, '1'); } catch { /* private mode */ }
            }
        },

        async finishPairing() {
            this.stopConnectPoll();
            this.qrRevealed = false;
            this.connectStringRaw = '';
            document.getElementById('qrcode').replaceChildren();
            try {
                await this.refreshServiceState();
                this.error = null;
            } catch (e) {
                this.error = e.message;
            }
            this.goTo('status');
        },

        async loadConnectInfo() {
            this.qrRevealed = false;
            this.connectStringRaw = '';
            const res = await fetch('/wizard/admin_connect_info');
            if (res.status !== 200) return;
            const j = await res.json();
            if (this.step !== 'connect') return;
            if (j.connect_info?.enrolled_npub) {
                return this.finishPairing();
            }
            const str = (j.nprofile || '') + ':' + (j.connect_info?.admin_token || '');
            if (!str || str === ':') return;
            this.connectStringRaw = str;
            this.renderQr(str);
            this.startConnectPoll();
        },

        renderQr(str) {
            const el = document.getElementById('qrcode');
            if (!el || typeof QRCode === 'undefined') return;
            el.innerHTML = '';
            new QRCode(el, { text: str, colorDark: '#000000', colorLight: '#ffffff', width: 157, height: 157 });
        },

        startConnectPoll() {
            this.stopConnectPoll();
            this.connectPollTimer = setInterval(async () => {
                const res = await fetch('/wizard/admin_connect_info');
                if (res.status === 200) {
                    const j = await res.json();
                    if (j.connect_info?.enrolled_npub) {
                        if (this.step === 'connect') await this.finishPairing();
                    }
                }
            }, 2000);
        },

        stopConnectPoll() {
            if (this.connectPollTimer) {
                clearInterval(this.connectPollTimer);
                this.connectPollTimer = null;
            }
        },

        revealQr() {
            if (!this.qrRevealed) this.qrRevealed = true;
        },

        copyTarget(id) {
            const el = document.getElementById(id);
            if (!el) return;
            const text = el.getAttribute('href') && el.href !== '#' ? el.href : (el.textContent || '').trim();
            if (!text) return;
            navigator.clipboard.writeText(text).catch(() => {});
        },

        openResetBox(content) {
            this.resetBoxContent = content;
            this.showResetBox = true;
        },

        closeResetBox() {
            this.showResetBox = false;
        },

        getWizardRelayUrl() {
            if (this.relayTier === 'custom') {
                const valid = this.customRelays.find(r => r.state === 'valid');
                return valid ? valid.url : (this.customRelays[0]?.url || COMMUNITY_RELAY_URL);
            }
            return COMMUNITY_RELAY_URL;
        },

        async submitWizardConfig() {
            const payload = {
                source_name: this.nodeName?.trim() || '',
                relay_url: this.getWizardRelayUrl(),
                automate_liquidity: this.liquidityChoice === 'automate',
                remote_backup: this.remoteBackupPayload(),
                avatar_url: (this.avatarUrl || '').trim() || ''
            };
            const res = await fetch('/wizard/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.status === 'ERROR') {
                throw new Error(data.reason || 'Failed to save config');
            }
            return payload.remote_backup;
        },

        async finishBackup() {
            try {
                if (!this.serviceState) throw new Error('Reload the wizard to check your backup settings.')
                if (this.backupChoice === 'custom' && !this.backupHost.trim()) {
                    throw new Error('Enter your SFTP server host, or pick another option.');
                }
                const requested = await this.submitWizardConfig();
                this.backupPass = '';
                const { remote_backup: saved } = await this.refreshServiceState();
                if (!saved || requested.enabled !== saved.enabled ||
                    (requested.enabled && ['host', 'port', 'user', 'host_fingerprint'].some(k => requested[k] !== saved[k]))) {
                    throw new Error('The requested backup settings did not take effect. Check the server configuration and retry.');
                }
                this.error = null;
                this.goTo('connect');
            } catch (e) {
                this.error = e.message;
            }
        },

        // BACKUP CHANGE: Restore flow handlers

        // Phrase validation is a UX gate only — catches typos before SFTP round-trip.
        // Derivation correctness does NOT depend on aezeed validity.
        // Future code must NOT couple this to any aezeed library.
        validateAndProceedPhrase() {
            const words = this.restorePhrase.trim().split(/\s+/);
            if (words.length !== 24) {
                this.restorePhraseError = `Expected 24 words, got ${words.length}. Check your phrase.`;
                return;
            }
            // TODO: optionally validate each word against the aezeed wordlist
            // and verify checksum. For now, word count is the UX gate.
            this.restorePhraseError = '';
            this.goTo('restore-source');
        },

        clearRestoreSecrets() {
            this.restorePhrase = '';
            this.restoreSftpPass = '';
            this.restoreSftpUser = '';
        },

        async executeRestore() {
            this.restoreError = '';
            this.restoreLoading = true;

            try {
                const payload = {
                    phrase: this.restorePhrase.trim(),
                };
                if (this.restoreSource === 'cloud') {
                    payload.source = { type: 'cloud', cloud: {} };
                } else if (this.restoreSource === 'ftp') {
                    if (!this.restoreSftpHost.trim()) {
                        this.restoreError = 'SFTP host is required.';
                        this.restoreLoading = false;
                        return;
                    }
                    const port = Number(this.restoreSftpPort) || 22;
                    if (!Number.isInteger(port) || port < 1 || port > 65535) {
                        this.restoreError = 'SFTP port must be between 1 and 65535.';
                        this.restoreLoading = false;
                        return;
                    }
                    if (!this.restoreSftpFingerprint.trim()) {
                        this.restoreError = 'Host key fingerprint is required for custom SFTP restore.';
                        this.restoreLoading = false;
                        return;
                    }
                    payload.source = {
                        type: 'ftp_host',
                        ftp_host: {
                            host: this.restoreSftpHost.trim(),
                            port,
                            host_fingerprint: this.restoreSftpFingerprint.trim(),
                        },
                    };

                    if (this.restoreSftpUser.trim() || this.restoreSftpPass) {
                        payload.creds_override = {
                            user: this.restoreSftpUser.trim(),
                            pass: this.restoreSftpPass
                        };
                    }
                } else if (this.restoreSource === 'local') {
                    if (!this.restoreLocalPath.trim()) {
                        this.restoreError = 'Path to local directory is required.';
                        this.restoreLoading = false;
                        return;
                    }
                    payload.source = { type: 'local_path', local_path: this.restoreLocalPath.trim() };
                }

                const res = await fetch('/wizard/restore', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                });

                const result = await res.json();
                if (result.success) {
                    // Alpine keeps hidden steps mounted. Clear before any further
                    // awaits, including a service-state refresh that might fail.
                    this.clearRestoreSecrets();
                    this.history = ['welcome'];
                    try {
                        await this.refreshServiceState();
                    } catch (e) {
                        this.restoreError = 'Restore succeeded, but reloading settings failed. Reload this page before continuing.';
                        return;
                    }
                    this.goTo('node');
                } else {
                    const reason = result.error || result.reason || 'Restore failed.';
                    this.restoreError = reason;
                    try {
                        await this.refreshServiceState();
                    } catch (e) {
                        console.error('Error refreshing state after restore failure', e);
                    }
                    // A committed restore that then failed is still resumable. Stay on
                    // this step with the real error instead of "No Backup Found".
                    // Auth/validation failures also stay here; only a missing
                    // manifest goes to the dedicated "No Backup Found" step.
                    if (!this.serviceState?.has_ongoing_recovery && isMissingBackupError(reason)) {
                        this.goTo('restore-nobackup');
                    }
                }
            } catch (e) {
                this.restoreError = e.message || 'Restore request failed.';
            } finally {
                this.restoreLoading = false;
            }
        }
    };
};
