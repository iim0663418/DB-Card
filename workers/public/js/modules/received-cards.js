// Received Cards Module
// AI-First Card Capture Feature

import { FeatureAPI } from './feature-api.js';
import { SearchOrchestrator } from './search-orchestrator.js';
import { showToast, API_BASE } from './core.js';

// ==================== Mobile Upload Optimization ====================

/**
 * Generate idempotency key for upload deduplication
 */
function generateIdempotencyKey() {
  return `${Date.now()}_${crypto.randomUUID()}`;
}

/**
 * Read file magic bytes for format detection
 */
async function readMagicBytes(file, length = 12) {
  const slice = file.slice(0, length);
  const buffer = await slice.arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Check if file is HEIC format (extension + MIME + magic bytes)
 */
async function isHEIC(file) {
  const fileName = file.name.toLowerCase();
  
  // Check extension
  if (fileName.endsWith('.heic') || fileName.endsWith('.heif')) {
    return true;
  }
  
  // Check MIME type
  if (file.type === 'image/heic' || file.type === 'image/heif') {
    return true;
  }
  
  // Check magic bytes
  const magicBytes = await readMagicBytes(file, 12);
  return isHEICMagicBytes(magicBytes);
}

/**
 * Detect HEIC magic bytes (ftyp heic/mif1/msf1/hevc)
 */
function isHEICMagicBytes(bytes) {
  if (bytes.length < 12) return false;
  
  // Check "ftyp" (66 74 79 70)
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && 
      bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    return ['heic', 'mif1', 'msf1', 'hevc'].includes(brand);
  }
  
  return false;
}

/**
 * Show HEIC error message with iPhone settings guide
 */
function showHEICError() {
  const lang = document.documentElement.lang || 'zh';
  
  const messages = {
    zh: `❌ 不支援 HEIC 格式

📱 iPhone 用戶請依以下步驟設定（30 秒完成）：
1. 開啟「設定」App
2. 點選「相機」
3. 點選「格式」
4. 選擇「最相容」（而非「高效率」）

✅ 設定後拍攝的照片將自動儲存為 JPG 格式`,
    
    en: `❌ HEIC format not supported

📱 iPhone users: Change camera settings (30 seconds):
1. Open "Settings" app
2. Tap "Camera"
3. Tap "Formats"
4. Select "Most Compatible" (not "High Efficiency")

✅ Photos will be saved as JPG automatically`
  };
  
  const message = messages[lang] || messages.zh;
  
  if (typeof showToast === 'function') {
    showToast(message, 'error', 10000);
  } else {
    alert(message);
  }
}

/**
 * Compress image with cancellation support
 */
async function compressImageWithCancellation(file, signal) {
  // Safari/iOS compatibility: disable Web Worker, use main thread
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
  
  const compressionPromise = imageCompression(file, {
    maxSizeMB: 1,
    maxWidthOrHeight: 1920,
    useWebWorker: !isSafari,  // Disable for Safari
    fileType: 'image/jpeg',
    initialQuality: 0.8  // Better compatibility
  });
  
  if (!signal) {
    return await compressionPromise;
  }
  
  // Simulate cancellation with Promise.race
  const abortPromise = new Promise((_, reject) => {
    signal.addEventListener('abort', () => {
      reject(new Error('Compression cancelled'));
    });
  });
  
  return await Promise.race([compressionPromise, abortPromise]);
}

/**
 * File to Base64 conversion
 */
async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Upload with exponential backoff retry
 */
async function uploadWithRetry(file, thumbnail, signal, maxRetries = 3) {
  const idempotencyKey = generateIdempotencyKey();
  const csrfToken = sessionStorage.getItem('csrfToken');
  
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const imageBase64 = await fileToBase64(file);
      const thumbnailBase64 = thumbnail ? await fileToBase64(thumbnail) : null;
      
      const response = await fetch(`${API_BASE}/api/user/received-cards/upload`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': idempotencyKey,
          ...(csrfToken && { 'X-CSRF-Token': csrfToken })
        },
        body: JSON.stringify({
          image_base64: imageBase64,
          thumbnail_base64: thumbnailBase64,
          filename: file.name
        }),
        signal
      });
      
      if (!response.ok) {
        const error = new Error(`Upload failed: ${response.status}`);
        error.status = response.status;
        throw error;
      }
      
      return await response.json();
      
    } catch (error) {
      // Don't retry if cancelled
      if (error.name === 'AbortError' || signal?.aborted) {
        throw error;
      }
      
      // Check if retryable
      const isNetworkError = !error.status;
      const isServerError = error.status >= 500;
      const isRateLimit = error.status === 429;
      const isRetryable = isNetworkError || isServerError || isRateLimit;
      
      if (!isRetryable || attempt === maxRetries) {
        throw error;
      }
      
      // Exponential backoff with jitter
      const baseDelay = 1000 * Math.pow(2, attempt);
      const jitter = Math.random() * 1000;
      const delay = Math.min(baseDelay + jitter, 10000);
      
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

// ==================== Thumbnail Generator ====================
async function generateThumbnailClient(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();

    reader.onload = (e) => {
      img.src = e.target.result;
    };

    img.onload = () => {
      // Calculate thumbnail size (300x200 max, keep aspect ratio)
      const maxWidth = 300;
      const maxHeight = 200;
      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxWidth) {
          height = (height * maxWidth) / width;
          width = maxWidth;
        }
      } else {
        if (height > maxHeight) {
          width = (width * maxHeight) / height;
          height = maxHeight;
        }
      }

      // Create canvas and draw thumbnail
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      // Convert to JPEG blob (Safari compatible)
      // Note: WebP not supported in Safari canvas.toBlob()
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Failed to generate thumbnail'));
            return;
          }

          // Check size, reduce quality if needed
          if (blob.size > 20 * 1024) {
            canvas.toBlob(
              (reducedBlob) => {
                resolve(reducedBlob || blob);
              },
              'image/jpeg',
              0.6
            );
          } else {
            resolve(blob);
          }
        },
        'image/jpeg',
        0.8
      );
    };

    img.onerror = () => reject(new Error('Failed to load image'));
    reader.onerror = () => reject(new Error('Failed to read file'));

    reader.readAsDataURL(file);
  });
}

// ==================== API Helper ====================
const ReceivedCardsAPI = {
  async call(endpoint, options = {}) {
    return await FeatureAPI.call(endpoint, options, 'api');
  },

  async uploadImage(file, signal) {
    try {
      // 1. HEIC detection and blocking
      if (await isHEIC(file)) {
        showHEICError();
        throw new Error('HEIC format not supported');
      }

      // 2. Check cancellation before compression
      if (signal?.aborted) {
        throw new Error('Upload cancelled');
      }

      // 3. Compress image (cancellable)
      const compressedFile = await compressImageWithCancellation(file, signal);

      // 4. Generate thumbnail (parallel with upload preparation)
      const thumbnail = await generateThumbnailClient(compressedFile);

      // 5. Check cancellation after compression
      if (signal?.aborted) {
        throw new Error('Upload cancelled');
      }

      // 6. Upload with retry (idempotent)
      const result = await uploadWithRetry(compressedFile, thumbnail, signal);

      // Handle response format: { success: true, data: { upload_id, ... } }
      const uploadData = result.data || result;
      if (!uploadData || !uploadData.upload_id) {
        throw new Error('Upload failed: Invalid response from server');
      }

      return uploadData;

    } catch (error) {
      console.error('[Upload] Failed:', error);
      
      // Handle cancellation gracefully
      if (error.message === 'Upload cancelled' || error.message === 'Compression cancelled') {
        if (typeof showToast === 'function') {
          showToast('上傳已取消', 'info');
        }
      } else if (typeof showToast === 'function') {
        showToast(`上傳失敗：${error.message}`, 'error');
      }
      
      throw error;
    }
  },

  async unifiedExtract(uploadId, signal) {
    return await this.call('/api/user/received-cards/unified-extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upload_id: uploadId }),
      signal,
      timeoutMs: 360000  // 6 minutes for Gemini API + Google Search (server total budget: 320s)
    });
  },

  async enrichCard(uploadId, ocrData, signal) {
    return await this.call('/api/user/received-cards/enrich', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        upload_id: uploadId,
        organization: ocrData.organization,
        full_name: ocrData.full_name,
        title: ocrData.title
      }),
      signal
    });
  },

  async saveCard(data) {
    return await this.call('/api/user/received-cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
  },

  async loadCards(limit = 50, cursor = null) {
    let url = '/api/user/received-cards?limit=' + limit;
    if (cursor) url += '&cursor=' + encodeURIComponent(cursor);
    return await this.call(url);
  },

  async searchCards(query, page = 1, limit = 20, signal = null) {
    const params = new URLSearchParams({ q: query, page: page.toString(), limit: limit.toString() });
    return await this.call(`/api/user/received-cards/search?${params}`, { signal });
  },

  async updateCard(uuid, data) {
    return await this.call(`/api/user/received-cards/${uuid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
  },

  async deleteCard(uuid) {
    return await this.call(`/api/user/received-cards/${uuid}`, {
      method: 'DELETE'
    });
  }
};

// ==================== State Machine ====================
const SOCIAL_FIELDS = [
  ['linkedin', 'LinkedIn', 'https://linkedin.com/in/...'],
  ['line', 'LINE', 'LINE ID / URL'],
  ['facebook', 'Facebook', 'https://facebook.com/...'],
  ['instagram', 'Instagram', 'https://instagram.com/...'],
  ['twitter', 'X / Twitter', 'https://x.com/...'],
  ['youtube', 'YouTube', 'https://youtube.com/@...'],
  ['github', 'GitHub', 'https://github.com/...'],
  ['signal', 'Signal', '+886912345678']
];

function parseSocialLinks(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch (_e) { return {}; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function renderSocialInputs(containerId, idPrefix, links) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const current = parseSocialLinks(links);
  container.textContent = '';
  for (const [key, label, placeholder] of SOCIAL_FIELDS) {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = `${idPrefix}-${key}`;
    input.placeholder = `${label}: ${placeholder}`;
    input.setAttribute('aria-label', label);
    input.value = typeof current[key] === 'string' ? current[key] : '';
    input.className = 'w-full px-4 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:border-[var(--moda-accent)] transition-colors';
    container.appendChild(input);
  }
}

function readSocialInputs(idPrefix) {
  const out = {};
  for (const [key] of SOCIAL_FIELDS) {
    const el = document.getElementById(`${idPrefix}-${key}`);
    const v = el ? el.value.trim() : '';
    if (v) out[key] = v;
  }
  return out;
}

const CardUploadStateMachine = {
  SOCIAL_FIELDS, parseSocialLinks, renderSocialInputs, readSocialInputs,
  state: 'idle',
  currentData: null,
  currentUploadId: null,
  currentFile: null,
  abortController: null,
  skipAITimer: null,

  setState(newState, data = null) {
    this.state = newState;
    if (data) {
      this.currentData = { ...this.currentData, ...data };
    }
    this.updateUI();
  },

  updateUI() {
    const states = {
      idle: { show: ['upload-area'], hide: ['ai-processing', 'preview-modal', 'error-message'] },
      uploading: { show: ['ai-processing'], hide: ['upload-area', 'preview-modal', 'error-message'], step: 0 },
      ocr: { show: ['ai-processing'], hide: ['upload-area', 'preview-modal', 'error-message'], step: 1 },
      preview: { show: ['preview-modal'], hide: ['ai-processing', 'upload-area', 'skip-ai-button', 'error-message'] },
      error: { show: ['error-message'], hide: ['ai-processing', 'upload-area', 'preview-modal'] }
    };

    const config = states[this.state];
    if (!config) return;

    config.show?.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('hidden');
    });

    config.hide?.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });

    // Update error message
    if (this.state === 'error' && this.currentData?.error) {
      const errorText = document.getElementById('error-text');
      if (errorText) {
        errorText.textContent = this.currentData.error;
      }
    }

    if (config.step !== undefined) {
      this.updateAIStep(config.step);
    }

    if (this.state === 'preview') {
      this.showPreviewModal();
    }
  },

  updateAIStep(stepIndex) {
    document.querySelectorAll('.ai-step').forEach((el, index) => {
      el.classList.remove('active', 'completed');
      if (index < stepIndex) {
        el.classList.add('completed');
      } else if (index === stepIndex) {
        el.classList.add('active');
      }
    });
  },

  startSkipAITimer() {
    this.clearSkipAITimer();
    this.skipAITimer = setTimeout(() => {
      const btn = document.getElementById('skip-ai-button');
      if (btn) btn.classList.remove('hidden');
    }, 5000);
  },

  clearSkipAITimer() {
    if (this.skipAITimer) {
      clearTimeout(this.skipAITimer);
      this.skipAITimer = null;
    }
  },

  // Schema validator for extract result
  validateExtractResult(data) {
    // Only full_name / organization are guaranteed by the server schema. Every other field may be
    // missing (undefined) or null; safeExtractData() fills defaults, so don't reject those here.
    const optStr = v => v == null || typeof v === 'string';
    const optArr = v => v == null || Array.isArray(v);
    const schema = {
      full_name: v => typeof v === 'string',
      organization: v => typeof v === 'string',
      organization_en: optStr,
      organization_alias: optArr,
      organization_full: optStr,
      department: optStr,
      title: optStr,
      phone: optStr,
      email: optStr,
      website: optStr,
      address: optStr,
      social_links: v => v == null || (typeof v === 'object' && !Array.isArray(v)),
      company_summary: optStr,
      personal_summary: optStr,
      sources: optArr
    };

    const errors = [];
    for (const [key, validator] of Object.entries(schema)) {
      if (!validator(data[key])) {
        errors.push(`Invalid ${key}: ${typeof data[key]}`);
      }
    }

    return errors.length === 0 ? { ok: true } : { ok: false, errors };
  },

  // Safe data extraction with validation
  safeExtractData(rawData) {
    // Validate schema
    const validation = this.validateExtractResult(rawData);
    if (!validation.ok) {
      console.error('[Schema Validation Failed]', validation.errors);
      throw new Error('Invalid API response format');
    }

    // Extract with defensive defaults
    return {
      full_name: rawData.full_name || '',
      organization: rawData.organization || '',
      organization_en: rawData.organization_en || '',
      organization_alias: Array.isArray(rawData.organization_alias) ? rawData.organization_alias : [],
      organization_full: rawData.organization_full || '',
      department: rawData.department || '',
      title: rawData.title || '',
      phone: rawData.phone || '',
      email: rawData.email || '',
      website: rawData.website || '',
      address: rawData.address || '',
      social_links: rawData.social_links || {},
      company_summary: rawData.company_summary || '',
      personal_summary: rawData.personal_summary || '',
      sources: Array.isArray(rawData.sources) ? rawData.sources : []
    };
  },

  async processCard(file) {
    this.abortController = new AbortController();
    
    try {
      this.setState('uploading');
      const uploadResult = await ReceivedCardsAPI.uploadImage(file, this.abortController.signal);
      const uploadData = uploadResult.data || uploadResult;
      this.currentUploadId = uploadData.upload_id;
      
      this.setState('ocr');
      const extractResult = await ReceivedCardsAPI.unifiedExtract(this.currentUploadId, this.abortController.signal);
      
      // Safe extraction with schema validation
      const rawData = extractResult.data || extractResult;
      const extractData = this.safeExtractData(rawData);
      
      this.currentData = {
        ...extractData,
        upload_id: this.currentUploadId
      };
      
      this.setState('preview', {
        ...this.currentData
      });
      
    } catch (error) {
      if (error.name === 'AbortError') {
        return;
      }

      // Handle 429 errors gracefully
      if (error.status === 429) {
        if (typeof showToast === 'function') {
          showToast('⚠️ 系統繁忙，請稍後再試', 'warning');
        }
        this.setState('idle');
      } else {
        this.setState('error', { error: error.message });
      }
    } finally {
      this.abortController = null;
    }
  },

  async skipAI() {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    
    this.setState('preview', { ...this.currentData });
  },

  timeout(ms, message) {
    return new Promise((_, reject) => 
      setTimeout(() => reject(new Error(message)), ms)
    );
  },

  showPreviewModal() {
    const modal = document.getElementById('preview-modal');
    const data = this.currentData;
    
    if (!modal || !data) {
      return;
    }
    
    // 安全填充表單（防止 DOM 元素不存在）
    const safeSetValue = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.value = value || '';
    };
    
    safeSetValue('preview-name-prefix', data.name_prefix);
    safeSetValue('preview-full-name', data.full_name);
    safeSetValue('preview-name-suffix', data.name_suffix);
    safeSetValue('preview-organization', data.organization);
    safeSetValue('preview-organization-en', data.organization_en);
    
    // Handle organization_alias: convert array to comma-separated string
    const aliasValue = Array.isArray(data.organization_alias) 
      ? data.organization_alias.join(', ') 
      : (data.organization_alias || '');
    safeSetValue('preview-organization-alias', aliasValue);
    
    safeSetValue('preview-department', data.department);
    safeSetValue('preview-title', data.title);
    safeSetValue('preview-phone', data.phone);
    safeSetValue('preview-email', data.email);
    safeSetValue('preview-website', data.website);
    safeSetValue('preview-address', data.address);
    safeSetValue('preview-note', data.note);
    this.renderSocialInputs('preview-social-links', 'preview-social', data.social_links);
    
    // Safe handling of AI summaries
    const companySummaryEl = document.getElementById('preview-company-summary');
    const personalSummaryEl = document.getElementById('preview-personal-summary');
    const aiSectionEl = document.getElementById('ai-summary-section');
    
    let hasAnySummary = false;
    
    if (data.company_summary && companySummaryEl) {
      companySummaryEl.textContent = data.company_summary;
      const parent = companySummaryEl.parentElement;
      if (parent) parent.classList.remove('hidden');
      hasAnySummary = true;
    } else if (companySummaryEl && companySummaryEl.parentElement) {
      companySummaryEl.parentElement.classList.add('hidden');
    }
    
    if (data.personal_summary && personalSummaryEl) {
      personalSummaryEl.textContent = data.personal_summary;
      const parent = personalSummaryEl.parentElement;
      if (parent) parent.classList.remove('hidden');
      hasAnySummary = true;
    } else if (personalSummaryEl && personalSummaryEl.parentElement) {
      personalSummaryEl.parentElement.classList.add('hidden');
    }
    
    if (aiSectionEl) {
      if (hasAnySummary) {
        aiSectionEl.classList.remove('hidden');
      } else {
        aiSectionEl.classList.add('hidden');
      }
    }
    
    const saveBtn = document.getElementById('preview-save-btn');
    const handleSave = async () => {
      // 防止重複點擊
      if (saveBtn.disabled) return;

      // 儲存原始按鈕文字
      const originalText = saveBtn.innerHTML;

      try {
        // 禁用按鈕並顯示 loading
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<svg class="animate-spin h-5 w-5 inline-block" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" fill="none"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> 儲存中...';

        // 判斷 ai_status：有 sources 就是 completed
        const aiStatus = (data.sources && data.sources.length > 0) ? 'completed' : null;

        const formData = {
          upload_id: data.upload_id,
          name_prefix: document.getElementById('preview-name-prefix').value,
          full_name: document.getElementById('preview-full-name').value,
          name_suffix: document.getElementById('preview-name-suffix').value,
          organization: document.getElementById('preview-organization').value,
          organization_en: document.getElementById('preview-organization-en').value,
          organization_alias: document.getElementById('preview-organization-alias').value
            .split(',')
            .map(s => s.trim())
            .filter(s => s.length > 0),
          department: document.getElementById('preview-department').value,
          title: document.getElementById('preview-title').value,
          phone: document.getElementById('preview-phone').value,
          email: document.getElementById('preview-email').value,
          website: document.getElementById('preview-website').value,
          address: document.getElementById('preview-address').value,
          note: document.getElementById('preview-note').value,
          social_links: this.readSocialInputs('preview-social'),
          company_summary: data.company_summary,
          personal_summary: data.personal_summary,
          sources: data.sources,
          ai_status: aiStatus,
          ocr_raw_text: data.ocr_raw_text
        };

        await ReceivedCardsAPI.saveCard(formData);

        modal.classList.add('hidden');

        if (typeof showToast === 'function') {
          showToast('名片已儲存', 'success');
        }

        ReceivedCards.checkDonationReminder();

        await ReceivedCards.loadCards();

        // 恢復按鈕狀態
        saveBtn.disabled = false;
        saveBtn.textContent = originalText || '確認儲存';

        this.reset();
        saveBtn.removeEventListener('click', handleSave);

      } catch (error) {
        // U5: 不 reset，保留草稿
        const saveError = document.getElementById('preview-save-error');
        if (saveError) {
          saveError.textContent = `儲存失敗，請檢查連線後重試。您的修改已保留。`;
          saveError.classList.remove('hidden');
        } else if (typeof showToast === 'function') {
          showToast(`儲存失敗：${error.message}`, 'error');
        }

        // 錯誤時恢復按鈕狀態
        saveBtn.disabled = false;
        saveBtn.textContent = originalText || '確認儲存';
        // 不移除 event listener，讓使用者可以重試
      }
    };
    
    saveBtn.addEventListener('click', handleSave);

    const saveError = document.getElementById('preview-save-error');
    if (saveError) {
      saveError.textContent = '';
      saveError.classList.add('hidden');
    }

    modal.classList.remove('hidden');
  },

  reset() {
    this.state = 'idle';
    this.currentData = null;
    this.currentUploadId = null;
    this.abortController = null;
    this.clearSkipAITimer();
    this.updateUI();
  }
};

// ==================== Namespace: ReceivedCards ====================
const THUMBNAIL_PLACEHOLDER_SVG = `<svg class='w-8 h-8 text-gray-400' fill='none' stroke='currentColor' viewBox='0 0 24 24'><path stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z' /></svg>`;

const ReceivedCards = {
  cards: [], // Store loaded cards
  allCards: [], // Store all cards for filtering
  selectedTags: [], // Store selected tags
  currentKeyword: '', // Store current search keyword (raw, trimmed at submit)
  currentPage: 1, // Current page for pagination
  pageSize: 20, // Page size for pagination
  searchToken: 0, // Request token for race condition prevention
  searchOrchestrator: null, // SearchOrchestrator instance
  currentSearchQueryHash: null, // SHA-256 hash of current search query (for click tracking)
  currentSearchQueryEventId: null, // Phase 3.0.5a: query_event_id for stable click tracking
  nextCursor: null,    // cursor for next page
  hasMore: false,      // whether more pages exist
  isLoadingMore: false, // prevent double-click
  _tagFiltersBound: false, // guard: accordion/clear handlers bound once
  sharedUuids: new Set(), // cached shared UUIDs, fetched once on initial load
  canShare: true, // false only when the server says this account has no share scope (hides the share toggle)

  init() {
    this.searchOrchestrator = new SearchOrchestrator({ threshold: 3 });
    this.bindEvents();
    this.bindSearchEvents();
    this.bindEditModalEvents();
    this.bindQRCodeModalEvents();
    this.bindCardDetailModalEvents();
    this.bindActionDelegation();
    this.loadCards();
    this.initDonationReminder();
  },

  /**
   * Buttons rendered from HTML strings carry data-rc-action instead of inline
   * onclick/onerror handlers, which the page's CSP (no 'unsafe-inline') blocks.
   */
  bindActionDelegation() {
    if (this._actionDelegationBound) return;
    this._actionDelegationBound = true;

    document.addEventListener('click', (e) => {
      const advancedIntelButton = e.target.closest('[data-action="advanced-intel-person"]');
      if (advancedIntelButton) {
        this.fetchAdvancedIntel(advancedIntelButton, 'person');
        return;
      }
      const el = e.target.closest('[data-rc-action]');
      if (!el) return;
      const uuid = el.dataset.uuid;
      switch (el.dataset.rcAction) {
        case 'apply-suggested-query': this.applySuggestedQuery(el.dataset.query || ''); break;
        case 'reload-cards': this.loadCards(); break;
        case 'clear-filters': this.clearAllFilters(); break;
        case 'load-more': this.loadMoreCards(); break;
        case 'view': this.viewCard(uuid); break;
        case 'edit': this.openEditModal(uuid); break;
        case 'export-vcard': this.exportVCard(uuid); break;
        case 'delete': this.deleteCardFromElement(el); break;
        default: return;
      }
    });

    // error events do not bubble; listen in the capture phase instead.
    document.addEventListener('error', (e) => {
      const img = e.target;
      if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-thumb-fallback')) return;
      const parent = img.parentElement;
      if (parent) parent.innerHTML = THUMBNAIL_PLACEHOLDER_SVG;
    }, true);
  },

  async fetchAdvancedIntel(button, scope = 'company') {
    const uuid = button.dataset.uuid;
    const result = document.getElementById('advanced-intel-result');
    const error = document.getElementById('advanced-intel-error');
    const originalLabel = button.textContent;
    if (!uuid || !result || !error) return;

    button.disabled = true;
    button.textContent = '查詢中…';
    result.textContent = '';
    result.classList.add('hidden');
    error.textContent = '';
    error.classList.add('hidden');
    try {
      const csrfToken = sessionStorage.getItem('csrfToken');
      const response = await fetch(`/api/user/received-cards/${encodeURIComponent(uuid)}/advanced-intel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken && { 'X-CSRF-Token': csrfToken })
        },
        body: JSON.stringify({ scope })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const code = payload?.error?.code;
        const messages = {
          TOOL_NOT_EXECUTED: '未取得可驗證來源，請稍後再試',
          NO_VERIFIED_SOURCES: '查無可信來源',
          NO_CONTENT: '查無可用情報',
          UPSTREAM_TIMEOUT: '查詢逾時，請再試一次',
          USAGE_UNVERIFIED: '無法驗證用量，請稍後再試',
          SCOPE_DISABLED: '此功能尚未啟用',
          INVALID_SCOPE: '查詢失敗，請稍後再試'
        };
        if (response.status === 401) throw new Error('登入已過期');
        if (response.status === 429) throw new Error('請求過於頻繁');
        throw new Error(messages[code] || '查詢失敗，請稍後再試');
      }
      this.renderAdvancedIntel(payload?.data || {});
    } catch (requestError) {
      error.textContent = requestError.message || '查詢失敗，請稍後再試';
      error.classList.remove('hidden');
    } finally {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  },

  renderAdvancedIntel(data) {
    const result = document.getElementById('advanced-intel-result');
    if (!result) return;
    result.textContent = '';
    const summary = document.createElement('p');
    summary.className = 'text-sm text-slate-700 whitespace-pre-wrap';
    summary.textContent = typeof data.summary === 'string' ? data.summary : '';
    result.appendChild(summary);
    if (Array.isArray(data.sources)) {
      const list = document.createElement('ul');
      list.className = 'mt-2 space-y-1 text-sm';
      data.sources.forEach((source) => {
        if (typeof source?.uri !== 'string' || !source.uri.startsWith('https://')) return;
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = source.uri;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = typeof source.title === 'string' ? source.title : source.uri;
        link.className = 'text-blue-600 hover:underline break-all';
        item.appendChild(link);
        list.appendChild(item);
      });
      if (list.children.length) result.appendChild(list);
    }
    if (data.updatedAt) {
      const updatedAt = new Date(data.updatedAt);
      if (!Number.isNaN(updatedAt.getTime())) {
        const updated = document.createElement('p');
        updated.className = 'mt-2 text-xs text-slate-500';
        updated.textContent = `更新時間：${updatedAt.toLocaleString('zh-TW')}`;
        result.appendChild(updated);
      }
    }
    result.classList.remove('hidden');
  },

  async loadStoredAdvancedIntel(uuid) {
    try {
      const response = await fetch('/api/user/received-cards/' + encodeURIComponent(uuid) + '/advanced-intel?scope=person', {
        credentials: 'include'
      });
      if (response.status === 404) return;
      if (!response.ok) {
        console.warn(`[AdvancedIntel] load failed status=${response.status}`);
        return;
      }
      const payload = await response.json();
      if (payload?.success && payload?.data) this.renderAdvancedIntel(payload.data);
    } catch (_error) {
      console.warn('[AdvancedIntel] load failed');
    }
  },

  /** Escape for use inside a double-quoted HTML attribute. */
  escapeAttr(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  },
  
  initDonationReminder() {
    try {
      if (!localStorage.getItem('cardsSavedCount')) {
        localStorage.setItem('cardsSavedCount', '0');
      }
    } catch {
      // localStorage unavailable (e.g. Safari private mode)
    }
  },
  
  checkDonationReminder() {
    let newCount = 1;
    try {
      newCount = parseInt(localStorage.getItem('cardsSavedCount') || '0') + 1;
      localStorage.setItem('cardsSavedCount', newCount.toString());
    } catch {
      // localStorage unavailable; skip reminder persistence
    }
    
    if (newCount % 5 === 0) {
      this.showDonationReminder();
    }
  },
  
  showDonationReminder() {
    const lang = document.documentElement.lang || 'zh';
    const messages = {
      zh: '喜歡這個功能嗎？考慮<a href="https://github.com/sponsors/iim0663418" target="_blank" class="underline font-semibold">贊助開發者</a>支持專案發展！',
      en: 'Enjoying this feature? Consider <a href="https://github.com/sponsors/iim0663418" target="_blank" class="underline font-semibold">sponsoring the developer</a> to support the project!'
    };
    
    // Use custom toast for HTML content
    this.showHTMLToast(messages[lang] || messages.zh, 'info', 8000);
  },

  // Custom toast that supports HTML content
  showHTMLToast(html, type = 'info', duration = 3000) {
    const toast = document.createElement('div');
    toast.className = `fixed bottom-4 right-4 px-6 py-3 rounded-lg shadow-lg text-white z-50 max-w-md ${
      type === 'info' ? 'bg-blue-500' : 
      type === 'success' ? 'bg-green-500' : 
      type === 'warning' ? 'bg-yellow-500' : 
      'bg-red-500'
    }`;
    toast.innerHTML = html;
    document.body.appendChild(toast);
    
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  },
  
  bindEvents() {
    const uploadArea = document.getElementById('upload-area');
    const fileInput = document.getElementById('card-image-input');

    uploadArea.addEventListener('click', () => fileInput.click());

    const chooseBtn = document.getElementById('choose-card-image');
    if (chooseBtn) {
      chooseBtn.addEventListener('click', (e) => {
        e.stopPropagation(); // 避免冒泡觸發 uploadArea click
        fileInput.click();
      });
    }

    fileInput.addEventListener('change', (e) => {
      if (e.target.files[0]) {
        this.handleFileUpload(e.target.files[0]);
      }
    });

    uploadArea.addEventListener('dragover', (e) => {
      e.preventDefault();
      uploadArea.classList.add('drag-over');
    });

    uploadArea.addEventListener('dragleave', () => {
      uploadArea.classList.remove('drag-over');
    });

    uploadArea.addEventListener('drop', (e) => {
      e.preventDefault();
      uploadArea.classList.remove('drag-over');

      const file = e.dataTransfer.files[0];
      if (file && file.type.match(/^image\/(jpeg|png)$/)) {
        this.handleFileUpload(file);
      } else {
        if (typeof showToast === 'function') {
          showToast('請上傳 JPG 或 PNG 格式的圖片', 'error');
        }
      }
    });

    const skipBtn = document.getElementById('skip-ai-button');
    if (skipBtn) {
      skipBtn.addEventListener('click', () => {
        CardUploadStateMachine.skipAI();
      });
    }

    // U6: 取消辨識按鈕
    const cancelBtn = document.getElementById('cancel-extraction-btn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        if (CardUploadStateMachine.abortController) {
          CardUploadStateMachine.abortController.abort();
        }
        CardUploadStateMachine.reset();
        // 焦點歸還到上傳入口
        const chooseBtn = document.getElementById('choose-card-image') || document.getElementById('upload-area');
        if (chooseBtn) chooseBtn.focus();
        if (typeof showToast === 'function') {
          showToast('已取消辨識', 'info');
        }
      });
    }
  },

  bindSearchEvents() {
    const searchInput = document.getElementById('searchInput');
    const clearBtn = document.getElementById('clearSearch');
    const searchForm = document.getElementById('searchForm');

    // Input: keep raw value, toggle clear button visibility
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.currentKeyword = e.target.value;
        if (clearBtn) {
          clearBtn.classList.toggle('hidden', !this.currentKeyword.trim());
        }
      });
    }

    // Form submit: trigger search
    if (searchForm) {
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitSearch();
      });
    }

    // Clear button: reset all UI state
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        this.currentKeyword = '';
        clearBtn.classList.add('hidden');
        const resultCount = document.getElementById('resultCount');
        if (resultCount) {
          resultCount.className = 'text-sm text-slate-600 font-medium';
        }
        this.currentPage = 1;
        this.filterCards();
      });
    }

    // 清除所有篩選按鈕
    const clearFilters = document.getElementById('clearFilters');
    if (clearFilters) {
      clearFilters.addEventListener('click', () => {
        this.clearAllFilters();
      });
    }
  },

  bindEditModalEvents() {
    // 綁定表單提交事件
    const form = document.getElementById('editCardForm');
    if (form) {
      form.addEventListener('submit', (e) => this.handleEditFormSubmit(e));
    }

    // 取消按鈕
    const cancelBtn = document.getElementById('cancelEdit');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => this.closeEditModal());
    }

    // 點擊背景關閉
    const modal = document.getElementById('editCardModal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target.id === 'editCardModal') {
          this.closeEditModal();
        }
      });
    }

    // ESC 鍵關閉
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const modal = document.getElementById('editCardModal');
        if (modal && !modal.classList.contains('hidden')) {
          this.closeEditModal();
        }
      }
    });
  },

  bindQRCodeModalEvents() {
    // 關閉按鈕
    const closeBtn = document.getElementById('closeQRCode');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this.closeQRCodeModal());
    }

    // 下載按鈕
    const downloadBtn = document.getElementById('downloadQRCode');
    if (downloadBtn) {
      downloadBtn.addEventListener('click', () => this.downloadQRCode());
    }

    // 點擊背景關閉
    const modal = document.getElementById('qrCodeModal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target.id === 'qrCodeModal') {
          this.closeQRCodeModal();
        }
      });
    }

    // ESC 鍵關閉（共用）
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const modal = document.getElementById('qrCodeModal');
        if (modal && !modal.classList.contains('hidden')) {
          this.closeQRCodeModal();
        }
      }
    });
  },

  submitSearch() {
    const keyword = this.currentKeyword.trim();

    if (!keyword) {
      this.currentPage = 1;
      this.filterCards();
      return;
    }

    this.currentPage = 1;
    const token = ++this.searchToken;

    const searchButton = document.getElementById('searchButton');
    const resultCount = document.getElementById('resultCount');
    if (searchButton) {
      searchButton.textContent = '搜尋中...';
      searchButton.setAttribute('aria-busy', 'true');
      searchButton.setAttribute('aria-disabled', 'true');
    }
    if (resultCount) {
      resultCount.textContent = '搜尋中...';
      resultCount.className = 'text-sm font-medium text-blue-600 animate-pulse';
    }

    const searchFn = (query, signal) => ReceivedCardsAPI.searchCards(query, 1, 100, signal);
    const fallbackFn = (query) => {
      const normalized = query.normalize('NFKC').toLowerCase();
      const results = this.allCards.filter(card => {
        const fields = [
          card.full_name, card.full_name_en,
          card.organization, card.title, card.email, card.phone
        ].map(f => f?.normalize('NFKC').toLowerCase() || '');
        return fields.some(f => f.includes(normalized));
      });
      return Promise.resolve({ results, degraded: true });
    };

    this.searchOrchestrator.search(keyword, searchFn, fallbackFn).then(result => {
      if (token !== this.searchToken) return;
      if (searchButton) {
        searchButton.textContent = '搜尋名片';
        searchButton.setAttribute('aria-busy', 'false');
        searchButton.setAttribute('aria-disabled', 'false');
      }
      if (result.cancelled || result.deduplicated) return;

      if (result.results) {
        this._applySearchResults(result.results, result.degraded, !!result.error);
      }
    });
  },

  _submitSearch_legacy() {
    const keyword = this.currentKeyword.trim();

    if (!keyword) {
      this.currentPage = 1;
      this.filterCards();
      return;
    }

    // Request token for race condition prevention
    const token = ++this.searchToken;

    // Show loading state
    const searchButton = document.getElementById('searchButton');
    const resultCount = document.getElementById('resultCount');
    if (searchButton) {
      searchButton.textContent = '搜尋中...';
      searchButton.setAttribute('aria-busy', 'true');
      searchButton.setAttribute('aria-disabled', 'true');
    }
    if (resultCount) {
      resultCount.textContent = '搜尋中...';
      resultCount.className = 'text-sm font-medium text-blue-600 animate-pulse';
    }

    const searchFn = (query, signal) => ReceivedCardsAPI.searchCards(query, this.currentPage, this.pageSize, signal);
    const fallbackFn = (query) => {
      const normalized = query.normalize('NFKC').toLowerCase();
      const results = this.allCards.filter(card => {
        const fields = [
          card.full_name, card.full_name_en,
          card.organization, card.email, card.phone
        ].map(f => f?.normalize('NFKC').toLowerCase() || '');
        return fields.some(f => f.includes(normalized));
      });
      return Promise.resolve({ results, degraded: true });
    };

    this.searchOrchestrator.search(keyword, searchFn, fallbackFn).then(result => {
      if (token !== this.searchToken) return; // Stale response
      if (searchButton) {
        searchButton.textContent = '搜尋名片';
        searchButton.setAttribute('aria-busy', 'false');
        searchButton.setAttribute('aria-disabled', 'false');
      }
      if (result.cancelled || result.deduplicated) return;
      
      // Handle invalid intent (e.g., negation not supported)
      if (result.meta?.intent === 'invalid') {
        this._handleInvalidQuery(result.meta);
        return;
      }
      
      if (result.results) {
        this._applySearchResults(result.results, result.degraded, !!result.error, result.query_hash || null, result.query_event_id || null);
      }
    });
  },

  _handleInvalidQuery(meta) {
    const resultCount = document.getElementById('resultCount');
    const lang = document.documentElement.lang || 'zh';
    
    // Show error message
    if (resultCount) {
      const message = meta.message || (lang === 'zh' ? '查詢格式不支援' : 'Query format not supported');
      resultCount.textContent = message;
      resultCount.className = 'text-sm font-medium text-yellow-600';
    }
    
    // Show suggested queries if available
    if (meta.suggested_queries && meta.suggested_queries.length > 0) {
      const container = document.getElementById('cards-container');
      if (container) {
        const suggestionsHTML = `
          <div class="col-span-full bg-yellow-50 border-2 border-yellow-200 rounded-2xl p-6 space-y-4">
            <div class="flex items-start gap-3">
              <svg class="w-6 h-6 text-yellow-600 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
              </svg>
              <div class="flex-1">
                <h3 class="font-bold text-yellow-900 mb-2">${meta.message || '查詢格式不支援'}</h3>
                <p class="text-sm text-yellow-800 mb-3">試試這些查詢：</p>
                <div class="flex flex-wrap gap-2">
                  ${meta.suggested_queries.map(query => `
                    <button type="button"
                      data-rc-action="apply-suggested-query" data-query="${this.escapeAttr(query)}"
                      class="px-4 py-2 bg-white border-2 border-yellow-300 rounded-xl text-sm font-medium text-yellow-900 hover:bg-yellow-100 transition-colors">
                      ${this.escapeHTML(query)}
                    </button>
                  `).join('')}
                </div>
              </div>
            </div>
          </div>
        `;
        container.innerHTML = suggestionsHTML;
      }
    }
  },

  applySuggestedQuery(query) {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
      searchInput.value = query;
      this.currentKeyword = query;
      this.submitSearch();
    }
  },

  _applySearchResults(results, degraded = false, hasError = false, queryHash = null, queryEventId = null) {
    const resultCount = document.getElementById('resultCount');
    if (resultCount) {
      if (hasError) {
        resultCount.textContent = '搜尋失敗，已使用本地結果';
        resultCount.className = 'text-sm font-medium text-yellow-600';
      } else {
        const label = degraded ? '本地搜尋' : '關鍵字搜尋';
        resultCount.textContent = `${results.length} (${label})`;
        resultCount.className = degraded ? 'text-sm font-medium text-yellow-600' : 'text-sm text-slate-600 font-medium';
      }
    }
    // Merge search results into allCards so openCardDetail can find them
    const existingUuids = new Set(this.allCards.map(c => c.uuid));
    for (const card of results) {
      if (!existingUuids.has(card.uuid)) {
        this.allCards.push(card);
      }
    }
    this.currentSearchQueryHash = queryHash;
    this.currentSearchQueryEventId = queryEventId;
    this.renderCards(results, this.currentKeyword.trim());
    if (queryHash) this.bindSearchResultClickEvents(queryEventId, queryHash, results);
    this.updateClearFiltersButton();
    this.updateURL();
  },

  async filterCards() {
    // 無搜尋關鍵字時，確保使用最新的完整清單
    // 如果 allCards 為空或可能過期，重新載入
    if (!this.allCards || this.allCards.length === 0) {
      await this.loadCards();
    }

    // 客戶端過濾（無搜尋或 API 失敗時）
    const keyword = this.currentKeyword.trim().normalize('NFKC').toLowerCase();
    const filtered = this.allCards.filter(card => {
      // 搜尋過濾（擴展到 13 個欄位：涵蓋率 65%）
      const matchKeyword = !keyword ||
        card.full_name?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.organization?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.organization_en?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.organization_alias?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.department?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.title?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.company_summary?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.personal_summary?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.email?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.phone?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.website?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.address?.normalize('NFKC').toLowerCase().includes(keyword) ||
        card.note?.normalize('NFKC').toLowerCase().includes(keyword);

      // 標籤過濾（多選 OR 邏輯）- 僅在無搜尋關鍵字時生效
      const matchTags = this.selectedTags.length === 0 ||
        this.selectedTags.some(tag => {
          // selectedTags format: "category:normalized" (e.g. "industry:資訊服務")
          // card.tags format: [{category, raw, normalized}, ...] or legacy "category:value" strings
          if (!card.tags) return false;
          return card.tags.some(t =>
            typeof t === 'object' ? `${t.category}:${t.normalized}` === tag : t === tag
          );
        });

      return matchKeyword && matchTags;
    });

    // 更新結果數量
    const resultCount = document.getElementById('resultCount');
    if (resultCount) {
      resultCount.textContent = `${filtered.length} 張名片`;
      resultCount.className = 'text-sm text-slate-600 font-medium';
    }

    // 渲染名片（帶高亮）
    this.renderCards(filtered, this.currentKeyword.trim());

    // 更新清除篩選按鈕可見性
    this.updateClearFiltersButton();

    // 更新 URL 參數
    this.updateURL();
  },

  clearAllFilters() {
    // 清除標籤選擇
    this.selectedTags = [];
    document.querySelectorAll('.tag-filter').forEach(btn => {
      btn.classList.remove('bg-blue-500', 'text-white', 'border-blue-500');
      btn.classList.add('border-gray-300', 'text-gray-700');
    });

    // 清除搜尋
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
      searchInput.value = '';
    }
    this.currentKeyword = '';

    const clearSearch = document.getElementById('clearSearch');
    if (clearSearch) {
      clearSearch.classList.add('hidden');
    }

    // 顯示所有名片
    this.filterCards();
  },

  updateClearFiltersButton() {
    const clearFilters = document.getElementById('clearFilters');
    if (clearFilters) {
      if (this.selectedTags.length > 0 || this.currentKeyword.trim()) {
        clearFilters.classList.remove('hidden');
      } else {
        clearFilters.classList.add('hidden');
      }
    }
  },

  updateURL() {
    const params = new URLSearchParams();
    if (this.currentKeyword.trim()) params.set('q', this.currentKeyword.trim());
    if (this.selectedTags.length > 0) params.set('tags', this.selectedTags.join(','));

    const newURL = params.toString() ? `?${params.toString()}` : window.location.pathname;
    window.history.replaceState({}, '', newURL);
  },

  initFromURL() {
    const params = new URLSearchParams(window.location.search);
    const keyword = params.get('q') || '';
    const tags = params.get('tags')?.split(',').filter(Boolean) || [];

    // 設定搜尋框
    const searchInput = document.getElementById('searchInput');
    if (searchInput && keyword) {
      searchInput.value = keyword;
      this.currentKeyword = keyword;

      const clearSearch = document.getElementById('clearSearch');
      if (clearSearch) {
        clearSearch.classList.remove('hidden');
      }
    }

    // 設定標籤選擇
    this.selectedTags = tags;
    tags.forEach(tag => {
      const btn = document.querySelector(`[data-tag="${tag}"]`);
      if (btn) {
        btn.classList.add('bg-blue-500', 'text-white', 'border-blue-500');
        btn.classList.remove('border-gray-300', 'text-gray-700');
      }
    });

    // 執行篩選
    if (keyword) {
      this.submitSearch();
    } else if (tags.length > 0) {
      this.filterCards();
    }
  },

  initTagFilters() {
    // 從所有名片中提取標籤並按類別分組（新格式：物件陣列）
    const tagsByCategory = {
      industry: new Map(),
      location: new Map(),
      expertise: new Map(),
      seniority: new Map()
    };

    this.allCards.forEach(card => {
      if (!card.tags) return;
      
      card.tags.forEach(tag => {
        // 新格式：{ category, raw, normalized }
        if (typeof tag === 'object' && tag.category && tag.normalized) {
          const category = tag.category;
          const normalized = tag.normalized;
          
          if (tagsByCategory[category]) {
            const count = tagsByCategory[category].get(normalized) || 0;
            tagsByCategory[category].set(normalized, count + 1);
          }
        }
        // 向後相容：舊格式 "category:value"
        else if (typeof tag === 'string') {
          const [category, value] = tag.split(':');
          if (tagsByCategory[category]) {
            const count = tagsByCategory[category].get(value) || 0;
            tagsByCategory[category].set(value, count + 1);
          }
        }
      });
    });

    // 渲染各類別標籤
    this.renderCategoryTags('industry', tagsByCategory.industry);
    this.renderCategoryTags('location', tagsByCategory.location);
    this.renderCategoryTags('expertise', tagsByCategory.expertise);
    this.renderCategoryTags('seniority', tagsByCategory.seniority);

    // Accordion toggle + Clear filters — bind only once
    if (!this._tagFiltersBound) {
      this._tagFiltersBound = true;

      const toggle = document.getElementById('tagFilterToggle');
      const content = document.getElementById('tagFilterContent');
      const chevron = document.getElementById('tagFilterChevron');

      toggle?.addEventListener('click', () => {
        const isExpanded = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', !isExpanded);
        content?.classList.toggle('hidden');
        chevron?.classList.toggle('rotate-180');
      });

      // Clear filters
      document.getElementById('clearFilters')?.addEventListener('click', () => {
        this.selectedTags = [];
        document.querySelectorAll('.tag-filter').forEach(btn => {
          btn.classList.remove('bg-blue-500', 'text-white', 'border-blue-500');
          btn.classList.add('border-slate-300', 'text-slate-700');
        });
        this.updateActiveFilterCount();
        this.filterCards();
      });
    }
  },

  renderCategoryTags(category, tagsMap) {
    const container = document.getElementById(`${category}Tags`);
    if (!container) return;

    if (tagsMap.size === 0) {
      container.textContent = '無資料';
      container.className = 'text-xs text-slate-400';
      return;
    }

    // 清空容器
    container.innerHTML = '';
    
    // 使用 DOM 操作創建按鈕
    Array.from(tagsMap.entries())
      .sort((a, b) => b[1] - a[1]) // 按數量排序
      .forEach(([value, count]) => {
        const button = document.createElement('button');
        button.className = 'tag-filter px-3 py-1.5 rounded-full text-sm font-medium border-2 border-slate-300 text-slate-700 hover:border-blue-500 hover:text-blue-600 transition-all';
        button.dataset.tag = `${category}:${value}`;
        
        const text = document.createTextNode(`${value} `);
        const countSpan = document.createElement('span');
        countSpan.className = 'text-xs opacity-60';
        countSpan.textContent = `(${count})`;
        
        button.appendChild(text);
        button.appendChild(countSpan);
        container.appendChild(button);
      });

    // 綁定點擊事件
    container.querySelectorAll('.tag-filter').forEach(btn => {
      btn.addEventListener('click', () => {
        const tag = btn.dataset.tag;

        if (this.selectedTags.includes(tag)) {
          this.selectedTags = this.selectedTags.filter(t => t !== tag);
          btn.classList.remove('bg-blue-500', 'text-white', 'border-blue-500');
          btn.classList.add('border-slate-300', 'text-slate-700');
        } else {
          this.selectedTags.push(tag);
          btn.classList.add('bg-blue-500', 'text-white', 'border-blue-500');
          btn.classList.remove('border-slate-300', 'text-slate-700');
        }

        this.updateActiveFilterCount();
        this.filterCards();
      });
    });
  },

  updateActiveFilterCount() {
    const countBadge = document.getElementById('activeFilterCount');
    const clearBtn = document.getElementById('clearFilters');

    if (this.selectedTags.length > 0) {
      countBadge.textContent = this.selectedTags.length;
      countBadge.classList.remove('hidden');
      clearBtn?.classList.remove('hidden');
    } else {
      countBadge.classList.add('hidden');
      clearBtn?.classList.add('hidden');
    }
  },

  getTagLabel(tag) {
    // 標籤格式: "_category:value"
    const [category, value] = tag.split(':');
    return value || tag;
  },

  highlightText(text, keyword) {
    if (!keyword || !text) return this.escapeHTML(text);

    const escapedText = this.escapeHTML(text);
    // Escape special regex characters in keyword
    const escapedKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escapedKeyword})`, 'gi');
    return escapedText.replace(regex, '<mark class="bg-yellow-200 font-bold">$1</mark>');
  },
  
  async handleFileUpload(file) {
    this.currentFile = file;
    if (file.size > 5 * 1024 * 1024) {
      if (typeof showToast === 'function') {
        showToast('檔案大小不可超過 5MB', 'error');
      }
      return;
    }
    
    await CardUploadStateMachine.processCard(file);
  },
  
  retryUpload() {
    if (!this.currentFile) {
      if (typeof showToast === 'function') {
        showToast('無法重試：檔案已遺失', 'error');
      }
      return;
    }
    CardUploadStateMachine.processCard(this.currentFile);
  },
  
  async loadCards() {
    try {
      const response = await ReceivedCardsAPI.loadCards();
      // FeatureAPI.call returns raw body: { success, data: { cards, nextCursor, hasMore } }
      // or legacy flat array via data: [...]
      const payload = response?.data ?? response;
      const cards = payload?.cards ?? (Array.isArray(payload) ? payload : []);
      this.nextCursor = payload?.nextCursor ?? null;
      this.hasMore = payload?.hasMore ?? false;

      // 查詢已分享的名片 UUID（加上錯誤處理）— fetched once, cached for loadMoreCards
      this.sharedUuids = new Set();
      try {
        const sharedResponse = await fetch(`${API_BASE}/api/user/shared-cards`, {
          credentials: 'include'
        });
        if (sharedResponse.ok) {
          const sharedData = await sharedResponse.json();
          const sharedCards = Array.isArray(sharedData) ? sharedData : (sharedData?.data || []);
          this.sharedUuids = new Set(sharedCards.map(c => c.uuid));
        }
      } catch (error) {
        console.warn('Failed to load shared cards:', error);
        // 繼續執行，不影響主要功能
      }

      // 查詢是否有分享範圍；沒有就隱藏分享開關。查詢失敗時維持顯示（伺服端仍會強制檢查）
      try {
        const scopeResponse = await fetch(`${API_BASE}/api/user/share-scope`, { credentials: 'include' });
        if (scopeResponse.ok) {
          const scopeBody = await scopeResponse.json();
          const canShare = scopeBody?.data?.can_share;
          if (typeof canShare === 'boolean') this.canShare = canShare;
        }
      } catch (error) {
        console.warn('Failed to load share scope:', error);
      }

      // 標記 is_shared
      cards.forEach(card => {
        card.is_shared = this.sharedUuids.has(card.uuid);
      });

      this.cards = cards; // Store for later use
      this.allCards = cards; // Store all cards for filtering

      // 初始化標籤篩選器
      this.initTagFilters();

      // 從 URL 初始化篩選
      this.initFromURL();

      // 如果沒有 URL 參數，顯示所有名片
      if (!this.currentKeyword && this.selectedTags.length === 0) {
        this.renderCards(cards);
        const resultCount = document.getElementById('resultCount');
        if (resultCount) {
          resultCount.textContent = this.hasMore
            ? `${this.allCards.length}+ 張名片`
            : `${this.allCards.length} 張名片`;
        }
      }
    } catch (_error) {
      // U4: 讀取失敗不清空資料，不偽裝成空狀態
      const resultCount = document.getElementById('resultCount');
      if (resultCount) {
        resultCount.textContent = '名片暫時無法載入，請重試';
        resultCount.className = 'text-sm font-medium text-red-600';
      }
      // 若是首次載入（無既有資料），顯示可重試的 error state
      if (!this.allCards || this.allCards.length === 0) {
        this.cards = [];
        this.allCards = [];
        this.nextCursor = null;
        this.hasMore = false;
        const grid = document.getElementById('cards-grid');
        if (grid) {
          grid.innerHTML = `
            <div class="col-span-full text-center py-12 space-y-4">
              <svg class="mx-auto h-16 w-16 text-red-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
              </svg>
              <p class="text-slate-500 font-medium">名片載入失敗</p>
              <button type="button" data-rc-action="reload-cards" class="px-4 py-2 text-sm font-bold text-white bg-moda rounded-xl hover:bg-moda/90 transition-colors">
                重試
              </button>
            </div>
          `;
        }
      }
      // 若有既有資料，保留現有顯示，僅提示更新失敗
    }
  },

  async loadMoreCards() {
    if (this.isLoadingMore || !this.hasMore || !this.nextCursor) return;
    this.isLoadingMore = true;

    try {
      const response = await ReceivedCardsAPI.loadCards(50, this.nextCursor);
      const payload = response?.data ?? response;
      const newCards = payload?.cards ?? (Array.isArray(payload) ? payload : []);
      this.nextCursor = payload?.nextCursor ?? null;
      this.hasMore = payload?.hasMore ?? false;

      // 標記 is_shared using cached sharedUuids
      newCards.forEach(card => {
        card.is_shared = this.sharedUuids.has(card.uuid);
      });

      // Accumulate cards
      this.allCards = this.allCards.concat(newCards);

      // Append new card HTML to grid (don't replace)
      const grid = document.getElementById('cards-grid');
      if (grid) {
        // Wrap new cards in a container so we can scope event binding
        const wrapper = document.createElement('div');
        wrapper.innerHTML = newCards.map(card => this.renderCardHTML(card, '')).join('');

        // Bind events only on new elements (before moving to DOM)
        this.bindThumbnailEvents(wrapper);
        this.bindShareToggles(wrapper);

        // Move children into grid
        while (wrapper.firstChild) {
          grid.appendChild(wrapper.firstChild);
        }

        if (typeof window.initIcons === 'function') {
          window.initIcons();
        }
      }

      // Update tag filters with new cards
      this.initTagFilters();

      // Update result count
      const resultCount = document.getElementById('resultCount');
      if (resultCount) {
        resultCount.textContent = this.hasMore
          ? `${this.allCards.length}+ 張名片`
          : `${this.allCards.length} 張名片`;
      }

      // Update load-more button
      const loadMoreContainer = document.getElementById('load-more-container');
      if (loadMoreContainer) {
        if (!this.hasMore) {
          loadMoreContainer.remove();
        }
      }
    } catch (_error) {
      console.warn('Failed to load more cards:', _error);
    } finally {
      this.isLoadingMore = false;
    }
  },
  
  renderCards(cards, keyword = '') {
    const grid = document.getElementById('cards-grid');
    if (!grid) return;

    if (!Array.isArray(cards) || cards.length === 0) {
      // 無結果提示
      const isFiltering = this.currentKeyword || this.selectedTags.length > 0;
      grid.innerHTML = `
        <div class="col-span-full text-center py-12 space-y-4">
          <svg class="mx-auto h-16 w-16 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
          </svg>
          <p class="text-slate-500 font-medium">${isFiltering ? '找不到符合條件的名片' : '尚無名片'}</p>
          ${isFiltering ? `
            <button
              type="button" data-rc-action="clear-filters"
              class="px-4 py-2 text-blue-600 hover:text-blue-800 font-bold transition-colors"
            >
              清除篩選
            </button>
          ` : ''}
        </div>
      `;
      return;
    }

    grid.innerHTML = cards.map(card => this.renderCardHTML(card, keyword)).join('');

    // Bind thumbnail click events
    this.bindThumbnailEvents();

    // Bind share toggle events
    this.bindShareToggles();

    if (typeof window.initIcons === 'function') {
      window.initIcons();
    }

    // Manage "load more" button — only in unfiltered view
    const existingContainer = document.getElementById('load-more-container');
    if (existingContainer) existingContainer.remove();
    const isFiltered = this.currentKeyword || this.selectedTags.length > 0;
    if (this.hasMore && !isFiltered) {
      grid.insertAdjacentHTML('afterend', `<div id="load-more-container" class="col-span-full flex justify-center mt-6 mb-4">
        <button type="button" data-rc-action="load-more" class="rc-load-more group flex items-center gap-2 px-8 py-3 rounded-xl font-bold text-sm tracking-wide transition-all rc-accent-text"><svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"/></svg>載入更多</button>
      </div>`);
    }
  },

  renderCardThumbnail(card) {
    // Desktop: 120x80px, Mobile: 80x53px (responsive via CSS)
    if (card.thumbnail_url) {
      return `
        <div class="card-thumbnail flex-shrink-0 w-16 h-16 md:w-20 md:h-20 bg-gray-100 rounded overflow-hidden cursor-pointer"
             data-card-uuid="${card.uuid}">
          <img
            src="/api/user/received-cards/${card.uuid}/thumbnail"
            alt="名片縮圖"
            class="w-full h-full object-cover"
            loading="lazy"
            data-thumb-fallback
          >
        </div>
      `;
    } else {
      // No thumbnail: show default icon
      return `
        <div class="card-thumbnail flex-shrink-0 w-16 h-16 md:w-20 md:h-20 bg-gray-100 rounded overflow-hidden flex items-center justify-center">
          <svg class="w-8 h-8 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                  d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        </div>
      `;
    }
  },

  bindThumbnailEvents(root = document) {
    // Bind click events for thumbnails
    root.querySelectorAll('.card-thumbnail[data-card-uuid]').forEach(thumbnail => {
      thumbnail.addEventListener('click', (e) => {
        e.stopPropagation();
        const cardUuid = thumbnail.dataset.cardUuid;
        this.showImagePreview(cardUuid);
      });
    });
  },

  bindShareToggles(root = document) {
    root.querySelectorAll('.share-toggle').forEach(toggle => {
      const switchEl = toggle.nextElementSibling; // .toggle-switch
      const slider = switchEl?.querySelector('.toggle-slider');

      // 初始化樣式
      if (toggle.checked) {
        if (switchEl) switchEl.style.backgroundColor = '#3b82f6'; // blue-600
        if (slider) slider.style.transform = 'translateX(20px)';
      }

      toggle.addEventListener('change', async (e) => {
        const uuid = e.target.dataset.cardUuid;
        const isShared = e.target.checked;
        const previousValue = !isShared;

        // U8: pending — 立即 disabled，防止連續操作
        toggle.disabled = true;
        if (switchEl) switchEl.style.opacity = '0.6';

        // 樂觀更新 UI
        if (isShared) {
          if (switchEl) switchEl.style.backgroundColor = '#3b82f6';
          if (slider) slider.style.transform = 'translateX(20px)';
        } else {
          if (switchEl) switchEl.style.backgroundColor = '#d1d5db';
          if (slider) slider.style.transform = 'translateX(0)';
        }

        try {
          if (isShared) {
            await this.shareCard(uuid);
          } else {
            await this.unshareCard(uuid);
          }
        } catch (error) {
          // 恢復
          e.target.checked = previousValue;
          if (!previousValue) {
            if (switchEl) switchEl.style.backgroundColor = '#3b82f6';
            if (slider) slider.style.transform = 'translateX(20px)';
          } else {
            if (switchEl) switchEl.style.backgroundColor = '#d1d5db';
            if (slider) slider.style.transform = 'translateX(0)';
          }
          if (typeof showToast === 'function') {
            showToast(error.message, 'error');
          }
        } finally {
          // U8: 恢復可互動
          toggle.disabled = false;
          if (switchEl) switchEl.style.opacity = '1';
        }
      });
    });
  },

  showImagePreview(cardUuid) {
    // Create modal backdrop
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 bg-black/90 flex items-center justify-center z-50 p-4';
    modal.style.cursor = 'zoom-out';
    
    // Create container
    const container = document.createElement('div');
    container.className = 'relative';
    container.onclick = (e) => e.stopPropagation();
    
    // Create close button
    const closeBtn = document.createElement('button');
    closeBtn.className = 'absolute -top-12 right-0 text-white hover:text-gray-300 transition-colors';
    closeBtn.innerHTML = '<svg class="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>';
    closeBtn.onclick = () => modal.remove();
    
    // Create image
    const img = document.createElement('img');
    img.src = `/api/user/received-cards/${cardUuid}/image`;
    img.className = 'max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl';
    img.style.cursor = 'default';
    
    container.appendChild(closeBtn);
    container.appendChild(img);
    modal.appendChild(container);
    
    // Click backdrop to close
    modal.onclick = () => modal.remove();
    
    // ESC key to close
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        modal.remove();
        document.removeEventListener('keydown', handleEsc);
      }
    };
    document.addEventListener('keydown', handleEsc);
    
    document.body.appendChild(modal);
  },

  /**
   * Bind click tracking to search result cards.
   * Called after renderCards() when a search query_hash is available.
   * Tracks rank (1-based, top result = 1) and fires-and-forgets to the API.
   */
  bindSearchResultClickEvents(queryEventId, queryHash, results) {
    results.forEach((card, index) => {
      const rank = index + 1;
      const cardEl = document.querySelector(`[data-card-id="${card.uuid}"]`);
      if (cardEl) {
        cardEl.addEventListener('click', () => {
          this.trackResultClick(queryEventId, queryHash, card.uuid, rank, card.result_source);
        });
      }
    });
  },

  /**
   * Fire-and-forget click event to the analytics API.
   * Silent failure: never blocks the UI.
   * Validates query_hash is present before sending.
   * Phase 3.0.5a: Includes query_event_id and result_source for stable tracking.
   */
  trackResultClick(queryEventId, queryHash, resultUuid, rank, resultSource) {
    if (!queryEventId && !queryHash) return; // Scenario 3: no query context → skip
    fetch('/api/user/analytics/click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query_event_id: queryEventId,
        query_hash: queryHash,
        result_uuid: resultUuid,
        result_rank: rank,
        result_source: resultSource,
        timestamp: Date.now()
      })
    }).catch(() => {}); // Silent failure (Scenario 4: rate limit, etc.)
  },

  renderCardHTML(card, keyword = '') {
    // Parse organization_alias if it's a JSON string
    let aliasDisplay = '';
    if (card.organization_alias) {
      try {
        const aliases = typeof card.organization_alias === 'string' && card.organization_alias.startsWith('[')
          ? JSON.parse(card.organization_alias)
          : card.organization_alias;
        aliasDisplay = Array.isArray(aliases) ? aliases.join(', ') : aliases;
      } catch {
        aliasDisplay = card.organization_alias;
      }
    }

    // U2-3: 標籤上限 2 個，其餘以 +N 呈現
    const visibleTags = (card.tags && card.tags.length > 0) ? card.tags : [];
    const maxTags = 2;
    const extraCount = visibleTags.length - maxTags;
    const tagHTML = visibleTags.slice(0, maxTags).map(tag => {
      const displayText = typeof tag === 'string' ? tag : tag.raw || tag.normalized;
      return `<span class="px-2 py-1 rounded-full text-xs font-medium rc-chip-accent">${this.escapeHTML(displayText)}</span>`;
    }).join('');
    const extraHTML = extraCount > 0
      ? `<span class="px-2 py-1 rounded-full text-xs font-medium text-slate-400">+${extraCount}</span>`
      : '';

    return `
      <div class="received-card glass-panel p-6 rounded-[2rem] space-y-4"
           data-card-id="${card.uuid}"
           data-card-name="${this.escapeHTML(card.full_name)}"
           data-card-org="${this.escapeHTML(card.organization || '')}">
        <div class="flex items-start gap-4">
          ${this.renderCardThumbnail(card)}
          <div class="flex-1 min-w-0">
            <h3 class="text-lg font-black text-slate-900 line-clamp-2 tracking-tight">${this.highlightText(card.full_name, keyword)}</h3>
            ${card.organization ? `<p class="text-sm font-bold text-slate-600 truncate">${this.highlightText(card.organization, keyword)}</p>` : ''}
            ${card.organization_en ? `<p class="text-xs text-slate-500 truncate">${this.escapeHTML(card.organization_en)}</p>` : ''}
            ${aliasDisplay ? `<p class="text-xs text-slate-400 truncate italic">(${this.escapeHTML(aliasDisplay)})</p>` : ''}
            ${card.title ? `<p class="text-xs text-slate-500 truncate uppercase tracking-wider">${this.highlightText(card.title, keyword)}</p>` : ''}
          </div>
        </div>
        ${card.phone || card.email || card.website ? `
        <div class="space-y-2 text-sm text-slate-700">
          ${card.phone ? `<div class="flex items-center gap-2"><i data-lucide="phone" class="w-4 h-4 flex-shrink-0"></i><span class="truncate">${this.escapeHTML(card.phone)}</span></div>` : ''}
          ${card.email ? `<div class="flex items-center gap-2"><i data-lucide="mail" class="w-4 h-4 flex-shrink-0"></i><span class="truncate">${this.highlightText(card.email, keyword)}</span></div>` : ''}
          ${card.website ? `<div class="flex items-center gap-2"><i data-lucide="globe" class="w-4 h-4 flex-shrink-0"></i><span class="truncate">${this.escapeHTML(card.website)}</span></div>` : ''}
        </div>
        ` : ''}
        ${card.note ? `<p class="text-xs text-slate-500 italic truncate px-3 py-2 rounded-xl border border-white/20 rc-chip-glass">${this.escapeHTML(card.note)}</p>` : ''}
        ${card.tags && card.tags.length > 0 || card.related_contacts > 0 ? `
        <div class="flex flex-wrap gap-2">
          ${card.related_contacts > 0 ? `<span class="px-2 py-1 rounded-full text-xs font-medium rc-chip-blue">相關聯絡人: ${card.related_contacts} 人</span>` : ''}
          ${tagHTML}${extraHTML}
        </div>
        ` : ''}
        ${card.source === 'own' && !this.canShare ? '' : `<div class="pt-4 mt-4 border-t border-white/30 flex items-center justify-between gap-3">
          ${card.source === 'own' ? `
          <label class="inline-flex items-center cursor-pointer share-control">
            <input type="checkbox"
                   class="share-toggle sr-only"
                   data-card-uuid="${card.uuid}"
                   ${card.is_shared ? 'checked' : ''}>
            <div class="toggle-switch rc-toggle-switch${card.is_shared ? ' is-on' : ''}">
              <div class="toggle-slider rc-toggle-slider"></div>
            </div>
            <span class="ms-3 text-sm font-medium text-gray-900" data-i18n="share-with-users">分享給其他使用者</span>
          </label>
          ` : `
          <span class="inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold rc-badge-shared">
            分享者: ${this.escapeHTML(card.shared_by || '')}
          </span>
          `}
        </div>`}
        <div class="grid grid-cols-${card.source === 'own' ? '3' : '2'} gap-2">
          <button type="button" data-rc-action="view" data-uuid="${this.escapeAttr(card.uuid)}" class="card-action-btn py-3 px-4 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 rc-btn-accent">
            <i data-lucide="info" class="w-4 h-4"></i>
            <span data-i18n="view-card">查看</span>
          </button>
          ${card.source === 'own' ? `<button type="button" data-rc-action="edit" data-uuid="${this.escapeAttr(card.uuid)}" class="card-action-btn py-3 px-3 rounded-xl font-black transition-all flex items-center justify-center rc-btn-blue" title="編輯名片">
            <i data-lucide="edit" class="w-5 h-5"></i>
          </button>` : ''}
          <button type="button" data-rc-action="export-vcard" data-uuid="${this.escapeAttr(card.uuid)}" class="card-action-btn py-3 px-3 rounded-xl font-black transition-all flex items-center justify-center rc-btn-green" title="匯出 vCard">
            <i data-lucide="download" class="w-5 h-5"></i>
          </button>
          ${card.source === 'own' ? `<button type="button" data-rc-action="delete" class="card-action-btn py-2.5 px-3 rounded-xl font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 rc-btn-red">
            <i data-lucide="trash-2" class="w-4 h-4"></i>
            <span data-i18n="delete-card">刪除</span>
          </button>` : ''}
        </div>
      </div>
    `;
  },
  
  deleteCardFromElement(buttonElement) {
    const cardElement = buttonElement.closest('[data-card-id]');
    const uuid = cardElement.dataset.cardId;
    const fullName = cardElement.dataset.cardName;
    const organization = cardElement.dataset.cardOrg;
    
    this.deleteCard(uuid, fullName, organization);
  },
  
  viewCard(uuid) {
    this.openCardDetail(uuid);
  },
  
  async exportVCard(uuid) {
    try {
      // 1. 呼叫 vCard API
      const response = await fetch(`/api/user/received-cards/${uuid}/vcard`, {
        credentials: 'include'
      });

      if (!response.ok) {
        throw new Error('Failed to export vCard');
      }

      // 2. 取得檔案內容
      const blob = await response.blob();

      // 3. 取得檔名（從 Content-Disposition header，處理 UTF-8 編碼）
      const contentDisposition = response.headers.get('Content-Disposition');
      let filename = 'contact.vcf';

      if (contentDisposition) {
        // 嘗試解析 filename*=UTF-8''encoded_name 格式
        const filenameStarMatch = contentDisposition.match(/filename\*=UTF-8''(.+)/);
        if (filenameStarMatch) {
          filename = decodeURIComponent(filenameStarMatch[1]);
        } else {
          // 回退到 filename="name" 格式
          const filenameMatch = contentDisposition.match(/filename="?([^"]+)"?/);
          if (filenameMatch) {
            filename = filenameMatch[1];
          }
        }
      }

      // 4. 設備檢測與平台特定處理
      const userAgent = navigator.userAgent || '';
      // iPadOS 13+ reports a Macintosh UA, so also check touch support
      const isIOS = /iPad|iPhone|iPod/.test(userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const isAndroid = /Android/i.test(userAgent);

      // iOS: 使用 blob URL 打開系統通訊錄（避免 await 後 window.open 與 data: URL 被阻擋）
      if (isIOS) {
        const vcardBlob = new Blob([blob], { type: 'text/vcard;charset=utf-8' });
        const vcardUrl = URL.createObjectURL(vcardBlob);
        const a = document.createElement('a');
        a.href = vcardUrl;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(vcardUrl), 60000);
        showToast('請選擇「加入聯絡資訊」', 'success');
        return;
      }

      // Android: 嘗試 Contact Picker API，失敗則降級為下載
      if (isAndroid) {
        // 檢查 Contact Picker API 支援
        const hasContactsAPI = 'contacts' in navigator && 'ContactsManager' in window;

        if (hasContactsAPI) {
          try {
            // 注意：Contact Picker API 僅支援讀取，不支援寫入
            // 因此 Android 仍然使用下載方式，但保留 API 檢測邏輯以備未來擴展
            throw new Error('Contact Picker API does not support writing contacts');
          } catch {
            // 降級為下載
          }
        }

        // Android 下載流程（與 Desktop 相同）
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('已開始下載，請在裝置上完成加入通訊錄', 'success');
        return;
      }

      // Desktop: 原有下載行為
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      showToast('已開始下載，請在裝置上完成加入通訊錄', 'success');
    } catch (_error) {
      showToast('匯出失敗', 'error');
    }
  },

  async shareCard(uuid) {
    const csrfToken = sessionStorage.getItem('csrfToken');

    const response = await fetch(`${API_BASE}/api/user/received-cards/${uuid}/share`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...(csrfToken && { 'X-CSRF-Token': csrfToken })
      }
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      // Server shape is { error: { code, message } }; a nested object must not become "[object Object]"
      throw new Error(error?.error?.message || (typeof error?.error === 'string' ? error.error : '') || 'Failed to share card');
    }

    if (typeof showToast === 'function') {
      showToast('已分享給其他使用者', 'success');
    }
  },

  async unshareCard(uuid) {
    const csrfToken = sessionStorage.getItem('csrfToken');

    const response = await fetch(`${API_BASE}/api/user/received-cards/${uuid}/share`, {
      method: 'DELETE',
      credentials: 'include',
      headers: {
        ...(csrfToken && { 'X-CSRF-Token': csrfToken })
      }
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      // Server shape is { error: { code, message } }; a nested object must not become "[object Object]"
      throw new Error(error?.error?.message || (typeof error?.error === 'string' ? error.error : '') || 'Failed to unshare card');
    }

    if (typeof showToast === 'function') {
      showToast('已取消分享', 'success');
    }
  },

  async showQRCode(uuid) {
    try {
      // 檢查 QRCode 函式庫是否載入
      if (typeof QRCode === 'undefined') {
        showToast('QR Code 功能載入中，請稍後再試', 'error');
        return;
      }

      // 1. 取得 vCard 資料
      const response = await fetch(`/api/user/received-cards/${uuid}/vcard`, {
        credentials: 'include'
      });

      if (!response.ok) {
        throw new Error('Failed to get vCard');
      }

      const vCardText = await response.text();

      // 2. 清空容器
      const qrCodeContainer = document.getElementById('qrCodeContainer');
      if (!qrCodeContainer) {
        throw new Error('QR Code container not found');
      }
      qrCodeContainer.innerHTML = '';

      // 3. 生成 QR Code
      new QRCode(qrCodeContainer, {
        text: vCardText,
        width: 256,
        height: 256,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.H
      });

      // 4. 顯示 Modal
      const modal = document.getElementById('qrCodeModal');
      if (modal) {
        modal.classList.remove('hidden');
      }

      // 5. 初始化 icons
      if (window.lucide) {
        window.lucide.createIcons();
      }

    } catch (error) {
      showToast('生成 QR Code 失敗：' + error.message, 'error');
    }
  },

  downloadQRCode() {
    try {
      // 1. 取得 QR Code canvas
      const canvas = document.querySelector('#qrCodeContainer canvas');
      if (!canvas) {
        throw new Error('QR Code not found');
      }

      // 2. 轉換為 PNG
      canvas.toBlob((blob) => {
        if (!blob) {
          throw new Error('Failed to create blob');
        }

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'qrcode.png';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        if (typeof showToast === 'function') {
          showToast('QR Code 已下載', 'success');
        }
      });
    } catch (_error) {
      if (typeof showToast === 'function') {
        showToast('下載失敗', 'error');
      }
    }
  },

  closeQRCodeModal() {
    const modal = document.getElementById('qrCodeModal');
    if (modal) {
      modal.classList.add('hidden');
    }

    // 清空 QR Code
    const qrCodeContainer = document.getElementById('qrCodeContainer');
    if (qrCodeContainer) {
      qrCodeContainer.innerHTML = '';
    }
  },

  // Card Detail Modal
  async openCardDetail(uuid) {
    try {
      // 從已載入的 cards 陣列中找到卡片
      const card = this.allCards.find(c => c.uuid === uuid) || this.cards.find(c => c.uuid === uuid);
      if (!card) {
        showToast('找不到名片', 'error');
        return;
      }

      // 解析 AI sources JSON
      if (card.ai_sources_json && typeof card.ai_sources_json === 'string') {
        try {
          card.sources = JSON.parse(card.ai_sources_json);
        } catch (_e) {
          // Silently fallback to empty array
          card.sources = [];
        }
      } else {
        card.sources = [];
      }

      // 渲染基本資訊（含稱謂和後綴）
      let fullName = card.full_name || '';
      if (card.name_prefix) fullName = card.name_prefix + ' ' + fullName;
      if (card.name_suffix) fullName = fullName + ', ' + card.name_suffix;
      document.getElementById('detail-name').textContent = fullName;
      
      // Parse organization_alias
      let aliasDisplay = '';
      if (card.organization_alias) {
        try {
          const aliases = typeof card.organization_alias === 'string' && card.organization_alias.startsWith('[')
            ? JSON.parse(card.organization_alias)
            : card.organization_alias;
          aliasDisplay = Array.isArray(aliases) ? aliases.join(', ') : aliases;
        } catch {
          aliasDisplay = card.organization_alias;
        }
      }
      
      // 公司和部門並存顯示（含雙語和別名）
      let orgParts = [];
      if (card.organization) orgParts.push(card.organization);
      if (card.organization_en) orgParts.push(`(${card.organization_en})`);
      if (aliasDisplay) orgParts.push(`(${aliasDisplay})`);
      if (card.department) orgParts.push(`- ${card.department}`);
      document.getElementById('detail-org').textContent = orgParts.join(' ');

      // 渲染可選欄位
      this.renderDetailField('title', card.title);
      this.renderDetailField('phone', card.phone);
      this.renderDetailField('email', card.email);
      this.renderDetailField('website', card.website, true);
      this.renderDetailField('address', card.address);
      this.renderDetailField('note', card.note);
      this.renderDetailSocial(card.social_links);
      
      // 渲染更新時間
      if (card.updated_at) {
        const updatedDate = new Date(parseInt(card.updated_at));
        const formatted = updatedDate.toLocaleString('zh-TW', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        });
        this.renderDetailField('updated', `最後更新：${formatted}`);
      }

      // Reset advanced intelligence UI for the currently opened card.
      const advancedIntelButton = document.querySelector('[data-action="advanced-intel-person"]');
      if (advancedIntelButton) {
        advancedIntelButton.dataset.uuid = uuid;
        advancedIntelButton.disabled = false;
        advancedIntelButton.textContent = '查個人';
      }
      const advancedIntelResult = document.getElementById('advanced-intel-result');
      const advancedIntelError = document.getElementById('advanced-intel-error');
      if (advancedIntelResult) { advancedIntelResult.textContent = ''; advancedIntelResult.classList.add('hidden'); }
      if (advancedIntelError) { advancedIntelError.textContent = ''; advancedIntelError.classList.add('hidden'); }
      // Advanced intelligence is temporarily disabled; keep the loader for restoration.

      // 渲染 AI 狀態（根據 sources 判斷）
      this.renderAIStatus(card);

      // 渲染公司摘要
      this.renderAISummaries(card);

      // 綁定按鈕事件
      const editBtn = document.getElementById('detail-edit-btn');
      const exportBtn = document.getElementById('detail-export-btn');
      
      if (editBtn) {
        editBtn.onclick = () => {
          this.closeCardDetailModal();
          this.openEditModal(uuid);
        };
      }
      
      if (exportBtn) {
        exportBtn.onclick = () => {
          this.exportVCard(uuid);
        };
      }

      // 顯示 Modal
      const modal = document.getElementById('cardDetailModal');
      if (modal) {
        modal.classList.remove('hidden');
      }

      // 初始化 Lucide icons
      if (window.lucide) {
        window.lucide.createIcons();
      }

    } catch (_error) {
      showToast('載入失敗', 'error');
    }
  },

  // ---- Social links (received_cards.social_links JSON: {platform: url/id}) ----
  SOCIAL_FIELDS, parseSocialLinks, renderSocialInputs, readSocialInputs,

  renderDetailSocial(value) {
    const container = document.getElementById('detail-social-container');
    const list = document.getElementById('detail-social');
    if (!container || !list) return;
    const links = this.parseSocialLinks(value);
    list.textContent = '';
    for (const [key, label] of this.SOCIAL_FIELDS) {
      const v = links[key];
      if (typeof v !== 'string' || !v) continue;
      const li = document.createElement('li');
      li.append(`${label}: `);
      if (/^https?:\/\//i.test(v)) {
        const a = document.createElement('a');
        a.href = v;
        a.textContent = v;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'text-blue-600 hover:underline break-all';
        li.appendChild(a);
      } else {
        li.append(v);
      }
      list.appendChild(li);
    }
    container.classList.toggle('hidden', list.children.length === 0);
  },

  renderDetailField(fieldName, value, isLink = false) {
    const container = document.getElementById(`detail-${fieldName}-container`);
    const element = document.getElementById(`detail-${fieldName}`);

    if (!container || !element) {
      return;
    }

    if (value) {
      if (isLink) {
        // Only http(s) becomes a link; anything else (javascript:, data: …) stays plain text.
        if (/^https?:\/\//i.test(value)) {
          element.href = value;
        } else {
          element.removeAttribute('href');
        }
        element.textContent = value;
      } else {
        element.textContent = value;
      }
      container.classList.remove('hidden');
    } else {
      container.classList.add('hidden');
    }
  },

  renderAIStatus(card) {
    const container = document.getElementById('ai-status-container');
    if (!container) return;

    // 清空容器
    container.innerHTML = '';

    // 直接根據 ai_status 判斷
    if (card.ai_status !== 'completed') return;

    // 創建 badge
    const badge = document.createElement('div');
    badge.style.cssText = 'display: inline-flex; align-items: center; padding: 0.5rem 1rem; border-radius: 9999px; font-size: 0.875rem; font-weight: 700; background-color: #d1fae5; color: #065f46;';

    const text = document.createElement('span');
    text.textContent = '已使用外部資訊補全';

    badge.appendChild(text);
    container.appendChild(badge);
  },

  renderAISummaries(card) {
    const aiContainer = document.getElementById('ai-summaries-container');
    const companySection = document.getElementById('company-summary-section');
    const companyText = document.getElementById('company-summary-text');
    const personalSection = document.getElementById('personal-summary-section');
    const personalText = document.getElementById('personal-summary-text');
    const sourcesContainer = document.getElementById('sources-container');
    const sourcesList = document.getElementById('sources-list');

    let hasAnySummary = false;

    // 顯示組織摘要
    if (card.company_summary && companySection && companyText) {
      companyText.textContent = card.company_summary;
      companySection.classList.remove('hidden');
      hasAnySummary = true;
    } else if (companySection) {
      companySection.classList.add('hidden');
    }

    // 顯示個人摘要
    if (card.personal_summary && personalSection && personalText) {
      personalText.textContent = card.personal_summary;
      personalSection.classList.remove('hidden');
      hasAnySummary = true;
    } else if (personalSection) {
      personalSection.classList.add('hidden');
    }

    // 顯示 AI 摘要容器
    if (aiContainer) {
      if (hasAnySummary) {
        // U7: 常駐 AI 提醒（只加一次）
        if (!aiContainer.querySelector('.ai-disclaimer')) {
          const disclaimer = document.createElement('p');
          disclaimer.className = 'ai-disclaimer text-xs text-slate-500 italic mb-2';
          disclaimer.textContent = 'AI 生成內容，可能有誤，請核對後使用。';
          aiContainer.insertBefore(disclaimer, aiContainer.firstChild);
        }
        aiContainer.classList.remove('hidden');
      } else {
        aiContainer.classList.add('hidden');
      }
    }

    // 顯示參考來源（如果有任何摘要）
    if (hasAnySummary && card.sources && card.sources.length > 0) {
      if (sourcesList) {
        sourcesList.innerHTML = '';

        card.sources.forEach(s => {
          // 驗證 URL scheme（只允許 https）
          let url = s.uri;
          try {
            const parsed = new URL(url);
            if (parsed.protocol !== 'https:') {
              url = '#';
            }
          } catch {
            url = '#';
          }

          // 使用 createElement 避免 XSS
          const li = document.createElement('li');
          const a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = s.title;
          a.style.cssText = 'color: #2563eb; text-decoration: underline;';
          li.appendChild(a);
          sourcesList.appendChild(li);
        });
      }

      if (sourcesContainer) {
        sourcesContainer.classList.remove('hidden');
      }
    } else if (sourcesContainer) {
      sourcesContainer.classList.add('hidden');
    }
  },

  async enrichCardInfo(uuid) {
    try {
      // 顯示進度覆蓋層
      this.showEnrichProgress('🔍 步驟 1/3：搜尋公司資訊...', 33);

      // 取得卡片資料
      const card = this.allCards.find(c => c.uuid === uuid) || this.cards.find(c => c.uuid === uuid);
      if (!card) {
        this.hideEnrichProgress();
        showToast('找不到名片', 'error');
        return;
      }

      // 呼叫 Enrich API
      const enrichResult = await ReceivedCardsAPI.call('/api/user/received-cards/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          card_uuid: uuid,
          organization: card.organization,
          full_name: card.full_name,
          title: card.title
        })
      });

      // 步驟 2: 驗證來源
      this.showEnrichProgress('✓ 步驟 2/3：驗證資料來源...', 66);
      
      // 處理 jsonResponse 包裝
      const enrichData = enrichResult.data || enrichResult;
      
      // 驗證 AI 來源：無來源則不採信
      if (!enrichData.sources || enrichData.sources.length === 0) {
        this.hideEnrichProgress();
        showToast('此名片無法補齊（AI 無法找到可靠來源）', 'error');
        return;
      }

      // 步驟 3: 回填資料
      this.showEnrichProgress('✓ 步驟 3/3：回填資料到表單...', 100);
      
      // 關閉詳情 Modal，開啟編輯 Modal
      this.closeCardDetailModal();
      this.openEditModal(uuid);
      
      // 等待 Modal 開啟和表單渲染
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // 回填 AI 補齊的資料到編輯表單（只填空白欄位）
      const form = document.getElementById('editCardForm');
      if (!form) {
        this.hideEnrichProgress();
        return;
      }
      
      // 只回填空白欄位
      if (enrichData.organization_en && !form.elements.organization_en?.value) {
        form.elements.organization_en.value = enrichData.organization_en;
      }
      if (enrichData.organization_alias && !form.elements.organization_alias?.value) {
        form.elements.organization_alias.value = enrichData.organization_alias;
      }
      if (enrichData.website && !form.elements.website?.value) {
        form.elements.website.value = enrichData.website;
      }
      if (enrichData.address && !form.elements.address?.value) {
        form.elements.address.value = enrichData.address;
      }
      
      // AI 摘要欄位（總是回填，因為是 AI 生成的核心價值）
      if (enrichData.company_summary && form.elements.company_summary) {
        form.elements.company_summary.value = enrichData.company_summary;
      }
      if (enrichData.personal_summary && form.elements.personal_summary) {
        form.elements.personal_summary.value = enrichData.personal_summary;
      }
      
      // 儲存 AI 來源到表單 dataset（供儲存時使用）
      if (enrichData.sources) {
        form.dataset.aiSources = JSON.stringify(enrichData.sources);
      }
      form.dataset.aiStatus = 'completed';
      
      this.hideEnrichProgress();
      showToast('✓ AI 資訊已回填，請確認後儲存', 'success');

    } catch (_error) {
      this.hideEnrichProgress();
      showToast('補齊失敗，請稍後再試', 'error');
    }
  },
  
  showEnrichProgress(message, progress) {
    let overlay = document.getElementById('enrich-progress-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'enrich-progress-overlay';
      overlay.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.7); z-index: 9999; display: flex; align-items: center; justify-content: center;';
      overlay.innerHTML = `
        <div class="rc-progress-card">
          <div class="rc-progress-msg" id="enrich-progress-message"></div>
          <div class="rc-progress-track">
            <div class="rc-progress-bar" id="enrich-progress-bar"></div>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
    }
    
    const messageEl = document.getElementById('enrich-progress-message');
    const barEl = document.getElementById('enrich-progress-bar');
    if (messageEl) messageEl.textContent = message;
    if (barEl) barEl.style.width = progress + '%';
    overlay.classList.remove('hidden');
  },
  
  hideEnrichProgress() {
    const overlay = document.getElementById('enrich-progress-overlay');
    if (overlay) {
      overlay.remove();
    }
  },

  closeCardDetailModal() {
    const result = document.getElementById('advanced-intel-result');
    const error = document.getElementById('advanced-intel-error');
    if (result) { result.textContent = ''; result.classList.add('hidden'); }
    if (error) { error.textContent = ''; error.classList.add('hidden'); }
    const modal = document.getElementById('cardDetailModal');
    if (modal) {
      modal.classList.add('hidden');
    }
  },

  bindCardDetailModalEvents() {
    // 關閉按鈕
    const closeBtn = document.getElementById('closeCardDetail');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this.closeCardDetailModal());
    }

    // 點擊背景關閉
    const modal = document.getElementById('cardDetailModal');
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target.id === 'cardDetailModal') {
          this.closeCardDetailModal();
        }
      });
    }

    // ESC 鍵關閉
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const modal = document.getElementById('cardDetailModal');
        if (modal && !modal.classList.contains('hidden')) {
          this.closeCardDetailModal();
        }
      }
    });
  },
  
  async deleteCard(uuid, fullName, organization) {
    const confirmed = await this.showDeleteConfirmModal(uuid, fullName, organization);
    if (!confirmed) return;
    
    const cardElement = document.querySelector(`[data-card-id="${uuid}"]`);
    const cardHTML = cardElement ? cardElement.outerHTML : '';
    
    if (cardElement) {
      cardElement.remove();
    }
    
    try {
      await ReceivedCardsAPI.deleteCard(uuid);
      
      if (typeof showToast === 'function') {
        showToast('名片已刪除', 'success');
      }
    } catch (error) {
      const grid = document.getElementById('cards-grid');
      grid.insertAdjacentHTML('beforeend', cardHTML);
      
      if (typeof showToast === 'function') {
        showToast(`刪除失敗：${error.message}`, 'error');
      }
      
      if (typeof window.initIcons === 'function') {
        window.initIcons();
      }
    }
  },
  
  async showDeleteConfirmModal(uuid, fullName, organization) {
    return new Promise((resolve) => {
      const modal = document.getElementById('delete-confirm-modal');
      const cardInfo = document.getElementById('delete-card-info');
      const cancelBtn = document.getElementById('delete-cancel-btn');
      const confirmBtn = document.getElementById('delete-confirm-btn');
      
      cardInfo.textContent = `${fullName}${organization ? ' - ' + organization : ''}`;
      
      const handleCancel = () => {
        modal.classList.add('hidden');
        resolve(false);
        cleanup();
      };
      
      const handleConfirm = () => {
        modal.classList.add('hidden');
        resolve(true);
        cleanup();
      };
      
      const cleanup = () => {
        cancelBtn.removeEventListener('click', handleCancel);
        confirmBtn.removeEventListener('click', handleConfirm);
      };
      
      cancelBtn.addEventListener('click', handleCancel);
      confirmBtn.addEventListener('click', handleConfirm);
      
      modal.classList.remove('hidden');
    });
  },
  
  escapeHTML(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  },

  // ==================== Edit Card Functions ====================

  openEditModal(cardUuid) {
    const card = this.allCards.find(c => c.uuid === cardUuid);
    if (!card) {
      return;
    }

    const form = document.getElementById('editCardForm');
    if (!form) {
      return;
    }

    // Parse organization_alias for editing
    let aliasValue = '';
    if (card.organization_alias) {
      try {
        const aliases = typeof card.organization_alias === 'string' && card.organization_alias.startsWith('[')
          ? JSON.parse(card.organization_alias)
          : card.organization_alias;
        aliasValue = Array.isArray(aliases) ? aliases.join(', ') : aliases;
      } catch {
        aliasValue = card.organization_alias;
      }
    }

    // 填充表單
    form.elements.name_prefix.value = card.name_prefix || '';
    form.elements.name.value = card.full_name || '';
    form.elements.name_suffix.value = card.name_suffix || '';
    form.elements.organization.value = card.organization || '';
    form.elements.organization_en.value = card.organization_en || '';
    form.elements.organization_alias.value = aliasValue;
    form.elements.department.value = card.department || '';
    form.elements.title.value = card.title || '';
    form.elements.email.value = card.email || '';
    form.elements.phone.value = card.phone || '';
    form.elements.website.value = card.website || '';
    form.elements.address.value = card.address || '';
    form.elements.notes.value = card.note || '';
    this.renderSocialInputs('edit-social-links', 'edit-social', card.social_links);
    
    // AI 生成的摘要欄位
    if (form.elements.company_summary) {
      form.elements.company_summary.value = card.company_summary || '';
    }
    if (form.elements.personal_summary) {
      form.elements.personal_summary.value = card.personal_summary || '';
    }

    // 儲存 card_uuid
    form.dataset.cardUuid = cardUuid;
    
    // 清除之前的 AI 資料
    delete form.dataset.companySummary;
    delete form.dataset.aiSources;
    delete form.dataset.aiStatus;

    // 顯示 Modal
    const modal = document.getElementById('editCardModal');
    if (modal) {
      modal.classList.remove('hidden');

      // Re-init icons after modal is visible
      if (typeof window.initIcons === 'function') {
        window.initIcons();
      }
    }
  },

  closeEditModal() {
    const modal = document.getElementById('editCardModal');
    if (modal) {
      modal.classList.add('hidden');
    }

    // 重置表單
    const form = document.getElementById('editCardForm');
    if (form) {
      form.reset();
      delete form.dataset.cardUuid;
    }
  },

  validateEditForm(formData) {
    const errors = [];

    // 姓名必填
    if (!formData.name.trim()) {
      errors.push('姓名為必填欄位');
    }

    // Email 格式驗證
    if (formData.email && !this.isValidEmail(formData.email)) {
      errors.push('Email 格式不正確');
    }

    // 網站格式驗證
    if (formData.website && !this.isValidURL(formData.website)) {
      errors.push('網站格式不正確');
    }

    return errors;
  },

  isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  },

  isValidURL(url) {
    try {
      const { protocol } = new URL(url);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  },

  async handleEditFormSubmit(e) {
    e.preventDefault();

    const form = e.target;
    const cardUuid = form.dataset.cardUuid;

    if (!cardUuid) {
      return;
    }

    // 收集表單資料
    const formData = {
      name_prefix: form.elements.name_prefix.value.trim(),
      name: form.elements.name.value.trim(),
      name_suffix: form.elements.name_suffix.value.trim(),
      organization: form.elements.organization.value.trim(),
      organization_en: form.elements.organization_en?.value.trim() || '',
      organization_alias: form.elements.organization_alias?.value.trim() || '',
      department: form.elements.department.value.trim(),
      title: form.elements.title.value.trim(),
      email: form.elements.email.value.trim(),
      phone: form.elements.phone.value.trim(),
      website: form.elements.website.value.trim(),
      address: form.elements.address.value.trim(),
      notes: form.elements.notes.value.trim(),
      social_links: this.readSocialInputs('edit-social'),
      company_summary: form.elements.company_summary?.value.trim() || '',
      personal_summary: form.elements.personal_summary?.value.trim() || ''
    };

    // 驗證
    const errors = this.validateEditForm(formData);
    if (errors.length > 0) {
      if (typeof showToast === 'function') {
        showToast(errors.join('\n'), 'error');
      }
      return;
    }

    try {
      // 準備更新資料
      const updateData = {
        name_prefix: formData.name_prefix,
        full_name: formData.name,
        name_suffix: formData.name_suffix,
        organization: formData.organization,
        organization_en: formData.organization_en,
        organization_alias: formData.organization_alias,
        department: formData.department,
        title: formData.title,
        email: formData.email,
        phone: formData.phone,
        website: formData.website,
        address: formData.address,
        note: formData.notes,
        social_links: formData.social_links,
        company_summary: formData.company_summary || null,
        personal_summary: formData.personal_summary || null
      };
      
      // 如果有 AI 補齊的資料，一併更新
      if (form.dataset.companySummary) {
        updateData.company_summary = form.dataset.companySummary;
      }
      if (form.dataset.aiSources) {
        updateData.ai_sources_json = form.dataset.aiSources;
      }
      if (form.dataset.aiStatus) {
        updateData.ai_status = form.dataset.aiStatus;
      }
      
      // 更新名片（使用 PATCH 支援 AI 欄位）
      await ReceivedCardsAPI.call(`/api/user/received-cards/${cardUuid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData)
      });

      // 關閉 Modal
      this.closeEditModal();

      // 重新載入名片列表
      await this.loadCards();

      if (typeof showToast === 'function') {
        showToast('名片已更新', 'success');
      }
    } catch (_error) {
      if (typeof showToast === 'function') {
        showToast('更新失敗，請稍後再試', 'error');
      }
    }
  },

  show() {
    document.getElementById('view-selection').classList.add('hidden');
    document.getElementById('view-received-cards').classList.remove('hidden');
    this.init();
  },
  
  hide() {
    document.getElementById('view-received-cards').classList.add('hidden');
    document.getElementById('view-selection').classList.remove('hidden');
  }
};

// eslint-disable-next-line no-unused-vars -- Called from HTML onclick
function showReceivedCards() {
  ReceivedCards.show();
}

// eslint-disable-next-line no-unused-vars -- Called from HTML onclick
function backToSelection() {
  ReceivedCards.hide();
}

export {
  ReceivedCards, CardUploadStateMachine, showReceivedCards, backToSelection,
  isHEIC, compressImageWithCancellation, fileToBase64, generateIdempotencyKey
};

