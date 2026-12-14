const express = require('express');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const app = express();
app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const DEFAULT_WEBHOOK_URL =
  process.env.N8N_WEBHOOK_URL ||
  'https://n8n.srv1037863.hstgr.cloud/webhook/devsil-generate';
let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage'
      ]
    });
  }
  const browser = await browserPromise;
  if (!browser.isConnected()) {
    browserPromise = null;
    return getBrowser();
  }
  return browser;
}

function loadDefaultLogoDataUri() {
  const pngPath = path.join(__dirname, 'assets', 'logo.png');
  if (fs.existsSync(pngPath)) {
    const buf = fs.readFileSync(pngPath);
    return `data:image/png;base64,${buf.toString('base64')}`;
  }
  const svgPath = path.join(__dirname, 'assets', 'devsil-logo.svg');
  if (fs.existsSync(svgPath)) {
    const buf = fs.readFileSync(svgPath);
    return `data:image/svg+xml;base64,${buf.toString('base64')}`;
  }
  return '';
}

function normalizeDataUri(raw, fallbackMime = 'image/png') {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('data:')) return trimmed;
  return `data:${fallbackMime};base64,${trimmed}`;
}

function cleanHtml(rawHtml) {
  if (typeof rawHtml !== 'string') return '';
  let html = rawHtml.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = html.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    html = fenceMatch[1].trim();
  }
  return html;
}

function normalizeClearAreas(rawAreas, canvasW, canvasH) {
  if (!Array.isArray(rawAreas)) return [];
  return rawAreas
    .map((area, idx) => {
      if (!area || typeof area !== 'object') return null;

      let left, top, w, h;
      if (area.x !== undefined && area.y !== undefined && area.width !== undefined && area.height !== undefined) {
        left = Number(area.x);
        top = Number(area.y);
        w = Number(area.width);
        h = Number(area.height);
      } else if (area.x_min !== undefined && area.y_min !== undefined && area.x_max !== undefined && area.y_max !== undefined) {
        left = Number(area.x_min);
        top = Number(area.y_min);
        w = Number(area.x_max) - left;
        h = Number(area.y_max) - top;
      } else {
        return null;
      }

      if ([left, top, w, h].some((n) => Number.isNaN(n))) return null;

      const isPercent =
        area.unit === 'percent' ||
        (area.unit !== 'px' && left <= 100 && top <= 100 && w <= 100 && h <= 100);

      if (isPercent) {
        left = (left / 100) * canvasW;
        top = (top / 100) * canvasH;
        w = (w / 100) * canvasW;
        h = (h / 100) * canvasH;
      }

      return {
        label: area.label || `clear_area_${idx + 1}`,
        left,
        top,
        right: left + w,
        bottom: top + h
      };
    })
    .filter(Boolean);
}

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'devsil-renderer',
    webhook_url: DEFAULT_WEBHOOK_URL
  });
});

app.post('/api/generate', async (req, res) => {
  const {
    description,
    mode = 'Full CSS Poster',
    image_base64 = '',
    image_mime = 'image/png',
    image_name = 'upload.png',
    webhook_override = ''
  } = req.body || {};

  if (!description || !String(description).trim()) {
    return res.status(400).json({ success: false, error: 'Please enter a short post description.' });
  }

  if (mode === 'Own Image' && !image_base64) {
    return res.status(400).json({ success: false, error: 'Please upload a photo for Own Image mode.' });
  }

  const targetUrl = (webhook_override && webhook_override.trim()) || DEFAULT_WEBHOOK_URL;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 150000);

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: String(description).trim(),
        mode,
        image_base64,
        image_mime,
        image_name
      }),
      signal: controller.signal
    });

    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = { raw: text };
    }

    if (!response.ok) {
      const errMsg =
        data?.error ||
        data?.message ||
        (typeof data?.raw === 'string' && data.raw.slice(0, 300)) ||
        `n8n webhook returned HTTP ${response.status}`;
      return res.status(response.status).json({ success: false, error: errMsg });
    }

    return res.json({
      success: true,
      ...(Array.isArray(data) ? data[0] : data)
    });
  } catch (err) {
    const msg =
      err.name === 'AbortError'
        ? 'Request timed out after 150s while waiting for workflow completion.'
        : err.message || 'Failed to connect to n8n webhook.';
    return res.status(502).json({ success: false, error: msg });
  } finally {
    clearTimeout(timer);
  }
});

app.post('/render-and-check', async (req, res) => {
  const {
    html: rawHtml,
    width = 1200,
    height = 627,
    attempt = 1,
    clear_areas: rawClearAreas = [],
    user_image_base64 = '',
    user_image_mime = 'image/png',
    logo_base64 = ''
  } = req.body || {};

  const canvasW = Number(width) || 1200;
  const canvasH = Number(height) || 627;

  const templateHtml = cleanHtml(rawHtml);
  let html = templateHtml;
  if (!html) {
    return res.status(400).json({ passed: false, errors: ['Missing or empty html field'] });
  }

  const logoUri = logo_base64 ? normalizeDataUri(logo_base64, 'image/png') : loadDefaultLogoDataUri();
  const userImgUri = user_image_base64 ? normalizeDataUri(user_image_base64, user_image_mime) : '';

  html = html.replace(/\{\{\s*DEVSIL_LOGO\s*\}\}|__DEVSIL_LOGO__/g, logoUri);
  if (userImgUri) {
    html = html.replace(/\{\{\s*USER_IMAGE\s*\}\}|__USER_IMAGE__/g, userImgUri);
  }

  const clearAreas = normalizeClearAreas(rawClearAreas, canvasW, canvasH);

  let context;
  try {
    const browser = await getBrowser();
    context = await browser.newContext({
      viewport: { width: canvasW, height: canvasH },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();

    await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
    // Safety net: if the AI wrote an empty/broken logo src, force the real Devsil logo
    await page.evaluate((logoSrc) => {
      const candidates = Array.from(
        document.querySelectorAll('[data-check="logo"] img, img[alt*="devsil" i]')
      );
      candidates.forEach((img) => {
        const src = img.getAttribute('src') || '';
        if (!src || src.includes('DEVSIL_LOGO') || src.trim() === '') {
          img.setAttribute('src', logoSrc);
        }
      });
    }, logoUri);

    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      const imgs = Array.from(document.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((resolve) => {
                img.addEventListener('load', resolve, { once: true });
                img.addEventListener('error', resolve, { once: true });
              })
        )
      );
    });

    const checkResult = await page.evaluate(
      ({ w, h, clearRects }) => {
        const errors = [];
        const textNodes = Array.from(document.querySelectorAll('[data-check="text"]'));
        let logoNodes = Array.from(document.querySelectorAll('[data-check="logo"]'));

        if (logoNodes.length === 0) {
          logoNodes = Array.from(document.querySelectorAll('img[alt*="devsil" i]'));
        }

        if (textNodes.length === 0) {
          errors.push('No [data-check="text"] elements found in HTML.');
        }

        // Broken image check (e.g. missing logo)
        Array.from(document.querySelectorAll('img')).forEach((img, i) => {
          if (!img.complete || img.naturalWidth === 0) {
            errors.push(`img#${i + 1} (${img.alt || 'no alt'}) failed to load (broken image).`);
          }
        });
        if (logoNodes.length === 0) {
          errors.push('No Devsil logo ([data-check="logo"]) found in HTML.');
        }

        const describeEl = (el, kind, index) => {
          const tag = el.tagName.toLowerCase();
          const txt = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 30);
          return txt ? `${kind}#${index + 1}<${tag}>("${txt}")` : `${kind}#${index + 1}<${tag}>`;
        };

        const boxes = [];
        const addElements = (nodes, kind) => {
          nodes.forEach((el, idx) => {
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;

            const label = describeEl(el, kind, idx);
            const style = window.getComputedStyle(el);

            // 1. Inside canvas bounds check
            if (rect.left < -1 || rect.top < -1 || rect.right > w + 1 || rect.bottom > h + 1) {
              errors.push(
                `${label} goes outside canvas (${Math.round(rect.left)},${Math.round(rect.top)} to ${Math.round(rect.right)},${Math.round(rect.bottom)} vs ${w}x${h}).`
              );
            }

            // 2. Text clipped/overflow inside its box
            if (kind === 'text' && style.display !== 'inline' && el.clientWidth > 0 && el.clientHeight > 0) {
              if (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) {
                errors.push(
                  `${label} is cut off or overflowing its box (scroll ${el.scrollWidth}x${el.scrollHeight} > client ${el.clientWidth}x${el.clientHeight}).`
                );
              }
            }

            boxes.push({
              el,
              kind,
              label,
              rect: {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom
              }
            });
          });
        };

        addElements(textNodes, 'text');
        addElements(logoNodes, 'logo');

        const overlaps = (a, b, tolerance = 1) =>
          a.left < b.right - tolerance &&
          a.right > b.left + tolerance &&
          a.top < b.bottom - tolerance &&
          a.bottom > b.top + tolerance;

        // 3. Element-to-element overlap check (skip parent-child wrappers)
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const A = boxes[i];
            const B = boxes[j];
            if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
            if (overlaps(A.rect, B.rect, 1)) {
              errors.push(`${A.label} overlaps with ${B.label}.`);
            }
          }
        }

        // 4. Clear areas protection check (faces, main subject, existing text)
        for (const box of boxes) {
          for (const area of clearRects) {
            if (overlaps(box.rect, area, 1)) {
              errors.push(`${box.label} covers protected clear area "${area.label}".`);
            }
          }
        }

        return {
          passed: errors.length === 0,
          errors,
          checked_elements: boxes.map((b) => ({
            kind: b.kind,
            label: b.label,
            left: Math.round(b.rect.left),
            top: Math.round(b.rect.top),
            right: Math.round(b.rect.right),
            bottom: Math.round(b.rect.bottom)
          }))
        };
      },
      { w: canvasW, h: canvasH, clearRects: clearAreas }
    );

    const pngBuffer = await page.screenshot({ type: 'png', fullPage: false });
    if (process.env.NODE_ENV !== 'production') {
      try {
        fs.writeFileSync(path.join(__dirname, 'last-render.png'), pngBuffer);
      } catch (_) {}
    }

    res.json({
      passed: checkResult.passed,
      errors: checkResult.errors,
      checked_elements: checkResult.checked_elements,
      width: canvasW,
      height: canvasH,
      attempt: Number(attempt) || 1,
      clean_html: templateHtml,
      image_base64: pngBuffer.toString('base64'),
      mime_type: 'image/png'
    });
  } catch (err) {
    console.error('Render error:', err);
    res.status(500).json({
      passed: false,
      errors: [err.message || 'Unknown render error']
    });
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`devsil-renderer listening on 0.0.0.0:${PORT}`);
});
