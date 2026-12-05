import { tapCard, readCard } from './api.js';
import { getLocalizedText, getLocalizedArray } from './utils/bilingual.js';
import { getOrganizationText, getDepartmentText, shouldShowOrganization, profileAllowsTaxId } from './utils/org-profiles.js';
import { formatPhone, phoneDialString } from './utils/contact-fields.js';
// Icons now loaded via Vite bundle (/dist/icons.DTSin75g.js)

const DEBUG = window.location.hostname === 'localhost' || window.location.hostname.includes('127.0.0.1');
window.DEBUG = DEBUG; // Expose for other modules

// Social URL normalization utilities
function getLineUrl(input) {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    const cleanId = trimmed.replace(/\s+/g, '').replace(/^@+/, '');
    if (!cleanId) return null;
    return `https://line.me/ti/p/~${cleanId}`;
}

function getSignalUrl(input) {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    if (trimmed.startsWith('signal.me/') || trimmed.startsWith('signal.group/')) return `https://${trimmed}`;
    if (trimmed.startsWith('+')) return `https://signal.me/#p/${trimmed}`;
    return null;
}

// Error message constants for v4.1.0 & v4.2.0
const ERROR_MESSAGES = {
  'rate_limited': '請求過於頻繁，請稍後再試',
  'session_budget_exceeded': '此名片已達到使用上限，請聯絡管理員',
  'daily_budget_exceeded': '今日使用次數已達上限，請明天再試',
  'monthly_budget_exceeded': '本月使用次數已達上限,請下月再試'
};

/**
 * Validate QR Code input
 * @param {string} text - QR Code content
 * @throws {Error} If input is invalid
 */
function validateQRInput(text) {
    if (!text || typeof text !== 'string' || text.trim() === '') {
        throw new Error('QR Code text cannot be empty');
    }
    if (text.length > 2953) {
        throw new Error('QR Code text too long (max 2953 characters)');
    }
}

/**
 * iOS-compatible requestIdleCallback fallback
 * @param {Function} fn - Function to execute
 */
window.safeIdle = function(fn) {
    if (typeof window.requestIdleCallback !== 'undefined') {
        window.requestIdleCallback(fn, { timeout: 2000 });
    } else {
        setTimeout(fn, 0);
    }
};

/**
 * Wait for QrCreator library to load (retry mechanism)
 * @param {number} maxRetries - Maximum retry attempts
 * @returns {Promise<boolean>} - True if QrCreator is available
 */
async function waitForQrCreator(maxRetries = 2) {
    if (typeof window.QrCreator !== 'undefined') {
        return true;
    }

    for (let i = 0; i < maxRetries; i++) {
        const delay = (i + 1) * 100; // 100ms, 200ms
        await new Promise(resolve => setTimeout(resolve, delay));

        if (typeof window.QrCreator !== 'undefined') {
            return true;
        }
    }

    return false;
}

let scene, camera, renderer, mesh, grid;
let currentLanguage = 'zh';
let currentCardData = null; // 儲存當前名片資料供 vCard 下載使用

/**
 * Update vCard button text and icon (unified as "Add to Contacts")
 */
function updateVCardButton() {
    const i18nKey = 'add_to_contacts';
    const iconName = 'user-plus';

    // Update button text and data-i18n attribute
    const vCardText = document.getElementById('vcard-text');
    if (vCardText) {
        vCardText.setAttribute('data-i18n', i18nKey);
        vCardText.textContent = i18nTexts[i18nKey][currentLanguage];
    }

    // Update icon
    const vCardIcon = document.getElementById('vcard-icon');
    if (vCardIcon) {
        vCardIcon.setAttribute('data-lucide', iconName);
    }

    // Reinitialize lucide icons to apply the new icon
    if (window.initIcons) {
        window.initIcons();
    }
}

function updateButtonTexts() {
    // Update vCard button first (device-aware)
    updateVCardButton();

    // 更新所有 data-i18n 元素
    const i18nElements = document.querySelectorAll('[data-i18n]');
    i18nElements.forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (i18nTexts[key]) {
            el.textContent = i18nTexts[key][currentLanguage];
        }
    });
    
    // 更新 session 資訊的預設文字（在資料載入前）
    const sessionExpiry = document.getElementById('session-expiry');
    const sessionReads = document.getElementById('session-reads');
    if (sessionExpiry && sessionExpiry.textContent.includes('--')) {
        sessionExpiry.textContent = `${i18nTexts['valid-until'][currentLanguage]}: --`;
    }
    if (sessionReads && sessionReads.textContent.includes('--')) {
        sessionReads.textContent = `${i18nTexts['shares-available'][currentLanguage]}: --`;
    }
}

// 多語言文字對照表
const i18nTexts = {
    'loading': {
        'zh': '載入名片資料...',
        'en': 'Loading Card...'
    },
    'qr-title': {
        'zh': '掃描分享名片',
        'en': 'Scan to Share'
    },
    'session-status': {
        'zh': '名片已開啟',
        'en': 'Card Active'
    },
    'add_to_contacts': {
        'zh': '加入聯絡人',
        'en': 'Add to Contacts'
    },
    'download_vcard': {
        'zh': '下載名片',
        'en': 'Download vCard'
    },
    'card-system': {
        'zh': '數位名片系統 Digital Business Card',
        'en': 'Digital Business Card System'
    },
    'design_concept_title': {
        'zh': '設計理念',
        'en': 'Design Concept'
    },
    'design_concept_desc': {
        'zh': '由虛到實的數位名片成形',
        'en': 'From virtual to physical digital card'
    },
    'desktop-hint': {
        'zh': '移動滑鼠體驗 3D 視差效果',
        'en': 'Move mouse to experience 3D parallax effect'
    },
    'transmission-feed': {
        'zh': 'Dynamic Transmission Feed',
        'en': 'Dynamic Transmission Feed'
    },
    'communication-node': {
        'zh': 'Communication Node',
        'en': 'Communication Node'
    },
    'voice-access': {
        'zh': 'Voice Access',
        'en': 'Voice Access'
    },
    'official-portal': {
        'zh': 'Official Portal',
        'en': 'Official Portal'
    },
    'security-spec': {
        'zh': '資料安全規範',
        'en': 'Security Specification'
    },
    'security-desc': {
        'zh': '雲端加密儲存，可隨時撤銷存取',
        'en': 'Cloud encrypted storage, revocable access'
    },
    'valid-until': {
        'zh': '有效期限',
        'en': 'Valid Until'
    },
    'shares-available': {
        'zh': '可分享次數',
        'en': 'Shares Available'
    },
    'hint-flip': {
        'zh': '點擊翻面',
        'en': 'Click to flip'
    },
    'skip-to-content': {
        'zh': '跳到主要內容',
        'en': 'Skip to main content'
    },
    'close-qr': {
        'zh': '關閉',
        'en': 'CLOSE'
    },
    'view-security': {
        'zh': '查看詳細安全特性',
        'en': 'View Security Features'
    },
    'desktop-hint-contacts-title': {
        'zh': '加入手機通訊錄',
        'en': 'Add to Contacts'
    },
    'desktop-hint-contacts-desc': {
        'zh': '掃描下方 QR Code，用手機開啟此頁面',
        'en': 'Scan the QR Code below to open on your phone'
    },
    'desktop-hint-qr-title': {
        'zh': '掃描 QR Code',
        'en': 'Scan QR Code'
    },
    'desktop-hint-qr-desc': {
        'zh': '使用手機相機掃描，即可加入通訊錄',
        'en': 'Use your phone camera to scan and add to contacts'
    },
    'desktop-hint-mobile-title': {
        'zh': '點擊加入聯絡人',
        'en': 'Tap to Add Contact'
    },
    'desktop-hint-mobile-desc': {
        'zh': '即可儲存到手機通訊錄',
        'en': 'Save to your phone contacts'
    }
};

/**
 * 顯示錯誤訊息
 * @param {string} message - 錯誤訊息
 * @param {boolean} retryable - 是否可重試（顯示重試按鈕）
 */
function showError(message, retryable = false) {
    const errorContainer = document.getElementById('error-container');
    if (errorContainer) {
        const retryButton = retryable
            ? `<button data-action="retry" class="px-4 py-2 bg-moda text-white rounded-lg hover:bg-moda/90 transition-colors inline-flex items-center justify-center gap-2">
                 <i data-lucide="refresh-cw" class="w-5 h-5"></i>
                 <span>${currentLanguage === 'zh' ? '重試' : 'Retry'}</span>
               </button>`
            : '';

        errorContainer.innerHTML = DOMPurify.sanitize(`
            <div class="error-message">
                <i data-lucide="alert-circle" class="w-12 h-12"></i>
                <span>${message}</span>
                ${retryButton}
            </div>
        `);
        errorContainer.style.display = 'block';
        
        // Add event listener for retry button
        if (retryable) {
            const retryBtn = errorContainer.querySelector('[data-action="retry"]');
            if (retryBtn) {
                retryBtn.addEventListener('click', () => location.reload());
            }
        }
        
        if (window.initIcons) window.initIcons();
    } else {
        console.error(message);
    }
}

/**
 * 顯示通知訊息
 */
function showNotification(message, type = 'info') {
    const notificationContainer = document.getElementById('notification-container');
    if (notificationContainer) {
        const notification = document.createElement('div');
        notification.className = `notification notification-${type}`;

        const icons = {
            info: 'info',
            warning: 'alert-triangle',
            success: 'check-circle',
            error: 'alert-circle'
        };

        notification.innerHTML = DOMPurify.sanitize(`
            <i data-lucide="${icons[type] || 'info'}"></i>
            <span>${message}</span>
        `);

        notificationContainer.appendChild(notification);
        if (window.initIcons) window.initIcons();

        // Auto remove after 5 seconds
        setTimeout(() => {
            notification.remove();
        }, 5000);
    } else {
        if (DEBUG) console.log(`[${type}] ${message}`);
    }
}

async function initApp() {
    // Clear module-load safety timer
    if (window.__loadingSafetyTimer) {
        clearTimeout(window.__loadingSafetyTimer);
        window.__loadingSafetyTimer = null;
    }

    initLoadingIcon(); // 隨機選擇載入圖示

    // 1. 載入資料
    const params = new URLSearchParams(window.location.search);
    const uuid = params.get('uuid');

    // 自動偵測語系：URL > 瀏覽器語言 > 預設中文
    if (!params.get('lang')) {
        const browserLang = navigator.language || navigator.userLanguage;
        currentLanguage = browserLang.startsWith('zh') ? 'zh' : 'en';
    } else {
        currentLanguage = params.get('lang');
    }

    // 設定 HTML lang 屬性（無障礙）
    document.documentElement.lang = currentLanguage === 'zh' ? 'zh-TW' : 'en';

    // 設定語言切換按鈕文字
    document.getElementById('lang-switch').textContent = currentLanguage === 'zh' ? 'EN' : '繁中';

    // 英文語系時自動翻面到英文面
    if (currentLanguage === 'en') {
        setTimeout(() => {
            const card = document.getElementById('card');
            if (card) {
                card.classList.add('is-flipped');
            }
        }, 100);
    }

    // 設定按鈕文字（根據語言）
    updateButtonTexts();

    if (!uuid) {
        showError(currentLanguage === 'zh' ? '錯誤：缺少名片 UUID 參數' : 'Error: Missing card UUID parameter');
        hideLoading();
        return;
    }

    try {
        await loadCard(uuid);
    } catch (error) {
        console.error('Initialization error:', error);
        showError(currentLanguage === 'zh' ? `載入失敗: ${error.message}` : `Load failed: ${error.message}`);
        hideLoading();
        return;
    }

    // 2. 內容已顯示，延遲初始化特效
    // X3: reduced-motion gate
    const isDesktop = window.matchMedia('(min-width: 1024px)').matches;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (isDesktop && !prefersReduced && typeof THREE !== 'undefined') {
        window.safeIdle(() => initThree());
    }
}

// Loading state management
let loadingTimer = null;
let loadingStage = 0;
let loadingAbortController = null;
let userCancelledLoading = false;

function showProgressiveLoading() {
    const loadingText = document.getElementById('loading-text');
    const loadingIcon = document.getElementById('loading-icon');
    const cancelBtn = document.getElementById('loading-cancel-btn');
    if (!loadingText) return;

    // Create abort controller for cancellation
    loadingAbortController = new AbortController();
    userCancelledLoading = false;

    // Stage 1: Brand message (0-3s)
    loadingStage = 1;
    loadingText.textContent = currentLanguage === 'zh'
        ? '雲端資料解密中...'
        : 'Decrypting cloud data...';

    // Setup cancel button
    if (cancelBtn) {
        cancelBtn.onclick = () => {
            if (loadingAbortController) {
                userCancelledLoading = true;
                loadingAbortController.abort();
                clearLoadingTimer();
                showError(
                    currentLanguage === 'zh' ? '已取消載入' : 'Loading cancelled',
                    true
                );
                hideLoading();
            }
        };
    }

    // Stage 2: Loading (3-7s)
    setTimeout(() => {
        if (loadingStage === 1) {
            loadingStage = 2;
            loadingText.textContent = currentLanguage === 'zh'
                ? '正在載入名片...'
                : 'Loading card...';
        }
    }, 3000);

    // Stage 3: Slow network warning (7-10s)
    loadingTimer = setTimeout(() => {
        if (loadingStage <= 2 && cancelBtn) {
            loadingStage = 3;
            loadingText.textContent = currentLanguage === 'zh'
                ? '網路較慢，請稍候...'
                : 'Slow network, please wait...';

            // Change icon to wifi-off
            if (loadingIcon) {
                loadingIcon.innerHTML = '<i data-lucide="wifi-off" class="w-10 h-10 animate-pulse" aria-hidden="true"></i>';
                if (window.initIcons) window.initIcons();
            }

            cancelBtn.style.display = 'block';
        }
    }, 7000);
}

window.updateRetryProgress = function(attempt, max) {
    const loadingText = document.getElementById('loading-text');
    if (!loadingText) return;

    loadingStage = 2;
    loadingText.textContent = currentLanguage === 'zh'
        ? `正在重試 (${attempt}/${max})...`
        : `Retrying (${attempt}/${max})...`;
};

function clearLoadingTimer() {
    if (loadingTimer) {
        clearTimeout(loadingTimer);
        loadingTimer = null;
    }
    loadingStage = 0;
    loadingAbortController = null;
    userCancelledLoading = false;

    // Hide cancel button
    const cancelBtn = document.getElementById('loading-cancel-btn');
    if (cancelBtn) {
        cancelBtn.style.display = 'none';
    }
}

async function loadCard(uuid) {
    showProgressiveLoading();

    let sessionId = null;
    let cardData = null;
    let sessionData = null;

    try {
        // 優先使用 URL 中的 session 參數
        const params = new URLSearchParams(window.location.search);
        const urlSessionId = params.get('session');

        if (urlSessionId) {
            sessionId = urlSessionId;
        } else {
            // 需要新建 session
            const tapResult = await tapCard(uuid, loadingAbortController?.signal);
            sessionId = tapResult.session_id;
        }

        // 讀取名片資料 (readCard 內部處理快取和重試)
        const readResult = await readCard(uuid, sessionId, loadingAbortController?.signal);
        cardData = readResult.data;
        sessionData = {
            session_id: sessionId,
            expires_at: readResult.session_info.expires_at,
            reads_remaining: readResult.session_info.reads_remaining
        };

    } catch (error) {
        // Check user cancellation BEFORE clearing
        const wasCancelledByUser = userCancelledLoading;
        clearLoadingTimer();

        // Handle user cancellation: silently return without logging
        if (error.name === 'AbortError' && wasCancelledByUser) {
            return; // Already handled in showProgressiveLoading
        }

        // Handle timeout abort: show message but don't log (expected behavior)
        if (error.name === 'AbortError') {
            const errorMessage = currentLanguage === 'zh'
                ? '連線逾時，請檢查網路後重試'
                : 'Connection timeout, please check network and retry';
            showError(errorMessage, true);
            hideLoading();
            return;
        }

        // Log unexpected errors only
        console.error('Error loading card:', error);

        // User-friendly error message with retry context
        let errorMessage = error.message;
        let retryable = false;

        if (error.name === 'RetryExhaustedError') {
            const statusMsg = error.lastStatus ? ` (HTTP ${error.lastStatus})` : '';
            errorMessage = currentLanguage === 'zh'
                ? `連線失敗，已重試 3 次${statusMsg}`
                : `Connection failed after 3 retries${statusMsg}`;
            retryable = error.lastStatus && [429, 503].includes(error.lastStatus);
        } else {
            // Use ERROR_MESSAGES for known error codes
            errorMessage = ERROR_MESSAGES[error.code] || error.message || '載入失敗';
        }

        showError(errorMessage, retryable);
        hideLoading();
        return;
    }

    clearLoadingTimer();

    if (cardData) {
        currentCardData = cardData; // 儲存供 vCard 下載使用
        renderCard(cardData, sessionData);

        // Check for warning (budget alerts)
        if (sessionData && sessionData.warning) {
            const banner = document.createElement('div');
            banner.className = 'warning-banner';
            const remainingText = currentLanguage === 'zh' ? `剩餘 ${sessionData.warning.remaining} 次` : `${sessionData.warning.remaining} remaining`;
            banner.innerHTML = DOMPurify.sanitize(`<i data-lucide="alert-triangle"></i><span>${sessionData.warning.message} (${remainingText})</span>`);
            document.body.insertBefore(banner, document.body.firstChild);
        }
    } else {
        showError(currentLanguage === 'zh' ? '無法載入名片資料' : 'Failed to load card data');
        hideLoading();
    }
}

function renderCard(cardData, sessionData) {
    renderCardFace(cardData, sessionData, 'zh', '');
    renderCardFace(cardData, sessionData, 'en', '-en');

    // C1: 初始化 inert 依相當語言
    const front = document.querySelector('.card-front');
    const back = document.querySelector('.card-back');
    if (front && back) {
        front.inert = (currentLanguage === 'en');
        back.inert = (currentLanguage !== 'en');
        front.setAttribute('aria-hidden', String(currentLanguage === 'en'));
        back.setAttribute('aria-hidden', String(currentLanguage !== 'en'));
    }

    hideLoading();
    document.getElementById('main-container').classList.remove('hidden');
    if (window.reportCardReady) window.reportCardReady(performance.now());

    if (window.initIcons) window.initIcons();

    setTimeout(matchCardHeight, 100);

    // 桌面版自動生成 QR Code - Deferred to idle time
    if (window.innerWidth >= 1024) {
        window.safeIdle(() => {
            generateQRCode('qrcode-desktop');
        });
    }
}

function renderCardFace(cardData, sessionData, lang, suffix) {
    const name = getLocalizedText(cardData.name, lang);
    const title = getLocalizedText(cardData.title, lang);
    const greetings = getLocalizedArray(cardData.greetings, lang);

    // 更新頁面標題（僅正面）
    if (suffix === '') {
        const titlePrefix = lang === 'en' ? 'DB-Card' : '數位名片';
        const titleFallback = lang === 'en' ? 'Card Display' : '名片顯示';
        document.title = name ? `${titlePrefix} | ${name}` : `${titlePrefix} | ${titleFallback}`;
    }

    document.getElementById(`user-name${suffix}`).textContent = name || '---';

    // Title (conditional display)
    if (title) {
        document.getElementById(`user-title${suffix}`).style.display = 'block';
        document.getElementById(`user-title${suffix}`).textContent = title;
    } else {
        document.getElementById(`user-title${suffix}`).style.display = 'none';
    }

    // Organization: printed only for profiles that show it (moda cards keep the legacy layout)
    const orgEl = document.getElementById(`user-organization${suffix}`);
    if (orgEl) {
        const orgText = shouldShowOrganization(cardData) ? getOrganizationText(cardData, lang) : '';
        orgEl.textContent = orgText;
        orgEl.style.display = orgText ? 'block' : 'none';
    }

    // Department (preset departments are translated by the card's organization profile)
    const deptText = getDepartmentText(cardData, lang);
    const deptEl = document.getElementById(`user-department${suffix}`);
    const deptTextEl = document.getElementById(`user-department-text${suffix}`);
    if (deptEl && deptTextEl && deptText) {
        deptEl.style.display = 'block';
        deptTextEl.textContent = deptText;
    } else if (deptEl) {
        deptEl.style.display = 'none';
    }

    // 大頭貼處理 - 支援 Google Drive URL 轉換
    const avatarEl = document.getElementById(`user-avatar${suffix}`);
    const avatarUrl = cardData.avatar_url || cardData.avatar;
    if (avatarUrl && avatarEl) {
        let processedUrl = avatarUrl;

        const driveMatch = processedUrl.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([^/?&]+)/);
        if (driveMatch) {
            const fileId = driveMatch[1];
            processedUrl = `https://drive.google.com/thumbnail?id=${fileId}&sz=w400`;
        }

        avatarEl.src = processedUrl;
        avatarEl.onerror = function() {
            console.warn('Avatar failed to load:', processedUrl);
            const container = avatarEl.closest('.relative');
            if (container) container.style.display = 'none';
        };

        const container = avatarEl.closest('.relative');
        if (container) container.style.display = 'block';
    } else if (avatarEl) {
        const container = avatarEl.closest('.relative');
        if (container) container.style.display = 'none';
    }

    // Email 處理
    const emailLink = document.getElementById(`email-link${suffix}`);
    const emailEl = document.getElementById(`user-email${suffix}`);
    if (cardData.email && emailLink && emailEl) {
        emailEl.textContent = cardData.email;
        emailLink.href = `mailto:${cardData.email}`;
        // The chip wrapper (.email-row) holds the link and the copy button as siblings
        (emailLink.closest('.email-row') || emailLink).style.display = 'flex';
    } else if (emailLink) {
        (emailLink.closest('.email-row') || emailLink).style.display = 'none';
    }

    // 電話處理
    const phoneLink = document.getElementById(`phone-link${suffix}`);
    const phoneEl = document.getElementById(`user-phone${suffix}`);
    if (cardData.phone && phoneLink && phoneEl) {
        phoneEl.textContent = formatPhone(cardData.phone, cardData.phone_ext);
        phoneLink.href = `tel:${phoneDialString(cardData.phone, cardData.phone_ext)}`;
        phoneLink.style.display = 'flex';
    } else if (phoneLink) {
        phoneLink.style.display = 'none';
    }

    // 傳真（僅顯示，不建立連結）
    const faxRow = document.getElementById(`fax-row${suffix}`);
    if (faxRow) {
        const fax = typeof cardData.fax === 'string' ? cardData.fax.trim() : '';
        document.getElementById(`user-fax${suffix}`).textContent = fax;
        faxRow.style.display = fax ? 'flex' : 'none';
    }

    // 統一編號（僅一般公司行號範本）
    const taxRow = document.getElementById(`tax-id-row${suffix}`);
    if (taxRow) {
        const taxId = profileAllowsTaxId(cardData) && typeof cardData.tax_id === 'string' ? cardData.tax_id : '';
        document.getElementById(`user-tax-id${suffix}`).textContent = taxId;
        taxRow.style.display = taxId ? 'flex' : 'none';
    }

    // 網站處理
    const webLink = document.getElementById(`web-link${suffix}`);
    const webEl = document.getElementById(`user-web${suffix}`);
    if (cardData.website && /^https?:\/\//i.test(cardData.website) && webLink && webEl) {
        webEl.textContent = cardData.website.replace('https://', '').replace('http://', '');
        webLink.href = cardData.website;
        webLink.style.display = 'flex';
    } else if (webLink) {
        webLink.style.display = 'none';
    }

    // 地址處理
    const addressLink = document.getElementById(`address-link${suffix}`);
    const addressEl = document.getElementById(`user-address${suffix}`);
    if (cardData.address && addressLink && addressEl) {
        const addr = getLocalizedText(cardData.address, lang);
        if (addr) {
            addressEl.textContent = addr;
            // Use both query and q parameters for maximum compatibility
            addressLink.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
            addressLink.style.display = 'flex';
        } else {
            addressLink.style.display = 'none';
        }
    } else if (addressLink) {
        addressLink.style.display = 'none';
    }

    // Session 資訊（僅正面顯示）
    if (suffix === '' && sessionData) {
        const expiresAt = new Date(sessionData.expires_at);
        const validUntilText = i18nTexts['valid-until'][currentLanguage];
        const sharesAvailableText = i18nTexts['shares-available'][currentLanguage];
        
        document.getElementById('session-expiry').textContent = `${validUntilText}: ${expiresAt.toLocaleString(currentLanguage === 'zh' ? 'zh-TW' : 'en-US')}`;
        document.getElementById('session-reads').textContent = `${sharesAvailableText}: ${sessionData.reads_remaining}`;
    }

    // 社群連結處理（僅正面完整處理，背面複製）
    // 靜態顯示問候語（所有行）- 雙面渲染
    try {
        const greetingSection = document.getElementById(`greeting-section${suffix}`);
        const greetingEl = document.getElementById(`typewriter${suffix}`);
        
        if (greetings && greetings.length > 0 && greetingSection && greetingEl) {
            greetingSection.classList.remove('hidden');
            greetingEl.innerHTML = greetings.map(line => DOMPurify.sanitize(line)).join('<br>');
        } else if (greetingSection) {
            greetingSection.classList.add('hidden');
        }
    } catch (error) {
        console.error(`[${lang}] 問候語渲染錯誤:`, error);
    }

    if (suffix === '-en') {
        // 背面：複製正面的社群連結
        const frontSocial = document.getElementById('social-cluster');
        const backSocial = document.getElementById('social-cluster-en');
        if (frontSocial && backSocial) {
            backSocial.innerHTML = frontSocial.innerHTML;
            backSocial.style.display = frontSocial.style.display;
        }
        return; // 背面到此結束
    }

    // 以下是正面的社群連結處理（保留原邏輯）
    const socialCluster = document.getElementById('social-cluster');

    // 品牌顏色對照表
    const SOCIAL_COLORS = {
        github: '#181717',
        linkedin: '#0A66C2',
        facebook: '#1877F2',
        instagram: '#E4405F',
        twitter: '#1DA1F2',
        youtube: '#FF0000',
        line: '#00B900',
        signal: '#3A76F0'
    };

    // 新格式：獨立欄位
    const socialLinks = [];
    if (cardData.social_github) socialLinks.push({ url: cardData.social_github, icon: 'github', color: SOCIAL_COLORS.github });
    if (cardData.social_linkedin) socialLinks.push({ url: cardData.social_linkedin, icon: 'linkedin', color: SOCIAL_COLORS.linkedin });
    if (cardData.social_facebook) socialLinks.push({ url: cardData.social_facebook, icon: 'facebook', color: SOCIAL_COLORS.facebook });
    if (cardData.social_instagram) socialLinks.push({ url: cardData.social_instagram, icon: 'instagram', color: SOCIAL_COLORS.instagram });
    if (cardData.social_twitter) socialLinks.push({ url: cardData.social_twitter, icon: 'twitter', color: SOCIAL_COLORS.twitter });
    if (cardData.social_youtube) socialLinks.push({ url: cardData.social_youtube, icon: 'youtube', color: SOCIAL_COLORS.youtube });

    // LINE 處理
    if (cardData.social_line) {
        const lineUrl = getLineUrl(cardData.social_line);
        if (lineUrl) {
            socialLinks.push({ url: lineUrl, icon: 'line', color: SOCIAL_COLORS.line });
        }
    }

    // Signal 處理
    if (cardData.social_signal) {
        const signalUrl = getSignalUrl(cardData.social_signal);
        if (signalUrl) {
            socialLinks.push({ url: signalUrl, icon: 'signal', color: SOCIAL_COLORS.signal });
        }
    }

    if (socialLinks.length > 0) {
        socialCluster.innerHTML = '';
        socialLinks.forEach(link => {
            const node = document.createElement('a');
            node.href = link.url;
            node.target = '_blank';
            node.rel = 'noopener noreferrer';
            node.className = 'social-node w-12 h-12 flex items-center justify-center rounded-xl';
            node.style.backgroundColor = link.color;
            node.style.color = '#FFFFFF';

            // LINE 和 Signal 使用 SVG，其他使用 lucide icon
            if (link.icon === 'line') {
                node.innerHTML = DOMPurify.sanitize(`<svg class="w-5 h-5" viewBox="0 0 24 24" fill="currentColor"><path d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314"/></svg>`);
            } else if (link.icon === 'signal') {
                node.innerHTML = DOMPurify.sanitize(`<svg class="w-5 h-5" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0q-.934 0-1.83.139l.17 1.111a11 11 0 0 1 3.32 0l.172-1.111A12 12 0 0 0 12 0M9.152.34A12 12 0 0 0 5.77 1.742l.584.961a10.8 10.8 0 0 1 3.066-1.27zm5.696 0-.268 1.094a10.8 10.8 0 0 1 3.066 1.27l.584-.962A12 12 0 0 0 14.848.34M12 2.25a9.75 9.75 0 0 0-8.539 14.459c.074.134.1.292.064.441l-1.013 4.338 4.338-1.013a.62.62 0 0 1 .441.064A9.7 9.7 0 0 0 12 21.75c5.385 0 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25m-7.092.068a12 12 0 0 0-2.59 2.59l.909.664a11 11 0 0 1 2.345-2.345zm14.184 0-.664.909a11 11 0 0 1 2.345 2.345l.909-.664a12 12 0 0 0-2.59-2.59M1.742 5.77A12 12 0 0 0 .34 9.152l1.094.268a10.8 10.8 0 0 1 1.269-3.066zm20.516 0-.961.584a10.8 10.8 0 0 1 1.27 3.066l1.093-.268a12 12 0 0 0-1.402-3.383M.138 10.168A12 12 0 0 0 0 12q0 .934.139 1.83l1.111-.17A11 11 0 0 1 1.125 12q0-.848.125-1.66zm23.723.002-1.111.17q.125.812.125 1.66c0 .848-.042 1.12-.125 1.66l1.111.172a12.1 12.1 0 0 0 0-3.662M1.434 14.58l-1.094.268a12 12 0 0 0 .96 2.591l-.265 1.14 1.096.255.36-1.539-.188-.365a10.8 10.8 0 0 1-.87-2.35m21.133 0a10.8 10.8 0 0 1-1.27 3.067l.962.584a12 12 0 0 0 1.402-3.383zm-1.793 3.848a11 11 0 0 1-2.345 2.345l.664.909a12 12 0 0 0 2.59-2.59zm-19.959 1.1L.357 21.48a1.8 1.8 0 0 0 2.162 2.161l1.954-.455-.256-1.095-1.953.455a.675.675 0 0 1-.81-.81l.454-1.954zm16.832 1.769a10.8 10.8 0 0 1-3.066 1.27l.268 1.093a12 12 0 0 0 3.382-1.402zm-10.94.213-1.54.36.256 1.095 1.139-.266c.814.415 1.683.74 2.591.961l.268-1.094a10.8 10.8 0 0 1-2.35-.869zm3.634 1.24-.172 1.111a12.1 12.1 0 0 0 3.662 0l-.17-1.111q-.812.125-1.66.125a11 11 0 0 1-1.66-.125"/></svg>`);
            } else {
                node.innerHTML = DOMPurify.sanitize(`<i data-lucide="${link.icon}" class="w-5 h-5"></i>`);
            }

            socialCluster.appendChild(node);
        });
        socialCluster.style.display = 'flex';
        // Initialize icons for dynamically added elements
        if (window.initIcons) window.initIcons();
    } else if (cardData.socialLinks && cardData.socialLinks.socialNote) {
        // 舊格式：向後相容
        parseSocialLinks(cardData.socialLinks.socialNote);
        if (socialCluster.children.length > 0) {
            socialCluster.style.display = 'flex';
        } else {
            socialCluster.style.display = 'none';
        }
    } else {
        socialCluster.style.display = 'none';
    }

}

function parseSocialLinks(socialText) {
    const cluster = document.getElementById('social-cluster');
    cluster.innerHTML = '';

    if (!socialText) return;

    // 平台配置：使用 hostname 精確匹配
    const platforms = [
        { hostnames: ['github.com'], icon: 'github' },
        { hostnames: ['linkedin.com'], icon: 'linkedin' },
        { hostnames: ['facebook.com', 'fb.com', 'fb.me'], icon: 'facebook' },
        { hostnames: ['instagram.com', 'instagr.am'], icon: 'instagram' },
        { hostnames: ['twitter.com', 'x.com', 't.co'], icon: 'twitter' },
        { hostnames: ['youtube.com', 'youtu.be'], icon: 'youtube' }
    ];

    const lines = socialText.split('\n').filter(line => line.trim());

    lines.forEach(line => {
        const url = line.trim();

        try {
            // 使用 URL API 解析（更可靠）
            const urlObj = new URL(url.startsWith('http') ? url : `https://${url}`);
            const hostname = urlObj.hostname.replace(/^www\./, ''); // 移除 www

            // 精確匹配 hostname
            for (const platform of platforms) {
                if (platform.hostnames.includes(hostname)) {
                    const node = document.createElement('a');
                    node.href = url.startsWith('http') ? url : `https://${url}`;
                    node.target = '_blank';
                    node.rel = 'noopener noreferrer';
                    node.className = 'social-node w-12 h-12 flex items-center justify-center rounded-xl';
                    node.innerHTML = DOMPurify.sanitize(`<i data-lucide="${platform.icon}" class="w-5 h-5"></i>`);
                    cluster.appendChild(node);
                    break; // 每行只匹配一個平台
                }
            }
        } catch (_e) {
            // URL 解析失敗，跳過此行
            console.warn('Invalid social URL:', url);
        }
    });

    // Initialize icons for dynamically added elements
    if (window.initIcons) window.initIcons();
}

function hideLoading() {
    const loading = document.getElementById('loading');
    loading.style.opacity = '0';
    setTimeout(() => {
        loading.style.visibility = 'hidden';
        loading.style.pointerEvents = 'none';
    }, 1000);
}

function initThree() {
    const isDesktop = window.matchMedia('(min-width: 1024px)').matches;
    if (!isDesktop) return;

    const canvas = document.getElementById('three-canvas');
    if (!canvas) return;

    canvas.style.display = 'block';

    scene = new THREE.Scene();
    scene.background = null; // 透明，暗色模式不出現淺灰

    camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(0, 5, 50);

    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    // Ground Grid (Perspective Horizon)
    const gridGeo = new THREE.PlaneGeometry(200, 200, 40, 40);
    const gridMat = new THREE.MeshBasicMaterial({
        color: 0x6868ac,
        wireframe: true,
        transparent: true,
        opacity: 0.1
    });
    grid = new THREE.Mesh(gridGeo, gridMat);
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = -15;
    scene.add(grid);

    // Particle Network System
    const particleCount = 120;
    const particles = [];
    const particleGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);
    
    // Create card-shaped particle clusters (3 flying cards)
    const cardCount = 3;
    const particlesPerCard = 20;
    
    for (let i = 0; i < particleCount; i++) {
        let x, y, z, vx, vy, vz, isCard = false;
        
        if (i < cardCount * particlesPerCard) {
            // Card particles - form rectangular clusters (vertical orientation)
            const cardIndex = Math.floor(i / particlesPerCard);
            const particleInCard = i % particlesPerCard;
            const cardOffset = cardIndex * 40 - 40;
            
            x = (particleInCard % 4 - 1.5) * 2 + cardOffset;
            y = Math.floor(particleInCard / 4) * 2.5 - 6;
            z = -80 + cardIndex * 30;
            vx = 0;
            vy = 0;
            vz = 0.15 + cardIndex * 0.05;
            isCard = true;
        } else {
            // Regular network particles
            x = (Math.random() - 0.5) * 100;
            y = Math.random() * 40 - 10;
            z = (Math.random() - 0.5) * 80 - 20;
            vx = (Math.random() - 0.5) * 0.01;
            vy = (Math.random() - 0.5) * 0.01;
            vz = (Math.random() - 0.5) * 0.005;
            isCard = false;
        }
        
        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = z;
        
        particles.push({ x, y, z, vx, vy, vz, isCard });
    }
    
    particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    
    const particleMat = new THREE.PointsMaterial({
        size: 0.5,
        color: 0x6868ac,
        transparent: true,
        opacity: 0.4,
        map: createCircleTexture(),
        alphaTest: 0.01,
        sizeAttenuation: true
    });
    
    mesh = new THREE.Points(particleGeo, particleMat);
    scene.add(mesh);

    // Connection lines
    const lineMat = new THREE.LineBasicMaterial({
        color: 0x6868ac,
        transparent: true,
        opacity: 0.25
    });
    
    const lineGeo = new THREE.BufferGeometry();
    const maxConnections = particleCount * 5;
    const linePositions = new Float32Array(maxConnections * 6);
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
    lineGeo.setDrawRange(0, 0);
    
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    scene.add(lines);

    handleResize();

    let animationId = null;
    let frameCount = 0;

    function animate() {
        animationId = requestAnimationFrame(animate);
        frameCount++;
        
        const positions = mesh.geometry.attributes.position.array;
        const linePositions = lines.geometry.attributes.position.array;
        let lineIndex = 0;
        const maxDistance = 15;
        
        // Update particle positions
        for (let i = 0; i < particleCount; i++) {
            const particle = particles[i];
            
            particle.x += particle.vx;
            particle.y += particle.vy;
            particle.z += particle.vz;
            
            if (particle.isCard) {
                if (particle.z > 50) {
                    particle.z = -80;
                }
            } else {
                if (Math.abs(particle.x) > 50) particle.vx *= -1;
                if (particle.y > 30 || particle.y < -10) particle.vy *= -1;
                if (particle.z > 20 || particle.z < -60) particle.vz *= -1;
            }
            
            // Mouse attraction (only for non-card particles)
            if (!particle.isCard && (mouseX !== 0 || mouseY !== 0)) {
                const dx = mouseX * 50 - particle.x;
                const dy = mouseY * 30 - particle.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                
                if (dist < 20) {
                    particle.vx += dx * 0.0001;
                    particle.vy += dy * 0.0001;
                }
            }
            
            positions[i * 3] = particle.x;
            positions[i * 3 + 1] = particle.y;
            positions[i * 3 + 2] = particle.z;
            
            // Create connections (every 2nd frame to reduce O(n²) cost)
            if (frameCount % 2 === 0) {
                for (let j = i + 1; j < particleCount; j++) {
                    const other = particles[j];
                    const dx = particle.x - other.x;
                    const dy = particle.y - other.y;
                    const dz = particle.z - other.z;
                    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
                    
                    if (distance < maxDistance && lineIndex < maxConnections * 6) {
                        linePositions[lineIndex++] = particle.x;
                        linePositions[lineIndex++] = particle.y;
                        linePositions[lineIndex++] = particle.z;
                        linePositions[lineIndex++] = other.x;
                        linePositions[lineIndex++] = other.y;
                        linePositions[lineIndex++] = other.z;
                    }
                }
            }
        }
        
        mesh.geometry.attributes.position.needsUpdate = true;
        if (frameCount % 2 === 0) {
            lines.geometry.attributes.position.needsUpdate = true;
            lines.geometry.setDrawRange(0, lineIndex / 3);
        }
        
        renderer.render(scene, camera);
    }

    animate();

    // Pause rAF when tab is hidden
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            if (animationId) { cancelAnimationFrame(animationId); animationId = null; }
        } else {
            if (!animationId) animate();
        }
    });
}

let mouseX = 0, mouseY = 0;
window.addEventListener('mousemove', (e) => {
    mouseX = (e.clientX / window.innerWidth) - 0.5;
    mouseY = -(e.clientY / window.innerHeight) + 0.5;
});

// Create circular particle texture
function createCircleTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    
    const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
    gradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.5)');
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 32, 32);
    
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
}

function handleResize() {
    if (!camera || !renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

window.addEventListener('resize', handleResize);

function generateVCard(cardData) {
    // vCard 值跳脫函數
    // 任何換行（\r\n、\r、\n）都轉成跳脫的 \n，其餘控制字元移除，
    // 避免欄位值另起一行注入額外的 vCard 屬性
    const escapeVCardValue = (value) => {
        if (!value) return '';
        return String(value)
            .replace(/\\/g, '\\\\')
            .replace(/;/g, '\\;')
            .replace(/,/g, '\\,')
            .replace(/\r\n|\r|\n/g, '\\n')
            // eslint-disable-next-line no-control-regex -- stripping control characters is the point
            .replace(/[\x00-\x1f\x7f]/g, '');
    };
    // 不做逗號跳脫的值（電話、Email）：只移除控制字元，保留撥號暫停符號 ","
    const stripVCardControls = (value) => String(value || '')
        // eslint-disable-next-line no-control-regex -- stripping control characters is the point
        .replace(/[\x00-\x1f\x7f]/g, '');

    // 嚴格語言取值：英文缺值不回退中文，避免語言污染（僅 vCard 內部使用，不影響外部 UI 渲染）
    const getLocalizedTextStrict = (value, language) => {
        if (typeof value === 'string') return value;
        if (typeof value === 'object' && value !== null) {
            // 若該語言 key 存在，輸出其對應值（含空字串）
            if (Object.prototype.hasOwnProperty.call(value, language)) {
                return value[language] ?? '';
            }
            // key 不存在（undefined）才 fallback
            if (language === 'en') return ''; // 英文缺值不回退
            return value.zh ?? '';
        }
        return '';
    };

    // 取得當前語言的資料（iOS 對 vCard 4.0 支援不完整，改用 3.0 單語言）
    let name = getLocalizedTextStrict(cardData.name, currentLanguage);
    const title = getLocalizedTextStrict(cardData.title, currentLanguage);
    const addr = getLocalizedTextStrict(cardData.address, currentLanguage);

    // 組織與部門（依名片的組織範本決定；英文 vCard 不以中文部門回退）
    const organization = getOrganizationText(cardData, currentLanguage);
    const departmentTranslated = getDepartmentText(cardData, currentLanguage, { strict: true });

    let vcard = 'BEGIN:VCARD\n';
    vcard += 'VERSION:3.0\n';
    vcard += 'CHARSET:UTF-8\n';

    // FN (Formatted Name) — vCard 3.0 必填，即使為空也要輸出
    if (!name) {
        name = getLocalizedTextStrict(cardData.name, 'zh') // 中文 fallback
            || cardData.email
            || '';
    }
    vcard += `FN:${escapeVCardValue(name)}\n`;

    // N (Structured Name)
    if (name) {
        let familyName, givenName;
        if (currentLanguage === 'en') {
            const parts = name.trim().split(/\s+/);
            if (parts.length >= 2) {
                familyName = parts[parts.length - 1]; // 英文慣例：最後一字為姓
                givenName = parts.slice(0, -1).join(' ');
            } else {
                familyName = '';
                givenName = name;
            }
        } else {
            familyName = name.charAt(0); // 中文：第一字為姓
            givenName = name.substring(1);
        }
        vcard += `N:${escapeVCardValue(familyName)};${escapeVCardValue(givenName)};;;\n`;
    }

    // TITLE
    if (title) {
        vcard += `TITLE:${escapeVCardValue(title)}\n`;
    }

    // ORG (組織;部門)
    if (organization && departmentTranslated) {
        vcard += `ORG:${escapeVCardValue(organization)};${escapeVCardValue(departmentTranslated)}\n`;
    } else if (organization) {
        vcard += `ORG:${escapeVCardValue(organization)}\n`;
    } else if (departmentTranslated) {
        vcard += `ORG:${escapeVCardValue(departmentTranslated)}\n`;
    }

    // ADR
    if (addr) {
        vcard += `ADR;TYPE=WORK:;;${escapeVCardValue(addr)};;;;\n`;
    }

    // EMAIL
    if (cardData.email) {
        vcard += `EMAIL;TYPE=WORK:${stripVCardControls(cardData.email)}\n`;
    }

    // TEL
    if (cardData.phone) {
        // 有分機時輸出可撥號格式：號碼後以 "," 暫停再撥分機（iOS / Android 皆支援）；
        // TEL 值不做逗號跳脫，否則暫停符號會失效
        const tel = cardData.phone_ext
            ? phoneDialString(cardData.phone, cardData.phone_ext)
            : cardData.phone;
        vcard += `TEL;TYPE=WORK:${stripVCardControls(tel)}\n`;
    }
    if (cardData.fax) {
        vcard += `TEL;TYPE=WORK,FAX:${stripVCardControls(cardData.fax)}\n`;
    }
    if (cardData.mobile) {
        vcard += `TEL;TYPE=CELL:${stripVCardControls(cardData.mobile)}\n`;
    }

    // URL - 組織／個人網站
    if (cardData.website && /^https?:\/\//i.test(cardData.website)) {
        vcard += `URL;TYPE=WORK:${escapeVCardValue(cardData.website)}\n`;
    }

    // PHOTO - 只支援公開可存取的 URL
    if (cardData.avatar_url || cardData.avatar) {
        let photoUrl = cardData.avatar_url || cardData.avatar;
        // 轉換 Google Drive 分享連結為直接圖片 URL
        const driveMatch = photoUrl.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([^/?&]+)/);
        if (driveMatch) {
            const fileId = driveMatch[1];
            // 使用 uc?export=view 格式，相容性更好
            photoUrl = `https://drive.google.com/uc?export=view&id=${fileId}`;
        }
        vcard += `PHOTO;VALUE=URL;TYPE=JPEG:${photoUrl}\n`;
    }

    // 社群連結 - 使用 URL;TYPE=PLATFORM 格式
    if (cardData.social_github) {
        vcard += `URL;TYPE=GITHUB:${escapeVCardValue(cardData.social_github)}\n`;
    }
    if (cardData.social_linkedin) {
        vcard += `URL;TYPE=LINKEDIN:${escapeVCardValue(cardData.social_linkedin)}\n`;
    }
    if (cardData.social_facebook) {
        vcard += `URL;TYPE=FACEBOOK:${escapeVCardValue(cardData.social_facebook)}\n`;
    }
    if (cardData.social_instagram) {
        vcard += `URL;TYPE=INSTAGRAM:${escapeVCardValue(cardData.social_instagram)}\n`;
    }
    if (cardData.social_twitter) {
        vcard += `URL;TYPE=TWITTER:${escapeVCardValue(cardData.social_twitter)}\n`;
    }
    if (cardData.social_youtube) {
        vcard += `URL;TYPE=YOUTUBE:${escapeVCardValue(cardData.social_youtube)}\n`;
    }

    // LINE - 使用 URL 處理函數轉換後再寫入
    if (cardData.social_line) {
        const lineUrl = getLineUrl(cardData.social_line);
        if (lineUrl) {
            vcard += `URL;TYPE=LINE:${escapeVCardValue(lineUrl)}\n`;
        }
    }

    // Signal - 使用 URL 處理函數轉換後再寫入
    if (cardData.social_signal) {
        const signalUrl = getSignalUrl(cardData.social_signal);
        if (signalUrl) {
            vcard += `URL;TYPE=SIGNAL:${escapeVCardValue(signalUrl)}\n`;
        }
    }

    // 統一編號：vCard 無對應欄位，放在 NOTE
    if (profileAllowsTaxId(cardData) && cardData.tax_id) {
        const taxLabel = currentLanguage === 'en' ? 'Tax ID' : '統一編號';
        vcard += `NOTE:${escapeVCardValue(`${taxLabel}: ${cardData.tax_id}`)}\n`;
    }

    vcard += 'END:VCARD';
    return vcard;
}

document.getElementById('lang-switch').addEventListener('click', () => {
    if (isFlipping) return;

    // Client-side language switch — flip card without page reload
    currentLanguage = currentLanguage === 'zh' ? 'en' : 'zh';

    // Update URL without reload (for bookmarking/sharing)
    const params = new URLSearchParams(window.location.search);
    params.set('lang', currentLanguage);
    history.replaceState(null, '', '?' + params.toString());

    // Update HTML lang attribute
    document.documentElement.lang = currentLanguage === 'zh' ? 'zh-TW' : 'en';

    // Flip card to matching face (with debounce)
    const card = document.getElementById('card');
    if (card) {
        isFlipping = true;
        if (currentLanguage === 'en') {
            card.classList.add('is-flipped');
        } else {
            card.classList.remove('is-flipped');
        }

        // C1: 語言按鈕切換後，同步 inert
        const front = document.querySelector('.card-front');
        const back = document.querySelector('.card-back');
        if (front && back) {
            front.inert = (currentLanguage === 'en');
            back.inert = (currentLanguage !== 'en');
            front.setAttribute('aria-hidden', String(currentLanguage === 'en'));
            back.setAttribute('aria-hidden', String(currentLanguage !== 'en'));
        }

        const duration = window.innerWidth >= 1024 ? 800 : 1200;
        setTimeout(() => { isFlipping = false; }, duration);
    }

    // Update UI texts
    document.getElementById('lang-switch').textContent = currentLanguage === 'zh' ? 'EN' : '繁中';
    updateButtonTexts();
});

// vCard 下載
document.getElementById('save-vcard').addEventListener('click', () => {
    if (currentCardData) {
        const vcard = generateVCard(currentCardData);

        // 根據當前語言狀態決定檔名
        const name = typeof currentCardData.name === 'object'
            ? (currentLanguage === 'zh' ? (currentCardData.name.zh || currentCardData.name.en) : (currentCardData.name.en || currentCardData.name.zh))
            : currentCardData.name;
        const filename = `${name || 'contact'}.vcf`;

        // Blob URL 下載（相容 CSP default-src 'self'，現代瀏覽器通用）
        const blob = new Blob([vcard], { type: 'text/vcard;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showNotification('vCard 已下載', 'success');
    } else {
        showError(currentLanguage === 'zh' ? '無法下載 vCard，請重新載入頁面' : 'Failed to download vCard, please reload the page');
    }
});

// QR Code 生成函數
async function generateQRCode(targetId) {
    const params = new URLSearchParams(window.location.search);
    const uuid = params.get('uuid');
    const qrContainer = document.getElementById(targetId);

    if (!qrContainer) return;

    qrContainer.innerHTML = '';
    const cardUrl = `${window.location.origin}/card-display?uuid=${uuid}`;

    try {
        validateQRInput(cardUrl);

        // Wait for QrCreator library to load
        const qrCreatorReady = await waitForQrCreator(2);

        if (!qrCreatorReady || typeof window.QrCreator === 'undefined') {
            // Show bilingual error message
            const errorMsg = currentLanguage === 'zh'
                ? 'QR Code 功能載入中，請稍後再試'
                : 'QR Code loading, please try again';
            qrContainer.innerHTML = `<div style="padding: 16px; text-align: center; color: #666;">${errorMsg}</div>`;
            return;
        }

        const canvas = document.createElement('canvas');
        qrContainer.appendChild(canvas);

        window.QrCreator.render({
            text: cardUrl,
            radius: 0,
            ecLevel: 'H',
            fill: '#000000',
            background: '#ffffff',
            size: 240
        }, canvas);
    } catch (error) {
        console.error('QR Code generation failed:', error);
        showError(currentLanguage === 'zh' ? '無法生成 QR Code' : 'Failed to generate QR Code');
    }
}

// 手機版 QR Code modal
document.getElementById('open-qr').addEventListener('click', () => {
    // Show modal immediately (decouple from QR generation)
    document.getElementById('qr-modal').classList.remove('hidden');

    // X1: 焦點移入 modal、背景 inert
    const mainContainer = document.getElementById('main-container');
    if (mainContainer) mainContainer.inert = true;
    requestAnimationFrame(() => {
        const closeBtn = document.getElementById('close-qr');
        if (closeBtn) closeBtn.focus();
    });

    // Generate QR Code asynchronously
    window.safeIdle(() => {
        generateQRCode('qrcode-target');
    });
});

document.getElementById('close-qr').addEventListener('click', () => {
    document.getElementById('qr-modal').classList.add('hidden');

    // X1: 焦點歸還觸發者、解除 inert
    const mainContainer = document.getElementById('main-container');
    if (mainContainer) mainContainer.inert = false;
    const openBtn = document.getElementById('open-qr');
    if (openBtn) openBtn.focus();
});

// QR modal: Escape key close
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        const modal = document.getElementById('qr-modal');
        if (modal && !modal.classList.contains('hidden')) {
            modal.classList.add('hidden');
            // X1: 焦點歸還觸發者、解除 inert
            const mainContainer = document.getElementById('main-container');
            if (mainContainer) mainContainer.inert = false;
            const openBtn = document.getElementById('open-qr');
            if (openBtn) openBtn.focus();
        }
    }
});

function initLoadingIcon() {
    const icons = ['contact', 'user-circle'];
    const randomIcon = icons[Math.floor(Math.random() * icons.length)];
    const iconContainer = document.getElementById('loading-icon');
    if (iconContainer) {
        iconContainer.innerHTML = DOMPurify.sanitize(`<i data-lucide="${randomIcon}" class="w-10 h-10 animate-pulse" aria-hidden="true"></i>`);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initApp());
} else {
    initApp();
}

// ========================================
// 3D Card Flip - Bilingual Support
// ========================================

// 翻轉控制（防抖）
let isFlipping = false;
window.toggleFlip = function(event) {
    // 排除可互動元素的點擊
    if (event && event.target) {
        const isInteractive = event.target.closest('a, button, input, select, textarea, [role="button"]');
        if (isInteractive && isInteractive.id !== 'card') {
            return;
        }
    }

    if (isFlipping) return;
    isFlipping = true;
    const card = document.getElementById('card');
    if (card) {
        card.classList.toggle('is-flipped');

        // C1: 同步 inert/aria-hidden 至對應面
        const front = document.querySelector('.card-front');
        const back = document.querySelector('.card-back');
        const flipped = card.classList.contains('is-flipped');
        if (front && back) {
            front.inert = flipped;
            back.inert = !flipped;
            front.setAttribute('aria-hidden', String(flipped));
            back.setAttribute('aria-hidden', String(!flipped));
        }

        const duration = window.innerWidth >= 1024 ? 800 : 1200;
        setTimeout(() => { isFlipping = false; }, duration);
    }
};

// ========================================
// 桌面版 3D 視差效果
// ========================================
function initDesktopParallax() {
    if (window.innerWidth < 1024) return; // 僅桌面版
    // X3: reduced-motion gate
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const cardPerspective = document.querySelector('.card-perspective');
    const cardInner = document.querySelector('.card-inner');
    if (!cardPerspective || !cardInner) return;

    let ticking = false;
    let currentRotation = { x: 0, y: 0 };

    cardPerspective.addEventListener('mousemove', (e) => {
        if (ticking) return;

        requestAnimationFrame(() => {
            const rect = cardPerspective.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width - 0.5;
            const y = (e.clientY - rect.top) / rect.height - 0.5;

            currentRotation = { x: -y * 10, y: x * 10 };
            applyCardTransform();
            ticking = false;
        });
        ticking = true;
    });

    cardPerspective.addEventListener('mouseleave', () => {
        if (ticking) return;

        requestAnimationFrame(() => {
            cardInner.style.transition = 'transform 0.1s ease';
            currentRotation = { x: 0, y: 0 };
            applyCardTransform();
            ticking = false;
        });
        ticking = true;
    });

    // Clean up inline transition after reset animation completes
    cardInner.addEventListener('transitionend', () => {
        cardInner.style.transition = '';
    });

    function applyCardTransform() {
        // 使用 CSS 變數，避免直接操作 transform
        cardInner.style.setProperty('--rotate-x', `${currentRotation.x}deg`);
        cardInner.style.setProperty('--rotate-y', `${currentRotation.y}deg`);
    }
}

// 動態高度匹配 (ResizeObserver for efficient layout tracking)
function matchCardHeight() {
    const front = document.querySelector('.card-front');
    const back = document.querySelector('.card-back');
    const card = document.getElementById('card');
    
    if (!front || !back || !card) return;
    
    const maxHeight = Math.max(front.scrollHeight, back.scrollHeight, 600);
    card.style.height = `${maxHeight}px`;
}

// Use ResizeObserver instead of resize event for card height
(function initCardHeightObserver() {
    const front = document.querySelector('.card-front');
    const back = document.querySelector('.card-back');
    if (!front || !back || typeof ResizeObserver === 'undefined') {
        // Fallback for old browsers
        window.addEventListener('resize', matchCardHeight);
        return;
    }
    const ro = new ResizeObserver(() => { requestAnimationFrame(matchCardHeight); });
    ro.observe(front);
    ro.observe(back);
})();

// 浮動提示自動隱藏
function initHintBadge() {
    const hintBadge = document.getElementById('hint-badge');
    const hintSeen = sessionStorage.getItem('hint-seen');
    
    if (!hintSeen && hintBadge) {
        setTimeout(() => {
            hintBadge.style.opacity = '0';
            setTimeout(() => {
                hintBadge.style.display = 'none';
                sessionStorage.setItem('hint-seen', 'true');
            }, 300);
        }, 3000);
    } else if (hintSeen && hintBadge) {
        hintBadge.style.display = 'none';
    }
}

// ========================================
// 物理互動效果（桌面版）
// ========================================
function initCardPhysics() {
    if (window.innerWidth < 1024) return;
    // X3: reduced-motion gate
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const cardPerspective = document.querySelector('.card-perspective');
    if (!cardPerspective) return;

    // Click Bounce：點擊名片時觸發彈跳動畫（與翻轉同時觸發）
    cardPerspective.addEventListener('click', (e) => {
        // 排除社群連結、輸入欄等可互動子元素（不排除 #card 本身）
        const interactive = e.target.closest('a, button, input');
        if (interactive) return;

        cardPerspective.classList.remove('is-bouncing');
        // 強制 reflow，才能重新觸發同一個 animation
        void cardPerspective.offsetWidth;
        cardPerspective.classList.add('is-bouncing');
    });

    // Bounce 動畫結束後移除 class，恢復浮動
    cardPerspective.addEventListener('animationend', (e) => {
        if (e.animationName === 'cardBounce') {
            cardPerspective.classList.remove('is-bouncing');
        }
    });
}

// 初始化
setTimeout(() => {
    matchCardHeight();
    initHintBadge();
    initDesktopParallax();
    initCardPhysics();
}, 100);
