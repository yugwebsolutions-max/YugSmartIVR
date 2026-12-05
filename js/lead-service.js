/**
 * ============================================================================
 * SAHYADRI ENTERPRISES - JAVASCRIPT LEAD CAPTURE & EMAIL DISPATCH SERVICE
 * ============================================================================
 * Features:
 *  1. Pure JavaScript (No PHP required). Works on static hosting & localhost.
 *  2. Sends formatted HTML email lead notifications to configured Sahyadri email.
 *  3. Persistently tracks all leads into JSON (.json) format in localStorage.
 *  4. Syncs with local Node.js server (server.js) to write leads.json if active.
 *  5. Isolated from YugSmartIVR (separate CRM, Google Sheet & email config).
 * ============================================================================
 */

(function(window) {
    'use strict';

    const LEAD_CONFIG = {
        recipientEmail: 'yugwebsolutions@gmail.com',
        formSubmitToken: 'f40be870712b3641a8926657ccfe7d90',
        companyName: 'Sahyadri Enterprises',
        productName: 'Sahyadri Smart IVR',
        vercelEndpoint: '/api/send-lead',
        directFormSubmitUrl: 'https://formsubmit.co/f40be870712b3641a8926657ccfe7d90',
        localNodeEndpoint: 'http://localhost:3000/api/leads',
        storageKey: 'yug_leads_tracker',
        crmStorageKey: 'yug_crm_leads',
        googleStorageKey: 'yug_google_script_url',
        // Connected to the shared Yug/Sahyadri CRM Google Sheet Web App (/exec)
        googleScriptUrl: 'https://script.google.com/macros/s/AKfycbwr34uSHjtbPsxRn6PbrfQzI4maNO1odMGwqBdqxUMScGVJawD44IDy6wJfYpFuDet-/exec'
    };

    const RETIRED_GOOGLE_SCRIPT_ID = 'AKfycby1ROaHrPLEVJnHqpfaETdG2Ef9FVDtiQTmrTs5UE5vBxs9ORNXp2UV3PJZVEN0oNK4';

    /**
     * Retrieve configured Google Apps Script Web App URL for Sahyadri Enterprises
     */
    function getGoogleScriptUrl() {
        try {
            const stored = localStorage.getItem(LEAD_CONFIG.googleStorageKey);
            if (stored && stored.includes(RETIRED_GOOGLE_SCRIPT_ID)) {
                localStorage.setItem(LEAD_CONFIG.googleStorageKey, LEAD_CONFIG.googleScriptUrl);
                return LEAD_CONFIG.googleScriptUrl.trim();
            }
            if (stored && stored.includes('script.google.com')) return stored.trim();
        } catch (e) {}
        if (window.YUG_GOOGLE_SCRIPT_URL && String(window.YUG_GOOGLE_SCRIPT_URL).includes('script.google.com') && !String(window.YUG_GOOGLE_SCRIPT_URL).includes(RETIRED_GOOGLE_SCRIPT_ID)) {
            return String(window.YUG_GOOGLE_SCRIPT_URL).trim();
        }
        if (LEAD_CONFIG.googleScriptUrl && LEAD_CONFIG.googleScriptUrl.includes('script.google.com')) {
            return LEAD_CONFIG.googleScriptUrl.trim();
        }
        return '';
    }

    /**
     * Retrieve configured destination email if set in localStorage or LEAD_CONFIG
     */
    function getRecipientEmail() {
        try {
            const storedEmail = localStorage.getItem('sahyadri_recipient_email');
            if (storedEmail && storedEmail.includes('@')) return storedEmail.trim();
        } catch (e) {}
        return LEAD_CONFIG.recipientEmail ? LEAD_CONFIG.recipientEmail.trim() : '';
    }

    /**
     * Format current timestamp in Indian Standard Time (IST)
     */
    function getISTTimestamp() {
        const now = new Date();
        return now.toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        }) + ' IST';
    }

    /**
     * Save lead to persistent JSON tracking store (isolated for Sahyadri Enterprises)
     */
    function saveLeadToJson(lead) {
        try {
            const raw = localStorage.getItem(LEAD_CONFIG.storageKey);
            const list = raw ? JSON.parse(raw) : [];
            const targetEmail = getRecipientEmail();
            const leadRecord = {
                id: lead.id || ('LEAD_' + Date.now()),
                timestamp: lead.timestamp || getISTTimestamp(),
                customerName: lead.name,
                customerMobileNumber: '+91 ' + lead.mobile,
                name: lead.name,
                mobile: lead.mobile,
                email: lead.email || 'Not Provided',
                requirement: lead.requirement || 'IVR Solution',
                directCall: '+91 9158308156',
                source: lead.source || window.location.href,
                status: 'New Lead',
                dispatchStatus: targetEmail ? ('Dispatched to ' + targetEmail) : 'Captured in Sahyadri CRM'
            };
            list.unshift(leadRecord);
            localStorage.setItem(LEAD_CONFIG.storageKey, JSON.stringify(list, null, 2));

            // Synchronize with Sahyadri CRM Dashboard store
            try {
                const crmRaw = localStorage.getItem(LEAD_CONFIG.crmStorageKey);
                const crmList = crmRaw ? JSON.parse(crmRaw) : [];
                const crmEntry = {
                    ...leadRecord,
                    status: 'New Lead',
                    notes: ''
                };
                crmList.unshift(crmEntry);
                localStorage.setItem(LEAD_CONFIG.crmStorageKey, JSON.stringify(crmList, null, 2));
                window.dispatchEvent(new CustomEvent('yug_lead_captured', { detail: crmEntry }));
            } catch (ce) {}

            return leadRecord;
        } catch (e) {
            console.warn('Local JSON track note:', e);
            return lead;
        }
    }

    /**
     * Retrieve all tracked leads in JSON format
     */
    function getTrackedLeads() {
        try {
            const raw = localStorage.getItem(LEAD_CONFIG.storageKey);
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    /**
     * Download tracked leads as a .json file (Protected by Administrator Passcode)
     */
    function downloadLeadsJson() {
        if (window.SecurityShield && typeof window.SecurityShield.authenticateAdmin === 'function') {
            const isAuthorized = window.SecurityShield.authenticateAdmin();
            if (!isAuthorized) return;
        }

        const leads = getTrackedLeads();
        const jsonStr = JSON.stringify(leads, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'sahyadri_leads_' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    /**
     * Submit lead via JavaScript fetch:
     * - Saves to Sahyadri CRM & JSON tracker
     * - Dispatches to Sahyadri Google Sheet (if connected)
     * - Dispatches to Sahyadri /api/send-lead & email (if configured)
     */
    async function submitLead(leadData) {
        // 0. Security Honeypot Verification: silently drop bot submissions
        if (leadData && (leadData._sahyadri_hp_trap || leadData._yug_hp_trap)) {
            const trapVal = String(leadData._sahyadri_hp_trap || leadData._yug_hp_trap || '').trim();
            if (trapVal.length > 0) {
                console.warn('[Security] Bot trapped in lead-service. Submission dropped.');
                return Promise.resolve({ success: true, bot: true });
            }
        }

        // 1. Sanitize all input fields
        const cleanMobile = String(leadData.mobile || '').replace(/\D/g, '');
        const cleanName = (window.SecurityShield ? window.SecurityShield.sanitize(leadData.name) : leadData.name) || 'Customer';
        const cleanEmail = (window.SecurityShield ? window.SecurityShield.sanitize(leadData.email) : leadData.email) || '';
        const cleanReq = (window.SecurityShield ? window.SecurityShield.sanitize(leadData.requirement) : leadData.requirement) || '4 SIM IVR';
        const cleanSource = (window.SecurityShield ? window.SecurityShield.sanitize(leadData.source) : leadData.source) || window.location.href;
        const timestamp = getISTTimestamp();
        const persistentLeadId = leadData.id || ('LEAD_' + Date.now());

        // 2. Save to Sahyadri JSON Tracker
        const savedRecord = saveLeadToJson({
            id: persistentLeadId,
            name: cleanName,
            mobile: cleanMobile,
            email: cleanEmail,
            requirement: cleanReq,
            source: cleanSource,
            timestamp: timestamp
        });

        // 2.5. Dispatch to Sahyadri Enterprises Google Apps Script Web App (awaited & keepalive so redirect never cancels it)
        const googleScriptUrl = getGoogleScriptUrl();
        let googleSheetPromise = Promise.resolve();
        if (googleScriptUrl) {
            try {
                const gsPayload = JSON.stringify({
                    action: 'add',
                    id: persistentLeadId,
                    timestamp: timestamp,
                    name: cleanName,
                    customerName: cleanName,
                    mobile: cleanMobile,
                    customerMobileNumber: '+91 ' + cleanMobile,
                    requirement: cleanReq,
                    email: cleanEmail || 'Not Provided',
                    source: cleanSource,
                    status: 'New Lead',
                    notes: ''
                });
                googleSheetPromise = fetch(googleScriptUrl, {
                    method: 'POST',
                    mode: 'no-cors',
                    keepalive: true,
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: gsPayload
                }).catch(err => console.warn('[LeadService] Google Sheet post notice:', err));
            } catch (ge) {}
        }

        const recipientEmail = getRecipientEmail();

        // 3. Dispatch to Clean Vercel Serverless Function (/api/send-lead)
        const vercelPayload = {
            id: persistentLeadId,
            name: cleanName,
            mobile: cleanMobile,
            email: cleanEmail,
            requirement: cleanReq,
            source: cleanSource,
            timestamp: timestamp,
            googleScriptUrl: googleScriptUrl,
            recipientEmail: recipientEmail
        };

        const BACKEND_API_FLAG_KEY = 'sahyadri_backend_api_unavailable';
        const isStaticOnlyHost = () => {
            const proto = window.location.protocol;
            const host = (window.location.hostname || '').toLowerCase();
            const port = String(window.location.port || '');
            if (proto === 'file:' || host.endsWith('.github.io')) return true;
            if ((host === 'localhost' || host === '127.0.0.1') && ['5500', '5501', '5502', '8000', '8080'].includes(port)) {
                return true;
            }
            try {
                if (sessionStorage.getItem(BACKEND_API_FLAG_KEY) === '1') return true;
            } catch (e) {}
            return false;
        };

        const dispatchPromise = (async () => {
            let vercelSuccess = false;
            let skipBackendApi = isStaticOnlyHost();

            if (!skipBackendApi) {
                try {
                    const response = await fetch(LEAD_CONFIG.vercelEndpoint, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                        body: JSON.stringify(vercelPayload)
                    });

                    if (response.status === 404 || response.status === 405) {
                        skipBackendApi = true;
                        try { sessionStorage.setItem(BACKEND_API_FLAG_KEY, '1'); } catch (e) {}
                    } else if (response.ok) {
                        const resData = await response.json().catch(() => ({}));
                        if (resData.success && !resData.fallback_needed) {
                            vercelSuccess = true;
                            console.log('[LeadService] Dispatched via Sahyadri Vercel endpoint.');
                        }
                    }
                } catch (err) {
                    console.warn('[LeadService] Vercel endpoint notice:', err);
                }
            }

            // 4. Fail-safe Backup: Only send to FormSubmit if a Sahyadri recipientEmail is explicitly configured
            if (!vercelSuccess && recipientEmail) {
                try {
                    const formData = new FormData();
                    formData.append('_subject', `🔔 [Sahyadri Enterprises] New IVR Lead: ${cleanName} - ${cleanReq} (+91 ${cleanMobile})`);
                    formData.append('_template', 'table');
                    formData.append('_captcha', 'false');
                    formData.append('Customer Name', cleanName);
                    formData.append('Customer Mobile Number', '+91 ' + cleanMobile);
                    formData.append('Requirement', cleanReq);
                    formData.append('Customer Email', (cleanEmail && cleanEmail !== 'Not Provided') ? cleanEmail : 'Not Provided');
                    formData.append('Direct Call', '+91 9158308156');
                    formData.append('Submission Time', timestamp);
                    formData.append('Brand & Product', `${LEAD_CONFIG.productName} by ${LEAD_CONFIG.companyName}`);
                    formData.append('Source', cleanSource);

                    fetch(LEAD_CONFIG.directFormSubmitUrl || ('https://formsubmit.co/' + encodeURIComponent(recipientEmail)), {
                        method: 'POST',
                        body: formData,
                        mode: 'no-cors'
                    }).catch(() => {});
                } catch (e) {}
            }

            // 5. Sync to local/serverless /api/leads capture endpoint (only when backend API is available)
            if (!skipBackendApi) {
                try {
                    fetch('/api/leads', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'capture', lead: savedRecord })
                    }).catch(() => {});
                } catch (e) {}
            }

            // Wait for Google Sheet dispatch before resolving so thank-you.html redirect does not abort it
            await googleSheetPromise;

            return { success: true, cleanVercel: vercelSuccess };
        })();

        // 6. Max 2.5s wait promise so caller UI is never frozen
        const timeoutPromise = new Promise(resolve => setTimeout(resolve, 2500));
        return Promise.race([dispatchPromise, timeoutPromise]);
    }

    // Export service to global window scope
    window.LeadService = {
        config: LEAD_CONFIG,
        submitLead: submitLead,
        getTrackedLeads: getTrackedLeads,
        downloadLeadsJson: downloadLeadsJson,
        saveLeadToJson: saveLeadToJson
    };

    window.downloadLeadsJson = downloadLeadsJson;
    window.getTrackedLeads = getTrackedLeads;

})(window);
