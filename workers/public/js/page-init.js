import { APP_VERSION } from './config.js';
import { initParticles } from './modules/particles.js';

function initPageVersion() {
  const app = document.getElementById('app-version');
  const footer = document.getElementById('footer-version');
  if (app) app.textContent = `v${APP_VERSION}`;
  if (footer) footer.textContent = `DB-Card v${APP_VERSION} | Apache License 2.0`;
  window.APP_VERSION = APP_VERSION;
}
const i18nTexts = {
            // System Status
            'system-status': {
                'zh': '系統運行中',
                'en': 'System Operational'
            },
            // Hero Section
            'hero-title': {
                'zh': '數位名片系統',
                'en': 'Digital Business Card System'
            },
            'hero-subtitle': {
                'zh': '安全預設 NFC 數位名片系統',
                'en': 'Secure-by-default NFC digital business card system'
            },
            'loading': {
                'zh': '載入中...',
                'en': 'Loading...'
            },
            // Portal Cards
            'user-portal-title': {
                'zh': '使用者入口',
                'en': 'User Portal'
            },
            'user-portal-desc': {
                'zh': '管理個人數位名片、收到的名片（多模態 AI）',
                'en': 'Manage your digital cards and received cards (Multimodal AI)'
            },
            'user-portal-btn': {
                'zh': '前往入口',
                'en': 'Go to Portal'
            },
            'admin-portal-title': {
                'zh': '管理後台',
                'en': 'Admin Dashboard'
            },
            'admin-portal-desc': {
                'zh': '完整 CRUD 操作與安全監控儀表板',
                'en': 'Full CRUD operations and security monitoring dashboard'
            },
            'admin-portal-btn': {
                'zh': '管理系統',
                'en': 'Manage System'
            },
            // NFC Card
            'nfc-card-title': {
                'zh': 'NFC 卡片選購',
                'en': 'NFC Card Selection'
            },
            'nfc-card-desc': {
                'zh': '如何選擇正確規格的 NFC 卡片',
                'en': 'How to choose the right NFC card specification'
            },
            'nfc-recommended-chip': {
                'zh': '✓ 推薦晶片',
                'en': '✓ Recommended Chips'
            },
            'nfc-memory-requirement': {
                'zh': '✓ 記憶體需求',
                'en': '✓ Memory Requirements'
            },
            'nfc-memory-detail': {
                'zh': '最少 144 bytes（NTAG213 即可）',
                'en': 'Minimum 144 bytes (NTAG213 is sufficient)'
            },
            'nfc-purchase-channel': {
                'zh': '✓ 購買管道',
                'en': '✓ Purchase Channels'
            },
            'nfc-purchase-detail': {
                'zh': '電商平台搜尋「NTAG213 白卡」',
                'en': 'Search "NTAG213 blank card" on e-commerce platforms'
            },
            'nfc-write-tool': {
                'zh': '✓ 寫入工具',
                'en': '✓ Writing Tools'
            },
            // Use Cases
            'use-cases-title': {
                'zh': '功能一覽',
                'en': 'What It Does'
            },
            // How to Use
            'how-to-use-title': {
                'zh': '如何使用',
                'en': 'How to Use'
            },
            'step-1-label': {
                'zh': '步驟 1',
                'en': 'Step 1'
            },
            'step-1-title': {
                'zh': '碰觸 NFC 或掃描 QR Code',
                'en': 'Tap NFC or scan a QR code'
            },
            'step-1-desc': {
                'zh': '手機靠近卡片或掃描 QR Code，自動開啟數位名片',
                'en': 'Tap the card or scan a QR code to open the digital card'
            },
            'step-2-label': {
                'zh': '步驟 2',
                'en': 'Step 2'
            },
            'step-2-title': {
                'zh': '確認名片資訊',
                'en': 'Review card details'
            },
            'step-2-desc': {
                'zh': '檢視姓名、職稱與聯絡方式',
                'en': 'Review name, title, and contact details'
            },
            'step-3-label': {
                'zh': '步驟 3',
                'en': 'Step 3'
            },
            'step-3-title': {
                'zh': '下載 vCard',
                'en': 'Download vCard'
            },
            'step-3-desc': {
                'zh': '一鍵加入手機通訊錄',
                'en': 'One-click add to phone contacts'
            },
            // Features
            'features-title': {
                'zh': '核心特色',
                'en': 'Core Features'
            },
            'feature-privacy-title': {
                'zh': '隱私優先設計',
                'en': 'Privacy-First Design'
            },
            'feature-privacy-1': {
                'zh': '資料加密儲存於雲端資料庫',
                'en': 'Data encrypted and stored in cloud database'
            },
            'feature-privacy-2': {
                'zh': 'NFC 卡片僅含 UUID，無個資外洩風險',
                'en': 'NFC card contains only UUID, no personal data leakage risk'
            },
            'feature-privacy-3': {
                'zh': 'IP 地址自動匿名化（審計日誌）',
                'en': 'IP addresses automatically anonymized (audit logs)'
            },
            'feature-privacy-4': {
                'zh': 'GDPR 合規（100% 符合 Article 7, 12, 13, 15, 20, 30）',
                'en': 'GDPR compliant (Articles 7, 12, 13, 15, 20, and 30)'
            },
            'feature-consent-title': {
                'zh': '個資同意管理',
                'en': 'Personal Data Consent Management'
            },
            'feature-consent-1': {
                'zh': '分層揭露（摘要 + 完整條款）',
                'en': 'Layered disclosure (summary and full terms)'
            },
            'feature-consent-2': {
                'zh': '可撤回同意（30 天緩衝期）',
                'en': 'Withdrawable consent (30-day grace period)'
            },
            'feature-consent-3': {
                'zh': '資料可攜權（JSON 格式匯出）',
                'en': 'Data portability (JSON export)'
            },
            'feature-consent-4': {
                'zh': '完整審計追蹤（同意歷史記錄）',
                'en': 'Full audit trail (consent history)'
            },
            'feature-received-cards-title': {
                'zh': '收到的名片管理',
                'en': 'Received Cards Management'
            },
            'feature-received-cards-1': {
                'zh': '多模態 AI 自動辨識名片資訊',
                'en': 'Multimodal AI automatic recognition'
            },
            'feature-received-cards-2': {
                'zh': '智慧圖片壓縮（80% 上傳時間減少）',
                'en': 'Smart image compression (80% faster upload)'
            },
            'feature-received-cards-3': {
                'zh': '冪等上傳機制，防止重複提交',
                'en': 'Idempotent upload, prevent duplicates'
            },
            'feature-received-cards-4': {
                'zh': 'MCP 介面：AI Agent 可透過標準協議存取',
                'en': 'MCP interface: AI agents can connect through a standard protocol'
            },
            'feature-mcp-title': {
                'zh': 'MCP AI Agent 介面',
                'en': 'MCP AI Agent Interface'
            },
            'feature-mcp-1': {
                'zh': 'Model Context Protocol 2026-07-28 Stateless',
                'en': 'Model Context Protocol 2026-07-28 Stateless'
            },
            'feature-mcp-2': {
                'zh': 'OAuth 2.1 + PKCE 認證，委託 Google OIDC',
                'en': 'OAuth 2.1 + PKCE authentication with Google OIDC'
            },
            'feature-mcp-3': {
                'zh': '7 個 Tools：查詢、搜尋、建立、更新、刪除、匯出',
                'en': '7 tools: query, search, create, update, delete, and export'
            },
            'feature-mcp-4': {
                'zh': '結構化搜尋，不依賴伺服端 LLM',
                'en': 'Structured search without a server-side LLM'
            },
            'mcp-setup-title': {
                'zh': 'MCP AI Agent 設定',
                'en': 'Set Up an MCP AI Agent'
            },
            'mcp-setup-intro': {
                'zh': '將 DB-Card 連接到支援 MCP 的 AI 助手，讓 AI 直接查詢、管理你收到的名片。',
                'en': 'Connect DB-Card to an MCP-compatible AI assistant to query and manage received cards.'
            },
            'mcp-claude-step1': {
                'zh': 'Settings → Connectors → Add custom connector',
                'en': 'Settings → Connectors → Add custom connector'
            },
            'mcp-claude-step2': {
                'zh': '貼上 Server URL：',
                'en': 'Paste the server URL:'
            },
            'mcp-claude-step3': {
                'zh': '首次使用時會開啟 Google 登入授權',
                'en': 'Sign in with Google when prompted on first use'
            },
            'mcp-claude-step4': {
                'zh': '完成！可以直接對 Claude 說「列出我收到的名片」',
                'en': 'Done! Ask Claude, “List my received cards.”'
            },
            'mcp-json-title': {
                'zh': 'JSON 設定檔（進階）',
                'en': 'JSON Configuration (Advanced)'
            },
            'mcp-json-desc': {
                'zh': '或直接編輯 Claude Desktop 設定檔：',
                'en': 'Or edit the Claude Desktop configuration file:'
            },
            'mcp-setup-note': {
                'zh': '首次連線時，MCP client 會自動完成 OAuth 2.1 認證流程（Client ID Metadata Documents 或 Dynamic Client Registration + PKCE）。支援 MCP 2026-07-28 Stateless Protocol，向後相容舊版 client。僅限已授權的 Google 帳號可存取。',
                'en': 'On first connection, the MCP client completes OAuth 2.1 authentication (Client ID Metadata Documents or Dynamic Client Registration + PKCE). Supports the MCP 2026-07-28 Stateless Protocol and remains backward-compatible with older clients. Access is limited to authorized Google accounts.'
            },
            'feature-encryption-title': {
                'zh': '信封加密技術',
                'en': 'Envelope Encryption'
            },
            'feature-encryption-1': {
                'zh': '每張名片獨立 DEK（Data Encryption Key）',
                'en': 'Each card has independent DEK (Data Encryption Key)'
            },
            'feature-encryption-2': {
                'zh': 'KEK（Key Encryption Key）定期輪換',
                'en': 'KEK (Key Encryption Key) rotated regularly'
            },
            'feature-encryption-3': {
                'zh': '符合安全標準',
                'en': 'Compliant with security standards'
            },
            'feature-session-title': {
                'zh': '授權會話機制',
                'en': 'Authorized Session Mechanism'
            },
            'feature-session-1': {
                'zh': '24 小時 TTL，可隨時撤銷',
                'en': '24-hour TTL, revocable anytime'
            },
            'feature-session-2': {
                'zh': '同時讀取數限制，防止濫用',
                'en': 'Concurrent read limit to prevent abuse'
            },
            'feature-session-3': {
                'zh': 'NFC 重新觸碰即可撤銷上一個會話',
                'en': 'Re-tap NFC to revoke previous session'
            },
            'feature-qr-title': {
                'zh': 'QR 快速捷徑',
                'en': 'QR Quick Shortcut'
            },
            'feature-qr-1': {
                'zh': '加到主畫面，一鍵顯示 QR Code',
                'en': 'Add to home screen, one-tap to show QR Code'
            },
            'feature-qr-2': {
                'zh': '支援多張名片，類型清楚區分',
                'en': 'Support multiple cards, clearly categorized'
            },
            'feature-qr-3': {
                'zh': 'iOS / Android 完美支援',
                'en': 'Perfect support for iOS / Android'
            },
            'feature-design-title': {
                'zh': '現代化設計體驗',
                'en': 'Modern Design Experience'
            },
            'feature-design-1': {
                'zh': '清楚易讀的介面與實線分隔',
                'en': 'Clear typography and solid dividers'
            },
            'feature-design-2': {
                'zh': '適用手機與桌面裝置的響應式版面',
                'en': 'Responsive layout for mobile and desktop'
            },
            'feature-design-3': {
                'zh': '以清楚的資訊層級呈現功能',
                'en': 'Clear information hierarchy'
            },
            'feature-revoke-title': {
                'zh': '可隨時撤銷存取',
                'en': 'Revocable Access Anytime'
            },
            'feature-revoke-1': {
                'zh': '使用者自助撤銷（User Portal）',
                'en': 'User self-service revocation (User Portal)'
            },
            'feature-revoke-2': {
                'zh': '管理員緊急撤銷（Admin Dashboard）',
                'en': 'Admin emergency revocation (Admin Dashboard)'
            },
            'feature-revoke-3': {
                'zh': '撤銷後所有會話立即失效',
                'en': 'All sessions invalidated immediately after revocation'
            },
            // Security Scan
            'security-scan-title': {
                'zh': '安全掃描結果',
                'en': 'Security Scan Results'
            },
            'security-scan-intro': {
                'zh': '已通過四項安全驗證（2026-05-24）',
                'en': 'Verified by four security checks (2026-05-24)'
            },
            'security-zap-desc': {
                'zh': 'Web 應用程式安全掃描',
                'en': 'Web application security scanning'
            },
            'security-npm-desc': {
                'zh': 'Node.js 依賴安全掃描',
                'en': 'Node.js dependency security scanning'
            },
            'security-osv-desc': {
                'zh': '多語言依賴安全掃描',
                'en': 'Multi-language dependency security scanning'
            },
            'security-improvements': {
                'zh': '最新安全改進 (2026-05-23)',
                'en': 'Latest security improvements (2026-05-23)'
            },
            'csp-directives': {
                'zh': 'Nonce-based CSP',
                'en': 'Nonce-based CSP'
            },
            'sri-protection': {
                'zh': 'Detector-Validator 審計通過',
                'en': 'Detector-Validator audit passed'
            },
            'scan-reports': {
                'zh': '掃描報告',
                'en': 'Scan Reports'
            },
            'roles-title': {'zh':'選擇你的工作區','en':'Choose your workspace'},
    'system-status-checking': {'zh':'檢查連線…','en':'Checking connection…'},
    'system-status-unknown': {'zh':'狀態暫時無法確認','en':'Status unavailable'},
}
function detectLanguage() {
  return (navigator.language || navigator.userLanguage || 'zh-TW').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}
let currentLanguage = 'zh';
function updateLanguage(lang) {
  currentLanguage = lang;
  document.documentElement.lang = lang === 'zh' ? 'zh-TW' : 'en';
  document.querySelectorAll('[data-i18n]').forEach(el => {
    if (el.children.length) return;
    const value = i18nTexts[el.dataset.i18n]?.[lang];
    if (value !== undefined) el.textContent = value;
  });
  const toggle = document.getElementById('lang-toggle');
  if (toggle) {
    toggle.textContent = lang === 'zh' ? 'EN' : '中';
    toggle.setAttribute('aria-label', lang === 'zh' ? 'Switch language to English' : '切換語言為中文');
  }
}
function initPageUI() {
  if (window.initIcons) window.initIcons();
  if (document.documentElement.dataset.page !== 'index') initParticles();
  const toggle = document.getElementById('lang-toggle');
  if (toggle) toggle.addEventListener('click', () => updateLanguage(currentLanguage === 'zh' ? 'en' : 'zh'));
  updateLanguage(detectLanguage());
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { initPageVersion(); initPageUI(); });
} else { initPageVersion(); initPageUI(); }
