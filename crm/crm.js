'use strict';

const PORTAL_ROLE = (window.CRM_PORTAL_ROLE === 'superadmin') ? 'superadmin' : 'admin';
const TOKEN_STORAGE_KEY = 'yug_crm_token_' + PORTAL_ROLE;
const ROLE_STORAGE_KEY = 'yug_crm_role_' + PORTAL_ROLE;

let crmLeads = [];
let activeAdminToken = null;
let activeUserRole = PORTAL_ROLE;
let selectedLoginRole = PORTAL_ROLE;

function getApiUrl(endpoint) {
    if (window.location.protocol === 'file:') {
        return 'http://localhost:3000' + endpoint;
    }
    return endpoint;
}

const BACKEND_API_FLAG_KEY = 'sahyadri_backend_api_unavailable';

function isStaticOnlyEnvironment() {
    const proto = window.location.protocol;
    const host = (window.location.hostname || '').toLowerCase();
    const port = String(window.location.port || '');
    if (proto === 'file:') return true;
    if (host.endsWith('.github.io')) return true;
    if ((host === 'localhost' || host === '127.0.0.1') && ['5500', '5501', '5502', '8000', '8080'].includes(port)) {
        return true;
    }
    return false;
}

let backendApiAvailable = !isStaticOnlyEnvironment();
try {
    if (sessionStorage.getItem(BACKEND_API_FLAG_KEY) === '1') {
        backendApiAvailable = false;
    }
} catch (e) {}

function markBackendApiUnavailable() {
    backendApiAvailable = false;
    try {
        sessionStorage.setItem(BACKEND_API_FLAG_KEY, '1');
    } catch (e) {}
}

async function apiFetch(endpoint, options = {}) {
    if (!backendApiAvailable) return null;
    try {
        const res = await fetch(getApiUrl(endpoint), options);
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (res.status === 405 || (res.status === 404 && !contentType.includes('application/json'))) {
            markBackendApiUnavailable();
            return null;
        }
        return res;
    } catch (err) {
        return null;
    }
}

// ----------------------------------------------------
// Google Apps Script Cloud Database Sync Helpers
// ----------------------------------------------------
const DEFAULT_GOOGLE_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwr34uSHjtbPsxRn6PbrfQzI4maNO1odMGwqBdqxUMScGVJawD44IDy6wJfYpFuDet-/exec';
const RETIRED_GOOGLE_SCRIPT_ID = 'AKfycby1ROaHrPLEVJnHqpfaETdG2Ef9FVDtiQTmrTs5UE5vBxs9ORNXp2UV3PJZVEN0oNK4';

function getGoogleScriptUrl() {
    try {
        const stored = localStorage.getItem('yug_google_script_url');
        if (stored && stored.includes(RETIRED_GOOGLE_SCRIPT_ID)) {
            localStorage.setItem('yug_google_script_url', DEFAULT_GOOGLE_SCRIPT_URL);
            return DEFAULT_GOOGLE_SCRIPT_URL;
        }
        if (stored && stored.includes('script.google.com')) return stored.trim();
    } catch (e) {}
    if (window.YUG_GOOGLE_SCRIPT_URL && String(window.YUG_GOOGLE_SCRIPT_URL).includes('script.google.com') && !String(window.YUG_GOOGLE_SCRIPT_URL).includes(RETIRED_GOOGLE_SCRIPT_ID)) {
        return String(window.YUG_GOOGLE_SCRIPT_URL).trim();
    }
    return DEFAULT_GOOGLE_SCRIPT_URL;
}

function updateGoogleSyncIndicator(status = 'checking') {
    const dot = document.getElementById('cloudPulseDot');
    const text = document.getElementById('cloudStatusText');
    const box = document.getElementById('liveCloudStatus');

    if (status === 'connected') {
        if (dot) {
            dot.className = 'cloud-pulse-dot';
            dot.style.background = '#10b981';
            dot.style.boxShadow = '0 0 10px #10b981';
        }
        if (text) text.textContent = 'Cloud Live';
        if (box) {
            box.style.borderColor = 'rgba(16, 185, 129, 0.35)';
            box.style.color = '#6ee7b7';
        }
    } else if (status === 'error') {
        if (dot) {
            dot.className = 'cloud-pulse-dot error';
            dot.style.background = '#ef4444';
            dot.style.boxShadow = '0 0 8px #ef4444';
        }
        if (text) text.textContent = 'Reconnecting...';
        if (box) {
            box.style.borderColor = 'rgba(239, 68, 68, 0.35)';
            box.style.color = '#fca5a5';
        }
    } else {
        if (dot) {
            dot.className = 'cloud-pulse-dot';
            dot.style.background = '#38bdf8';
            dot.style.boxShadow = '0 0 8px #38bdf8';
        }
        if (text) text.textContent = 'Syncing...';
    }
}

// Dual-mode fetch: standard GET fetch with graceful JSONP fallback
async function fetchLeadsFromGoogleSheet(url) {
    if (!url || !url.includes('script.google.com')) return null;

    // 1. Try standard GET fetch
    try {
        const fetchUrl = url + (url.includes('?') ? '&' : '?') + 'action=get&_t=' + Date.now();
        const res = await fetch(fetchUrl, { method: 'GET', cache: 'no-store' });
        if (res.ok) {
            const data = await res.json();
            if (data && data.success && Array.isArray(data.leads)) {
                return data.leads;
            }
        }
    } catch (fetchErr) {
        console.warn('[CRM] Standard fetch to Google Script blocked or failed, attempting JSONP fallback...', fetchErr.message);
    }

    // 2. Resilient JSONP fallback (bypasses browser CORS & strict extension blocks)
    return new Promise((resolve) => {
        const callbackName = 'sahyadriJsonp_' + Math.floor(Math.random() * 10000000);
        let resolved = false;

        const cleanup = () => {
            try { delete window[callbackName]; } catch (e) {}
            const el = document.getElementById(callbackName);
            if (el) el.remove();
        };

        const timeoutId = setTimeout(() => {
            if (!resolved) {
                resolved = true;
                cleanup();
                console.warn('[CRM] Google Script JSONP timed out after 8s');
                resolve(null);
            }
        }, 8000);

        window[callbackName] = function(data) {
            if (!resolved) {
                resolved = true;
                clearTimeout(timeoutId);
                cleanup();
                if (data && data.success && Array.isArray(data.leads)) {
                    resolve(data.leads);
                } else {
                    resolve(null);
                }
            }
        };

        const script = document.createElement('script');
        script.id = callbackName;
        script.src = url + (url.includes('?') ? '&' : '?') + 'action=get&callback=' + callbackName + '&_t=' + Date.now();
        script.onerror = () => {
            if (!resolved) {
                resolved = true;
                clearTimeout(timeoutId);
                cleanup();
                resolve(null);
            }
        };
        document.body.appendChild(script);
    });
}

// Fire-and-forget background synchronization to Google Sheet
function syncActionToGoogleSheet(action, payload) {
    const url = getGoogleScriptUrl();
    if (!url) return;

    try {
        fetch(url, {
            method: 'POST',
            mode: 'no-cors',
            keepalive: true,
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action, ...payload })
        }).catch(() => {});
    } catch (e) {}
}

// Modal Controls
function openGoogleSyncModal() {
    const modal = document.getElementById('googleSyncModal');
    const input = document.getElementById('googleScriptUrlInput');
    const currentUrl = getGoogleScriptUrl();

    if (input) input.value = currentUrl;
    updateSyncModalStatus();
    if (modal) modal.style.display = 'flex';
}

function closeGoogleSyncModal() {
    const modal = document.getElementById('googleSyncModal');
    if (modal) modal.style.display = 'none';
}

function updateSyncModalStatus() {
    const currentUrl = getGoogleScriptUrl();
    const statusBox = document.getElementById('syncStatusBox');
    const statusHeading = document.getElementById('syncStatusHeading');
    const statusDetail = document.getElementById('syncStatusDetail');
    const statusBadge = document.getElementById('syncStatusBadge');
    const disconnectBtn = document.getElementById('btnDisconnectGoogle');

    if (currentUrl) {
        if (statusBox) statusBox.className = 'sync-status-box connected';
        if (statusHeading) statusHeading.textContent = 'Google Sheet Connected';
        if (statusDetail) statusDetail.textContent = 'Leads are automatically synchronizing with Google Sheet.';
        if (statusBadge) statusBadge.textContent = 'Connected';
        if (disconnectBtn) disconnectBtn.style.display = 'inline-block';
    } else {
        if (statusBox) statusBox.className = 'sync-status-box';
        if (statusHeading) statusHeading.textContent = 'No Google Sheet Linked';
        if (statusDetail) statusDetail.textContent = 'Paste your Google Apps Script Web App URL below to connect.';
        if (statusBadge) statusBadge.textContent = 'Not Linked';
        if (disconnectBtn) disconnectBtn.style.display = 'none';
    }
}

async function testGoogleConnection() {
    const input = document.getElementById('googleScriptUrlInput');
    const btn = document.getElementById('btnTestGoogle');
    const statusBox = document.getElementById('syncStatusBox');
    const statusHeading = document.getElementById('syncStatusHeading');
    const statusDetail = document.getElementById('syncStatusDetail');
    const statusBadge = document.getElementById('syncStatusBadge');

    const testUrl = (input ? input.value : '').trim();
    if (!testUrl || !testUrl.includes('script.google.com')) {
        alert('Please enter a valid Google Apps Script Web App URL ending with /exec.');
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Testing...';
    }

    if (statusHeading) statusHeading.textContent = 'Testing Connection...';
    if (statusDetail) statusDetail.textContent = 'Contacting Google Apps Script Web App...';
    if (statusBadge) statusBadge.textContent = 'Testing';
    if (statusBox) statusBox.className = 'sync-status-box';

    const leads = await fetchLeadsFromGoogleSheet(testUrl);

    if (btn) {
        btn.disabled = false;
        btn.textContent = '⚡ Test Connection';
    }

    if (leads !== null) {
        if (statusBox) statusBox.className = 'sync-status-box connected';
        if (statusHeading) statusHeading.textContent = 'Connection Successful!';
        if (statusDetail) statusDetail.textContent = `Google Sheet is active and returned ${leads.length} lead(s).`;
        if (statusBadge) statusBadge.textContent = 'Active';
        showToast(`Connected! Found ${leads.length} leads in Google Sheet`, '🟢');
    } else {
        if (statusBox) statusBox.className = 'sync-status-box disconnected';
        if (statusHeading) statusHeading.textContent = 'Connection Failed';
        if (statusDetail) statusDetail.textContent = 'Unable to reach Google Script. Check deployment settings ("Who has access: Anyone").';
        if (statusBadge) statusBadge.textContent = 'Failed';
        showToast('Connection failed. Check Google Script deployment settings', '❌');
    }
}

async function handleSaveGoogleUrl(e) {
    e.preventDefault();
    const input = document.getElementById('googleScriptUrlInput');
    const saveBtn = document.getElementById('btnSaveGoogle');
    const newUrl = (input ? input.value : '').trim();

    if (!newUrl || !newUrl.includes('script.google.com')) {
        alert('Please enter a valid Google Apps Script Web App URL ending with /exec.');
        return;
    }

    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Connecting...';
    }

    localStorage.setItem('yug_google_script_url', newUrl);
    window.YUG_GOOGLE_SCRIPT_URL = newUrl;
    updateGoogleSyncIndicator('checking');

    // Also persist with serverless backend API
    apiFetch('/api/leads', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${activeAdminToken || 'jay#1234.'}`
        },
        body: JSON.stringify({ action: 'save_google_url', url: newUrl })
    }).catch(() => {});

    showToast('Google Sheet database connected!', '✅');

    // Immediately fetch leads from Google Sheet and render
    await fetchLeadsFromBackend(true);

    if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 Save & Fetch Leads';
    }

    updateSyncModalStatus();
    setTimeout(() => {
        closeGoogleSyncModal();
    }, 600);
}

function disconnectGoogleSheet() {
    if (!confirm('Are you sure you want to disconnect Google Sheet?')) return;
    localStorage.removeItem('yug_google_script_url');
    delete window.YUG_GOOGLE_SCRIPT_URL;
    const input = document.getElementById('googleScriptUrlInput');
    if (input) input.value = '';

    // Notify backend
    apiFetch('/api/leads', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${activeAdminToken || 'jay#1234.'}`
        },
        body: JSON.stringify({ action: 'save_google_url', url: '' })
    }).catch(() => {});

    updateGoogleSyncIndicator('disconnected');
    updateSyncModalStatus();
    showToast('Google Sheet disconnected', 'ℹ️');
}

function copyAppsScriptCode(btn) {
    const sourceEl = document.getElementById('googleAppsScriptSource');
    const code = sourceEl ? sourceEl.textContent : '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(() => {
            const oldText = btn.textContent;
            btn.textContent = '✅ Copied!';
            showToast('Apps Script code copied to clipboard!', '📋');
            setTimeout(() => { btn.textContent = oldText; }, 2000);
        }).catch(() => {
            fallbackCopy(code, btn);
        });
    } else {
        fallbackCopy(code, btn);
    }
}

function fallbackCopy(text, btn) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
        const oldText = btn.textContent;
        btn.textContent = '✅ Copied!';
        showToast('Apps Script code copied to clipboard!', '📋');
        setTimeout(() => { btn.textContent = oldText; }, 2000);
    } catch (e) {
        alert('Please copy manually from google-apps-script/Code.gs');
    }
    document.body.removeChild(ta);
}

// Automatic polling timer (runs every 10 seconds for real-time reflection)
let autoPollTimer = null;
function startAutoPolling() {
    if (autoPollTimer) clearInterval(autoPollTimer);
    autoPollTimer = setInterval(() => {
        if (activeAdminToken) {
            fetchLeadsFromBackend(false, true);
        }
    }, 10000);
}

function stopAutoPolling() {
    if (autoPollTimer) {
        clearInterval(autoPollTimer);
        autoPollTimer = null;
    }
}

// ----------------------------------------------------
// Authentication & Session
// ----------------------------------------------------
async function checkExistingSession() {
    if (window.location.port === '5500' || window.location.port === '5501') {
        const notice = document.getElementById('liveServerNotice');
        if (notice) notice.style.display = 'block';
    }

    // Sync Google Script URL from backend if not yet stored locally
    if (!getGoogleScriptUrl() && backendApiAvailable) {
        try {
            const gRes = await apiFetch('/api/leads?action=get_google_url');
            if (gRes && gRes.ok) {
                const gData = await gRes.json();
                if (gData && gData.googleScriptUrl) {
                    localStorage.setItem('yug_google_script_url', gData.googleScriptUrl);
                    window.YUG_GOOGLE_SCRIPT_URL = gData.googleScriptUrl;
                }
            }
        } catch (e) {}
    }

    updateGoogleSyncIndicator();

    const savedToken = sessionStorage.getItem(TOKEN_STORAGE_KEY) || localStorage.getItem(TOKEN_STORAGE_KEY);
    const savedRole = sessionStorage.getItem(ROLE_STORAGE_KEY) || localStorage.getItem(ROLE_STORAGE_KEY);
    if (savedToken && savedRole === PORTAL_ROLE) {
        activeAdminToken = savedToken;
        activeUserRole = PORTAL_ROLE;
        applyRoleUI();
        showCrmApp();
        fetchLeadsFromBackend();
        startAutoPolling();
    } else {
        showAuthView();
    }
}

function showAuthView() {
    document.getElementById('authView').style.display = 'flex';
    document.getElementById('crmAppView').style.display = 'none';
}

function showCrmApp() {
    document.getElementById('authView').style.display = 'none';
    document.getElementById('crmAppView').style.display = 'flex';
}

function togglePasswordVisibility() {
    const pwd = document.getElementById('passwordInput');
    pwd.type = pwd.type === 'password' ? 'text' : 'password';
}

function selectLoginRole(role) {
    selectedLoginRole = role === 'superadmin' ? 'superadmin' : 'admin';
    const tabAdmin = document.getElementById('roleTabAdmin');
    const tabSuper = document.getElementById('roleTabSuper');
    const userInput = document.getElementById('usernameInput');
    if (tabAdmin) tabAdmin.classList.toggle('active', selectedLoginRole === 'admin');
    if (tabSuper) tabSuper.classList.toggle('active', selectedLoginRole === 'superadmin');
    if (userInput) userInput.placeholder = selectedLoginRole === 'superadmin' ? 'superadmin' : 'admin';
}

function applyRoleUI() {
    const isSuper = activeUserRole === 'superadmin';
    const manageBtn = document.getElementById('btnManageAdmin');
    const roleBadge = document.getElementById('userRoleBadge');
    if (manageBtn) {
        manageBtn.style.display = isSuper ? 'inline-flex' : 'none';
    }
    if (roleBadge) {
        roleBadge.style.display = 'inline-block';
        roleBadge.className = 'role-badge ' + (isSuper ? 'role-superadmin' : 'role-admin');
        roleBadge.textContent = isSuper ? '👑 Super Admin' : '👤 Admin';
    }
    if (!isSuper) {
        closeAdminPasswordModal();
    }
}

function getLocalAdminCreds() {
    try {
        const raw = localStorage.getItem('yug_admin_credentials');
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.username && parsed.password) return parsed;
        }
    } catch (e) {}
    return { username: 'admin', password: 'jay#1234.' };
}

function setLocalAdminCreds(username, password) {
    try {
        localStorage.setItem('yug_admin_credentials', JSON.stringify({
            username: String(username).trim(),
            password: String(password).trim(),
            updatedAt: new Date().toISOString()
        }));
    } catch (e) {}
}

function toggleAdminNewPwdVisibility() {
    const inp = document.getElementById('newAdminPasswordInput');
    if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
}

async function openAdminPasswordModal() {
    if (activeUserRole !== 'superadmin') {
        showToast('Only Super Admin can change Admin password', '🔒');
        return;
    }
    const modal = document.getElementById('adminPasswordModal');
    const userInput = document.getElementById('adminUsernameInput');
    const pwdInput = document.getElementById('newAdminPasswordInput');
    const confirmInput = document.getElementById('confirmAdminPasswordInput');
    const errBox = document.getElementById('adminPwdError');
    if (errBox) errBox.style.display = 'none';
    if (pwdInput) pwdInput.value = '';
    if (confirmInput) confirmInput.value = '';

    const localCreds = getLocalAdminCreds();
    if (userInput) userInput.value = localCreds.username || 'admin';

    if (modal) modal.style.display = 'flex';

    if (backendApiAvailable) {
        try {
            const res = await apiFetch('/api/leads', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${activeAdminToken}`
                },
                body: JSON.stringify({ action: 'get_admin_credentials' })
            });
            if (res && res.ok) {
                const data = await res.json();
                if (data && data.username && userInput) {
                    userInput.value = data.username;
                }
            }
        } catch (e) {}
    }
}

function closeAdminPasswordModal() {
    const modal = document.getElementById('adminPasswordModal');
    if (modal) modal.style.display = 'none';
}

async function handleUpdateAdminPassword(e) {
    e.preventDefault();
    if (activeUserRole !== 'superadmin') {
        showToast('Forbidden: Super Admin access required', '🔒');
        return;
    }
    const adminUsername = document.getElementById('adminUsernameInput').value.trim();
    const adminPassword = document.getElementById('newAdminPasswordInput').value.trim();
    const confirmPassword = document.getElementById('confirmAdminPasswordInput').value.trim();
    const errBox = document.getElementById('adminPwdError');
    const saveBtn = document.getElementById('saveAdminPwdBtn');

    errBox.style.display = 'none';

    if (!adminUsername || adminUsername.toLowerCase() === 'superadmin') {
        errBox.textContent = 'Admin username cannot be empty or "superadmin".';
        errBox.style.display = 'block';
        return;
    }
    if (adminPassword.length < 4) {
        errBox.textContent = 'Password must be at least 4 characters.';
        errBox.style.display = 'block';
        return;
    }
    if (adminPassword !== confirmPassword) {
        errBox.textContent = 'Passwords do not match.';
        errBox.style.display = 'block';
        return;
    }

    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span>Saving...</span>';

    try {
        const res = await apiFetch('/api/leads', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${activeAdminToken}`
            },
            body: JSON.stringify({ action: 'update_admin_credentials', adminUsername, adminPassword })
        });
        const data = res ? await res.json().catch(() => null) : null;
        if (res && res.ok && data && data.success) {
            setLocalAdminCreds(adminUsername, adminPassword);
            closeAdminPasswordModal();
            showToast(`Admin password updated for "${adminUsername}"`, '🔑');
        } else if (res && (res.status === 403 || res.status === 401 || res.status === 400)) {
            errBox.textContent = (data && data.error) || 'Failed to update Admin password.';
            errBox.style.display = 'block';
        } else {
            // Static/offline mode fallback
            setLocalAdminCreds(adminUsername, adminPassword);
            closeAdminPasswordModal();
            showToast(`Admin password saved locally for "${adminUsername}"`, '🔑');
        }
    } catch (err) {
        setLocalAdminCreds(adminUsername, adminPassword);
        closeAdminPasswordModal();
        showToast(`Admin password saved for "${adminUsername}"`, '🔑');
    } finally {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<span>Save Admin Password</span>';
    }
}

async function handleCrmLogin(e) {
    e.preventDefault();
    const username = document.getElementById('usernameInput').value.trim();
    const password = document.getElementById('passwordInput').value.trim();
    const rememberMe = document.getElementById('rememberMeCheckbox').checked;
    const errorBox = document.getElementById('authErrorMsg');
    const submitBtn = document.getElementById('loginSubmitBtn');

    const defaultBtnHtml = submitBtn.getAttribute('data-default-label') || submitBtn.innerHTML;
    submitBtn.setAttribute('data-default-label', defaultBtnHtml);

    errorBox.style.display = 'none';
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span>Verifying...</span>';

    const completeLogin = (token, role) => {
        const resolvedRole = role === 'superadmin' ? 'superadmin' : 'admin';
        if (resolvedRole !== PORTAL_ROLE) {
            errorBox.textContent = 'Invalid username or password.';
            errorBox.style.display = 'block';
            return;
        }
        activeAdminToken = token;
        activeUserRole = PORTAL_ROLE;
        sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
        sessionStorage.setItem(ROLE_STORAGE_KEY, PORTAL_ROLE);
        if (rememberMe) {
            localStorage.setItem(TOKEN_STORAGE_KEY, token);
            localStorage.setItem(ROLE_STORAGE_KEY, PORTAL_ROLE);
        }
        applyRoleUI();
        showCrmApp();
        updateGoogleSyncIndicator();
        fetchLeadsFromBackend();
        startAutoPolling();
        showToast(PORTAL_ROLE === 'superadmin' ? '👑 Logged in as Super Admin' : '👤 Logged in as Admin', '✅');
    };

    const tryOfflineLogin = () => {
        const u = username.toLowerCase();
        if (PORTAL_ROLE === 'superadmin' && u === 'superadmin' && password === 'jay#1234.') {
            completeLogin('yug_local_super_' + Date.now(), 'superadmin');
            return true;
        }
        const localAdmin = getLocalAdminCreds();
        const storedUser = String(localAdmin.username || 'admin').toLowerCase();
        const isAdminUser = (u === storedUser || (storedUser === 'admin' && u === 'yugivr') || (storedUser === 'yugivr' && u === 'admin'));
        if (PORTAL_ROLE === 'admin' && isAdminUser && password === localAdmin.password) {
            completeLogin('yug_local_admin_' + Date.now(), 'admin');
            return true;
        }
        return false;
    };

    try {
        const res = await apiFetch('/api/leads', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'login', role: PORTAL_ROLE, username, password })
        });

        const data = res ? await res.json().catch(() => null) : null;

        if (res && res.ok && data && data.success) {
            completeLogin(data.token, data.role || PORTAL_ROLE);
        } else if (res && res.status === 401 && data && data.error) {
            errorBox.textContent = data.error;
            errorBox.style.display = 'block';
        } else if (!tryOfflineLogin()) {
            errorBox.textContent = (data && data.error) || 'Invalid username or password.';
            errorBox.style.display = 'block';
        }
    } catch (err) {
        if (!tryOfflineLogin()) {
            errorBox.textContent = 'Invalid username or password.';
            errorBox.style.display = 'block';
        }
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = defaultBtnHtml;
    }
}

function handleCrmLogout() {
    stopAutoPolling();
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(ROLE_STORAGE_KEY);
    localStorage.removeItem(ROLE_STORAGE_KEY);
    activeAdminToken = null;
    activeUserRole = PORTAL_ROLE;
    closeAdminPasswordModal();
    const manageBtn = document.getElementById('btnManageAdmin');
    if (manageBtn) manageBtn.style.display = 'none';
    showAuthView();
    showToast('Logged out of CRM', '👋');
}

// ----------------------------------------------------
// Real-Time Lead Fetching & Merging (Google Sheet + Serverless API + Local)
// ----------------------------------------------------
async function fetchLeadsFromBackend(forceNotification = false, isSilent = false) {
    const refreshIcon = document.getElementById('refreshIcon');
    if (refreshIcon && !isSilent) refreshIcon.style.animation = 'spin 0.6s linear';

    // 1. Load local cache
    let localCache = [];
    try {
        const rawCrm = localStorage.getItem('yug_crm_leads');
        const rawTracker = localStorage.getItem('yug_leads_tracker');
        const crmList = rawCrm ? JSON.parse(rawCrm) : [];
        const trackerList = rawTracker ? JSON.parse(rawTracker) : [];
        localCache = [...crmList, ...trackerList];
    } catch (e) {}

    let sheetLeads = [];
    let backendLeads = [];
    let hasGoogleSync = false;

    const googleScriptUrl = getGoogleScriptUrl();

    // 2. Concurrently fetch Google Sheet and Serverless Backend
    const tasks = [];

    if (googleScriptUrl) {
        tasks.push(
            fetchLeadsFromGoogleSheet(googleScriptUrl)
                .then(leads => {
                    if (Array.isArray(leads)) {
                        sheetLeads = leads;
                        hasGoogleSync = true;
                        updateGoogleSyncIndicator('connected');
                    } else {
                        updateGoogleSyncIndicator('error');
                    }
                })
                .catch(() => {
                    updateGoogleSyncIndicator('error');
                })
        );
    } else {
        updateGoogleSyncIndicator('disconnected');
    }

    if (backendApiAvailable) {
        tasks.push(
            apiFetch('/api/leads', {
                headers: { 'Authorization': `Bearer ${activeAdminToken || 'jay#1234.'}` }
            })
            .then(async res => {
                if (res && res.ok) {
                    const data = await res.json();
                    if (data && Array.isArray(data.leads)) {
                        backendLeads = data.leads;
                    }
                }
            })
            .catch(err => {
                console.warn('[CRM] Backend API fetch note:', err.message);
            })
        );
    }

    await Promise.allSettled(tasks);

    const previousCount = crmLeads.length;
    const isInitialLoad = previousCount === 0;

    // 3. When Google Sheet sync succeeds, treat the connected Google Sheet as the single source of truth
    // (only preserve leads created in the last 20s locally while Google Sheet finishes appending)
    if (hasGoogleSync) {
        const nowMs = Date.now();
        const freshLocalLeads = localCache.filter(l => {
            if (!l || !l.id) return false;
            const t = parseInt(String(l.id).replace(/\D/g, ''), 10) || 0;
            return t > 0 && Math.abs(nowMs - t) < 20000;
        });
        crmLeads = deduplicateLeads([...sheetLeads, ...freshLocalLeads]);
        // Clear stale tracker cache so old sheet entries never reappear
        try {
            localStorage.setItem('yug_crm_leads', JSON.stringify(crmLeads));
            localStorage.removeItem('yug_leads_tracker');
        } catch (e) {}
    } else {
        // Offline / disconnected fallback: use backend + local cache
        crmLeads = deduplicateLeads([...backendLeads, ...localCache]);
        try {
            localStorage.setItem('yug_crm_leads', JSON.stringify(crmLeads));
        } catch (e) {}
    }

    // Prevent background auto-poll from interrupting sales rep while typing in a note field
    const activeEl = document.activeElement;
    const isTypingNote = activeEl && activeEl.classList && activeEl.classList.contains('notes-input');
    if (!isSilent || !isTypingNote) {
        renderDashboard();
    }

    // When new leads arrive automatically from Google Sheet during background poll
    if (!isInitialLoad && crmLeads.length > previousCount) {
        const diff = crmLeads.length - previousCount;
        const topLead = crmLeads[0];
        const custName = topLead.name || topLead.customerName || 'Customer';
        showToast(`🔔 ${diff} New Lead automatically arrived: ${custName}!`, '🟢');
        playNotificationChirp();
    }

    if (forceNotification) {
        showToast(`Synced with Google Sheet (${crmLeads.length} leads)`, '🔄');
    }
    if (refreshIcon && !isSilent) setTimeout(() => { refreshIcon.style.animation = ''; }, 600);
}

function playNotificationChirp() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.12);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.35);
    } catch (e) {}
}

function getDeletedLeadsSet() {
    try {
        const raw = localStorage.getItem('yug_deleted_leads');
        return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch (e) {
        return new Set();
    }
}

function markLeadDeleted(leadId, mobile) {
    try {
        const set = getDeletedLeadsSet();
        if (leadId) set.add(leadId);
        if (mobile) set.add('mob_' + mobile);
        localStorage.setItem('yug_deleted_leads', JSON.stringify(Array.from(set)));
    } catch (e) {}
}

function isLeadDeleted(lead) {
    if (!lead) return true;
    const deletedSet = getDeletedLeadsSet();
    if (lead.id && deletedSet.has(lead.id)) return true;
    const mob = String(lead.mobile || lead.customerMobileNumber || '').replace(/\D/g, '').slice(-10);
    if (mob && deletedSet.has('mob_' + mob)) return true;
    return false;
}

// ----------------------------------------------------
// Persistent Local Note & Status Store (Zero-Data-Loss Shield)
// ----------------------------------------------------
function getPersistentNotesMap() {
    try {
        const raw = localStorage.getItem('yug_persistent_notes');
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

function setPersistentNote(leadId, mobile, notes) {
    try {
        const map = getPersistentNotesMap();
        if (leadId) map[leadId] = notes;
        const cleanMob = String(mobile || '').replace(/\D/g, '').slice(-10);
        if (cleanMob) map['mob_' + cleanMob] = notes;
        localStorage.setItem('yug_persistent_notes', JSON.stringify(map));
    } catch (e) {}
}

function getPersistentNote(leadId, mobile) {
    try {
        const map = getPersistentNotesMap();
        if (leadId && map[leadId] !== undefined && map[leadId] !== '') return map[leadId];
        const cleanMob = String(mobile || '').replace(/\D/g, '').slice(-10);
        if (cleanMob && map['mob_' + cleanMob] !== undefined && map['mob_' + cleanMob] !== '') return map['mob_' + cleanMob];
    } catch (e) {}
    return '';
}

function getPersistentStatusMap() {
    try {
        const raw = localStorage.getItem('yug_persistent_status');
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

function setPersistentStatus(leadId, mobile, status) {
    try {
        const map = getPersistentStatusMap();
        if (leadId) map[leadId] = status;
        const cleanMob = String(mobile || '').replace(/\D/g, '').slice(-10);
        if (cleanMob) map['mob_' + cleanMob] = status;
        localStorage.setItem('yug_persistent_status', JSON.stringify(map));
    } catch (e) {}
}

function getPersistentStatus(leadId, mobile) {
    try {
        const map = getPersistentStatusMap();
        if (leadId && map[leadId]) return map[leadId];
        const cleanMob = String(mobile || '').replace(/\D/g, '').slice(-10);
        if (cleanMob && map['mob_' + cleanMob]) return map['mob_' + cleanMob];
    } catch (e) {}
    return '';
}

const VALID_CRM_STATUSES = new Set([
    'New Lead',
    'Contacted',
    'Call Not Received',
    'In Discussion',
    'Converted',
    'Closed / Lost'
]);

function normalizeLeadStatus(status) {
    const s = String(status || '').trim();
    return VALID_CRM_STATUSES.has(s) ? s : 'New Lead';
}

function deduplicateLeads(list) {
    if (!Array.isArray(list)) return [];
    
    // 1. Purge deleted leads
    const validLeads = list.filter(item => item && !isLeadDeleted(item));

    // 2. Sort candidates newest first
    const sorted = validLeads.slice().sort((a, b) => {
        const idA = parseInt(String(a.id || '').replace(/\D/g, '')) || 0;
        const idB = parseInt(String(b.id || '').replace(/\D/g, '')) || 0;
        return idB - idA;
    });

    // 3. Smart Deduplication: deduplicate identical phone submissions and preserve status/notes
    const deduplicated = [];
    const seenIds = new Set();

    for (const item of sorted) {
        const itemId = item.id;
        const itemMobile = String(item.mobile || item.customerMobileNumber || '').replace(/\D/g, '').slice(-10);

        item.status = normalizeLeadStatus(item.status);

        // Preserve & restore notes & status from local persistent map
        const pNote = getPersistentNote(itemId, itemMobile);
        if (pNote && !item.notes) {
            item.notes = pNote;
        } else if (item.notes) {
            setPersistentNote(itemId, itemMobile, item.notes);
        }

        const rawPStatus = getPersistentStatus(itemId, itemMobile);
        const pStatus = VALID_CRM_STATUSES.has(rawPStatus) ? rawPStatus : '';
        if (pStatus && item.status === 'New Lead') {
            item.status = pStatus;
        } else if (item.status !== 'New Lead') {
            setPersistentStatus(itemId, itemMobile, item.status);
        }

        if (itemId && seenIds.has(itemId)) {
            // Item with same ID already in deduplicated: merge notes & status so they are never lost!
            const existingWithId = deduplicated.find(d => d.id === itemId);
            if (existingWithId) {
                if (!existingWithId.notes && item.notes) {
                    existingWithId.notes = item.notes;
                }
                if ((!existingWithId.status || existingWithId.status === 'New Lead') && item.status && item.status !== 'New Lead') {
                    existingWithId.status = item.status;
                }
            }
            continue;
        }

        const itemTimeMs = parseInt(String(item.id || '').replace(/\D/g, '')) || 0;
        const itemReq = String(item.requirement || '').toLowerCase().trim();
        const itemDateStr = String(item.timestamp || '').slice(0, 11).trim();

        // Look for existing twin match in deduplicated list
        let existingMatch = null;
        if (itemMobile && itemMobile.length >= 10) {
            existingMatch = deduplicated.find(existing => {
                const exMobile = String(existing.mobile || existing.customerMobileNumber || '').replace(/\D/g, '').slice(-10);
                if (exMobile !== itemMobile) return false;

                // Same phone: check timestamp or time difference
                if (existing.timestamp && item.timestamp && existing.timestamp === item.timestamp) return true;
                
                const exTimeMs = parseInt(String(existing.id || '').replace(/\D/g, '')) || 0;
                if (exTimeMs > 0 && itemTimeMs > 0 && Math.abs(exTimeMs - itemTimeMs) < 15 * 60 * 1000) {
                    return true;
                }

                // Same day & requirement
                const exReq = String(existing.requirement || '').toLowerCase().trim();
                const exDateStr = String(existing.timestamp || '').slice(0, 11).trim();
                if (exDateStr && itemDateStr && exDateStr === itemDateStr && exReq === itemReq) {
                    return true;
                }

                return false;
            });
        }

        if (existingMatch) {
            // Merge info: retain non-default status and notes if present
            if ((!existingMatch.status || existingMatch.status === 'New Lead') && item.status && item.status !== 'New Lead') {
                existingMatch.status = item.status;
            }
            if (!existingMatch.notes && item.notes) {
                existingMatch.notes = item.notes;
            }
            if (itemId) seenIds.add(itemId);
        } else {
            deduplicated.push({ ...item });
            if (itemId) seenIds.add(itemId);
        }
    }

    return deduplicated;
}

function mergeLeads(backendList, localList) {
    const combined = [...(Array.isArray(backendList) ? backendList : []), ...(Array.isArray(localList) ? localList : [])];
    return deduplicateLeads(combined);
}

// ----------------------------------------------------
// Modern Source Badge Renderer (Shortens URL to clean badge & keeps full source in tooltip)
// ----------------------------------------------------
function renderSourceBadge(rawSource) {
    if (!rawSource) {
        return '<span class="source-badge badge-website" title="Website Form">🌐 Website Form</span>';
    }
    const raw = String(rawSource).trim();
    const low = raw.toLowerCase();

    // Google Ads (gad_source, gclid, gbraid, wbraid, google ads, cpc, adwords)
    if (low.includes('gad_source') || low.includes('gclid') || low.includes('gbraid') || low.includes('wbraid') || low.includes('google ads') || low.includes('google-ads') || low.includes('utm_source=google') || low.includes('cpc') || low.includes('adwords')) {
        return `<span class="source-badge badge-google-ads" title="${escapeHtml(raw)}">🎯 Google Ads</span>`;
    }

    // Meta Ads (Facebook / Instagram)
    if (low.includes('fbclid') || low.includes('meta') || low.includes('facebook') || low.includes('instagram') || low.includes('ig_') || low.includes('utm_source=meta') || low.includes('utm_source=facebook')) {
        return `<span class="source-badge badge-meta-ads" title="${escapeHtml(raw)}">📱 Meta Ads</span>`;
    }

    // Chatbot
    if (low.includes('chatbot') || low.includes('bot') || low.includes('ai assistant')) {
        return `<span class="source-badge badge-chatbot" title="${escapeHtml(raw)}">🤖 Chatbot</span>`;
    }

    // Manual Entry
    if (low.includes('manual')) {
        return `<span class="source-badge badge-manual" title="${escapeHtml(raw)}">✍️ Manual</span>`;
    }

    // Test
    if (low.includes('test')) {
        return `<span class="source-badge badge-test" title="${escapeHtml(raw)}">🧪 Test Lead</span>`;
    }

    // Generic URL
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
        try {
            const u = new URL(raw);
            const host = u.hostname.replace(/^www\./, '');
            return `<span class="source-badge badge-website" title="${escapeHtml(raw)}">🌐 ${escapeHtml(host)}</span>`;
        } catch (e) {
            return `<span class="source-badge badge-website" title="${escapeHtml(raw)}">🌐 Website</span>`;
        }
    }

    // Standard label
    if (raw.length <= 22) {
        return `<span class="source-badge badge-website" title="${escapeHtml(raw)}">🌐 ${escapeHtml(raw)}</span>`;
    }

    const truncated = raw.slice(0, 19) + '...';
    return `<span class="source-badge badge-website" title="${escapeHtml(raw)}">🌐 ${escapeHtml(truncated)}</span>`;
}

// ----------------------------------------------------
// Render Dashboard & Stat Cards
// ----------------------------------------------------
function renderDashboard() {
    updateStatsCards();
    handleSearchFilter();
}

function updateStatsCards() {
    const total = crmLeads.length;
    document.getElementById('statTotalLeads').textContent = total;

    // Today's leads calculation (based on IST date)
    const todayStr = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
    const todayCount = crmLeads.filter(l => l.timestamp && l.timestamp.includes(todayStr.slice(0, 6))).length;
    document.getElementById('statTodayLeads').textContent = todayCount;

    // Model Breakdown
    const counts = { '1 SIM': 0, '2 SIM': 0, '4 SIM': 0, '8 SIM': 0 };
    crmLeads.forEach(l => {
        const req = String(l.requirement || '').toLowerCase();
        if (req.includes('1 sim') || req.includes('single sim')) counts['1 SIM']++;
        else if (req.includes('2 sim') || req.includes('dual sim')) counts['2 SIM']++;
        else if (req.includes('4 sim')) counts['4 SIM']++;
        else if (req.includes('8 sim')) counts['8 SIM']++;
    });

    document.getElementById('statModelBreakdown').innerHTML = `
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <span class="pill-req pill-1sim">1 SIM: ${counts['1 SIM']}</span>
            <span class="pill-req pill-2sim">2 SIM: ${counts['2 SIM']}</span>
            <span class="pill-req pill-4sim">4 SIM: ${counts['4 SIM']}</span>
            <span class="pill-req pill-8sim">8 SIM: ${counts['8 SIM']}</span>
        </div>
    `;

    // Converted & Contacted
    const converted = crmLeads.filter(l => l.status === 'Converted').length;
    const contacted = crmLeads.filter(l => l.status === 'Contacted' || l.status === 'In Discussion' || l.status === 'Converted').length;
    const contactedPct = total > 0 ? Math.round((contacted / total) * 100) : 0;

    document.getElementById('statConvertedLeads').textContent = `${converted} Won`;
    document.getElementById('statContactedRate').textContent = `${contacted} (${contactedPct}%) engaged`;
}

// ----------------------------------------------------
// Search & Filter Logic
// ----------------------------------------------------
function handleSearchFilter() {
    const query = document.getElementById('tableSearchInput').value.toLowerCase().trim();
    const modelFilter = document.getElementById('modelFilterSelect').value;
    const statusFilter = document.getElementById('statusFilterSelect').value;
    const sortFilter = document.getElementById('sortFilterSelect').value;

    let filtered = crmLeads.filter(lead => {
        // Text search
        const name = String(lead.name || lead.customerName || '').toLowerCase();
        const mobile = String(lead.mobile || lead.customerMobileNumber || '');
        const email = String(lead.email || '').toLowerCase();
        const req = String(lead.requirement || '').toLowerCase();
        const notes = String(lead.notes || '').toLowerCase();

        const matchesQuery = !query || name.includes(query) || mobile.includes(query) || email.includes(query) || req.includes(query) || notes.includes(query);

        // Model filter
        let matchesModel = true;
        if (modelFilter !== 'ALL') {
            matchesModel = req.includes(modelFilter.toLowerCase());
        }

        // Status filter
        let matchesStatus = true;
        if (statusFilter !== 'ALL') {
            matchesStatus = (lead.status || 'New Lead') === statusFilter;
        }

        return matchesQuery && matchesModel && matchesStatus;
    });

    // Sorting
    if (sortFilter === 'oldest') {
        filtered.reverse();
    }

    renderTableRows(filtered);
}

function renderTableRows(leads) {
    const tbody = document.getElementById('leadsTableBody');
    const emptyState = document.getElementById('tableEmptyState');

    if (!leads || leads.length === 0) {
        tbody.innerHTML = '';
        emptyState.style.display = 'block';
        return;
    }

    emptyState.style.display = 'none';

    let html = '';
    leads.forEach((l, idx) => {
        const name = escapeHtml(l.name || l.customerName || 'Customer');
        const rawMobile = String(l.mobile || l.customerMobileNumber || '').replace(/\D/g, '');
        const formattedMobile = rawMobile ? `+91 ${rawMobile}` : 'No Mobile';
        const req = escapeHtml(l.requirement || 'IVR Solution');
        const email = l.email && l.email !== 'Not Provided' ? escapeHtml(l.email) : null;
        const source = escapeHtml(l.source || 'Website Form');
        const timestamp = escapeHtml(l.timestamp || 'Just now');
        const leadId = l.id || `LEAD_${idx}`;
        const status = l.status || 'New Lead';
        const notes = escapeHtml(l.notes || '');

        // Requirement Badge Class
        let pillClass = 'pill-other';
        const lowReq = req.toLowerCase();
        if (lowReq.includes('1 sim') || lowReq.includes('single sim')) pillClass = 'pill-1sim';
        else if (lowReq.includes('2 sim') || lowReq.includes('dual sim')) pillClass = 'pill-2sim';
        else if (lowReq.includes('4 sim')) pillClass = 'pill-4sim';
        else if (lowReq.includes('8 sim')) pillClass = 'pill-8sim';

        // WhatsApp URL with greeting message
        const waText = encodeURIComponent(`Hello ${name}, thank you for contacting Sahyadri Enterprises regarding ${req}. How can our telecom specialists assist you today?`);
        const waUrl = `https://wa.me/91${rawMobile}?text=${waText}`;

        html += `
            <tr>
                <td data-label="Lead ID & Date">
                    <div class="lead-id-time">
                        <strong style="color:#ffffff;">#${leadId.slice(-6)}</strong><br>
                        ${timestamp}
                    </div>
                </td>
                <td data-label="Customer & Contact">
                    <div class="cust-name">${name}</div>
                    <div class="cust-contact">
                        <a href="tel:+91${rawMobile}" class="cust-mobile">${formattedMobile}</a>
                        <a href="tel:+91${rawMobile}" class="action-icon-btn action-call-btn" title="Call Customer">📞</a>
                        <a href="${waUrl}" target="_blank" rel="noopener" class="action-icon-btn action-wa-btn" title="WhatsApp Customer">💬</a>
                    </div>
                </td>
                <td data-label="Requirement">
                    <span class="pill-req ${pillClass}">${req}</span>
                </td>
                <td data-label="Email">
                    ${email ? `<a href="mailto:${email}" style="color:#38bdf8; text-decoration:none; word-break:break-all;">${email}</a>` : '<span style="color:#64748b;">Not Provided</span>'}
                </td>
                <td data-label="Source">
                    ${renderSourceBadge(l.source)}
                </td>
                <td data-label="Lead Status">
                    <div class="custom-status-trigger ${getStatusClass(status)}" onclick="openStatusDropdown(event, '${leadId}')" id="statusTrigger_${leadId}" title="Click to change status" role="button" tabindex="0">
                        <span class="status-dot"></span>
                        <span class="status-text">${escapeHtml(status)}</span>
                        <svg class="status-chevron-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="6 9 12 15 18 9"></polyline>
                        </svg>
                    </div>
                </td>
                <td data-label="Sales Notes" class="td-notes">
                    <input type="text" class="notes-input" value="${notes}" placeholder="Add note & press Enter..." onchange="updateLeadNotes('${leadId}', this.value)" onblur="updateLeadNotes('${leadId}', this.value)" onkeydown="if(event.key==='Enter') this.blur()">
                </td>
                <td data-label="Action" class="td-action" style="text-align:center;">
                    <button type="button" class="btn-delete-row" onclick="deleteLeadRecord('${leadId}')" title="Delete lead">&times;</button>
                </td>
            </tr>
        `;
    });

    tbody.innerHTML = html;
}

function getStatusClass(status) {
    switch(status) {
        case 'New Lead': return 'status-pill-new';
        case 'Contacted': return 'status-pill-contacted';
        case 'Call Not Received': return 'status-pill-not-received';
        case 'In Discussion': return 'status-pill-discussion';
        case 'Converted': return 'status-pill-converted';
        case 'Closed / Lost': return 'status-pill-closed';
        default: return 'status-pill-new';
    }
}

// ----------------------------------------------------
// Modern Custom Status Dropdown Controller
// ----------------------------------------------------
let activeDropdownLeadId = null;

function openStatusDropdown(e, leadId) {
    e.stopPropagation();
    const trigger = document.getElementById('statusTrigger_' + leadId);
    const menu = document.getElementById('globalStatusMenu');
    if (!trigger || !menu) return;

    if (activeDropdownLeadId === leadId && menu.style.display === 'block') {
        closeStatusDropdown();
        return;
    }

    if (activeDropdownLeadId) {
        const prevTrigger = document.getElementById('statusTrigger_' + activeDropdownLeadId);
        if (prevTrigger) prevTrigger.classList.remove('open');
    }

    activeDropdownLeadId = leadId;
    trigger.classList.add('open');

    const currentLead = crmLeads.find(l => l.id === leadId);
    const currentStatus = currentLead ? (currentLead.status || 'New Lead') : 'New Lead';

    const items = menu.querySelectorAll('.global-menu-item');
    items.forEach(item => {
        if (item.getAttribute('data-status') === currentStatus) {
            item.classList.add('active');
        } else {
            item.classList.remove('active');
        }
    });

    menu.style.display = 'block';
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 190;
    const menuHeight = 265;

    let top = rect.bottom + 6;
    let left = rect.left;

    if (top + menuHeight > window.innerHeight && rect.top > menuHeight) {
        top = rect.top - menuHeight - 6;
    }

    if (left + menuWidth > window.innerWidth - 12) {
        left = window.innerWidth - menuWidth - 12;
    }
    if (left < 10) left = 10;

    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
}

function closeStatusDropdown() {
    const menu = document.getElementById('globalStatusMenu');
    if (menu) menu.style.display = 'none';
    if (activeDropdownLeadId) {
        const trigger = document.getElementById('statusTrigger_' + activeDropdownLeadId);
        if (trigger) trigger.classList.remove('open');
        activeDropdownLeadId = null;
    }
}

function handleSelectStatus(newStatus) {
    if (!activeDropdownLeadId) return;
    const leadId = activeDropdownLeadId;
    closeStatusDropdown();
    updateLeadStatus(leadId, newStatus);
}

// ----------------------------------------------------
// Modern Modal Requirement Dropdown Controller
// ----------------------------------------------------
function toggleModalReqMenu(e) {
    e.stopPropagation();
    const wrap = document.getElementById('modalReqSelectWrap');
    const menu = document.getElementById('modalReqDropdown');
    if (!wrap || !menu) return;

    const isOpen = wrap.classList.contains('open');
    if (isOpen) {
        closeModalReqMenu();
    } else {
        wrap.classList.add('open');
        menu.style.display = 'block';
    }
}

function closeModalReqMenu() {
    const wrap = document.getElementById('modalReqSelectWrap');
    const menu = document.getElementById('modalReqDropdown');
    if (wrap) wrap.classList.remove('open');
    if (menu) menu.style.display = 'none';
}

function selectModalReq(val) {
    const hiddenInput = document.getElementById('manualRequirement');
    const displaySpan = document.getElementById('modalReqText');
    if (hiddenInput) hiddenInput.value = val;
    if (displaySpan) displaySpan.textContent = val;

    const opts = document.querySelectorAll('.select-opt');
    opts.forEach(opt => {
        if (opt.getAttribute('data-value') === val) {
            opt.classList.add('selected');
        } else {
            opt.classList.remove('selected');
        }
    });

    closeModalReqMenu();
}

// ----------------------------------------------------
// Update Lead Status & Notes
// ----------------------------------------------------
async function updateLeadStatus(leadId, newStatus) {
    const lead = crmLeads.find(l => l.id === leadId);
    if (lead) {
        lead.status = newStatus;
        const cleanMobile = String(lead.mobile || lead.customerMobileNumber || '').replace(/\D/g, '').slice(-10);
        setPersistentStatus(leadId, cleanMobile, newStatus);
        localStorage.setItem('yug_crm_leads', JSON.stringify(crmLeads));
        updateStatsCards();
        handleSearchFilter(); // Re-render table with updated status badge
        showToast(`Status updated to "${newStatus}"`, '✓');

        // Sync with Google Sheet Cloud (both id and mobile for foolproof matching)
        syncActionToGoogleSheet('update', { id: leadId, mobile: cleanMobile, status: newStatus });

        // Sync with backend API
        apiFetch('/api/leads', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${activeAdminToken || 'jay#1234.'}`
            },
            body: JSON.stringify({ action: 'update_status', leadId, mobile: cleanMobile, status: newStatus })
        }).catch(() => {});
    }
}

async function updateLeadNotes(leadId, notes) {
    const lead = crmLeads.find(l => l.id === leadId);
    if (lead) {
        const trimmedNotes = String(notes || '').trim();
        const cleanMobile = String(lead.mobile || lead.customerMobileNumber || '').replace(/\D/g, '').slice(-10);

        // If identical to current in-memory and persistent store, skip redundant update
        const currentPersistent = getPersistentNote(leadId, cleanMobile);
        if (lead.notes === trimmedNotes && currentPersistent === trimmedNotes) {
            return;
        }

        lead.notes = trimmedNotes;
        setPersistentNote(leadId, cleanMobile, trimmedNotes);
        localStorage.setItem('yug_crm_leads', JSON.stringify(crmLeads));
        showToast('Sales notes saved', '💾');

        // Sync with Google Sheet Cloud (both id and mobile for foolproof matching)
        syncActionToGoogleSheet('update', { id: leadId, mobile: cleanMobile, notes: trimmedNotes });

        // Sync with backend API
        apiFetch('/api/leads', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${activeAdminToken || 'jay#1234.'}`
            },
            body: JSON.stringify({ action: 'update_status', leadId, mobile: cleanMobile, notes: trimmedNotes })
        }).catch(() => {});
    }
}

async function deleteLeadRecord(leadId) {
    if (!confirm('Are you sure you want to permanently delete this lead record?')) return;

    const targetLead = crmLeads.find(l => l.id === leadId);
    const targetMobile = targetLead ? String(targetLead.mobile || targetLead.customerMobileNumber || '').replace(/\D/g, '').slice(-10) : '';

    // 1. Mark as deleted in persistent set
    markLeadDeleted(leadId, targetMobile);

    // 2. Remove from in-memory list (and any duplicate twin with same mobile)
    crmLeads = crmLeads.filter(l => {
        if (l.id === leadId) return false;
        if (targetMobile) {
            const lMobile = String(l.mobile || l.customerMobileNumber || '').replace(/\D/g, '').slice(-10);
            if (lMobile === targetMobile) return false;
        }
        return true;
    });

    // 3. Purge from yug_crm_leads in localStorage
    localStorage.setItem('yug_crm_leads', JSON.stringify(crmLeads));

    // 4. Purge from yug_leads_tracker in localStorage
    try {
        const rawTracker = localStorage.getItem('yug_leads_tracker');
        if (rawTracker) {
            let trackerList = JSON.parse(rawTracker);
            trackerList = trackerList.filter(l => {
                if (l.id === leadId) return false;
                if (targetMobile) {
                    const lMobile = String(l.mobile || l.customerMobileNumber || '').replace(/\D/g, '').slice(-10);
                    if (lMobile === targetMobile) return false;
                }
                return true;
            });
            localStorage.setItem('yug_leads_tracker', JSON.stringify(trackerList, null, 2));
        }
    } catch (e) {}

    renderDashboard();
    showToast('Lead record permanently deleted', '🗑');

    // 5. Sync deletion with Google Sheet Cloud
    syncActionToGoogleSheet('delete', { id: leadId, mobile: targetMobile });

    // 6. Sync deletion with backend API
    apiFetch('/api/leads', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${activeAdminToken || 'jay#1234.'}`
        },
        body: JSON.stringify({ action: 'delete', leadId, mobile: targetMobile })
    }).catch(() => {});
}

// ----------------------------------------------------
// Manual Lead Entry Modal
// ----------------------------------------------------
function openAddLeadModal() {
    selectModalReq('4 SIM IVR (Popular)');
    document.getElementById('addLeadModal').style.display = 'flex';
}

function closeAddLeadModal() {
    closeModalReqMenu();
    document.getElementById('addLeadModal').style.display = 'none';
}

async function handleSaveManualLead(e) {
    e.preventDefault();
    const name = document.getElementById('manualName').value.trim();
    const mobile = document.getElementById('manualMobile').value.trim();
    const requirement = document.getElementById('manualRequirement').value;
    const email = document.getElementById('manualEmail').value.trim();
    const source = document.getElementById('manualSource').value.trim();
    const notes = document.getElementById('manualNotes').value.trim();

    const timestamp = new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    }) + ' IST';

    const newLead = {
        id: 'LEAD_' + Date.now(),
        name,
        customerName: name,
        mobile,
        customerMobileNumber: '+91 ' + mobile,
        requirement,
        email: email || 'Not Provided',
        source: source || 'Manual Entry',
        timestamp,
        status: 'New Lead',
        notes
    };

    crmLeads.unshift(newLead);
    localStorage.setItem('yug_crm_leads', JSON.stringify(crmLeads));
    closeAddLeadModal();
    renderDashboard();
    showToast('New lead added to CRM!', '🎉');

    // Reset form
    e.target.reset();
    selectModalReq('4 SIM IVR (Popular)');

    // Sync with Google Sheet Cloud
    syncActionToGoogleSheet('add', newLead);

    // Sync with backend API
    apiFetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'capture', lead: newLead })
    }).catch(() => {});
}

// ----------------------------------------------------
// Export to CSV
// ----------------------------------------------------
function exportLeadsCsv() {
    if (!crmLeads || crmLeads.length === 0) {
        alert('No leads available to export.');
        return;
    }

    const headers = ['Lead ID', 'Date & Time (IST)', 'Customer Name', 'Mobile Number', 'Requirement', 'Customer Email', 'Status', 'Source', 'Sales Notes'];
    const rows = crmLeads.map(l => [
        `"${l.id || ''}"`,
        `"${l.timestamp || ''}"`,
        `"${(l.name || l.customerName || '').replace(/"/g, '""')}"`,
        `"+91 ${String(l.mobile || '').replace(/\D/g, '')}"`,
        `"${(l.requirement || '').replace(/"/g, '""')}"`,
        `"${(l.email || '').replace(/"/g, '""')}"`,
        `"${l.status || 'New Lead'}"`,
        `"${(l.source || '').replace(/"/g, '""')}"`,
        `"${(l.notes || '').replace(/"/g, '""')}"`
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SahyadriEnterprises_Leads_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('CSV export downloaded!', '📥');
}

// ----------------------------------------------------
// Live Clock & Real-Time Sync Listeners
// ----------------------------------------------------
function startLiveClock() {
    setInterval(() => {
        const now = new Date();
        const istTime = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true });
        const clockEl = document.getElementById('liveClockDisplay');
        if (clockEl) clockEl.textContent = `${istTime} IST`;
    }, 1000);
}

// Listen for new leads submitted on any other tab in the browser
window.addEventListener('storage', (e) => {
    if (e.key === 'yug_crm_leads' || e.key === 'yug_leads_tracker') {
        fetchLeadsFromBackend();
        showToast('🔔 New Lead captured in real time!', '🟢');
    }
});

// Listen for real-time window events
window.addEventListener('yug_lead_captured', (e) => {
    const lead = e.detail;
    showToast(`🔔 New Lead: ${lead.name || 'Customer'} (${lead.requirement || 'IVR'})`, '🟢');
    fetchLeadsFromBackend();
});

// Toast Helper
let toastTimer = null;
function showToast(message, icon = '✓') {
    const toast = document.getElementById('crmToast');
    document.getElementById('toastIcon').textContent = icon;
    document.getElementById('toastMessage').textContent = message;
    toast.classList.add('show');

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toast.classList.remove('show');
    }, 3500);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, function(m) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
}

// Close custom menus on outside click
window.addEventListener('click', (e) => {
    if (!e.target.closest('#globalStatusMenu') && !e.target.closest('.custom-status-trigger')) {
        closeStatusDropdown();
    }
    if (!e.target.closest('#modalReqSelectWrap')) {
        closeModalReqMenu();
    }
});

// Close floating dropdown on window or table scroll
window.addEventListener('scroll', () => {
    closeStatusDropdown();
}, true);

// Initialize on load
window.addEventListener('DOMContentLoaded', () => {
    startLiveClock();
    checkExistingSession();
});
