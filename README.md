---
title: Devsil Social Media Content Generation LinkedIn
emoji: 🚀
colorFrom: green
colorTo: blue
sdk: gradio
sdk_version: 5.20.0
app_file: app.py
pinned: false
---

# AI Social Media Content Generation & Auto-Publishing Automation

End-to-end **n8n + AI + Playwright** automation built for **Devsil** that turns a short plain-text description (with or without an uploaded photo) into agency-grade social media designs, verifies layout geometry and visual readability automatically, self-heals CSS issues in a feedback loop, writes human-style captions, and publishes directly to **LinkedIn**.

---

## System Architecture

1. **Input Trigger (`n8n Form`)**: Accepts a short event/update description, design mode (`Full CSS Poster` or `Own Image`), and an optional photo upload.
2. **AI Creative Planner (`Groq - openai/gpt-oss-120b`)**: Classifies post type (`meeting`, `delivery`, `experience`, `announcement`), tone, headline, highlight phrase, and layout theme.
3. **Dual Design Modes**:
   - **Way 1 — User's Own Photo (`Vision Safe-Area Overlay`)**: Multimodal Vision (`qwen/qwen3.8-27b`) detects human faces (`clear_areas`) and open regions (`safe_areas`), choosing either a dark frosted glass card or a solid split side-panel so faces are never covered.
   - **Way 2 — Full CSS Poster**: Generates a complete `1200x627` HTML/CSS poster using `Plus Jakarta Sans`, Devsil brand colors (`#25B8B8`, `#042F35`, `#0D6E73`), and post-type-specific layouts.
4. **Playwright Renderer & Geometry Overlap Checker (`devsil-renderer` microservice)**:
   - Renders HTML/CSS in headless Chromium at exact pixel dimensions (`1200x627`).
   - Injects official Devsil logo (`__DEVSIL_LOGO__`) and uploaded photo (`__USER_IMAGE__`).
   - Mathematically verifies via `getBoundingClientRect()` that all text and logo elements stay inside canvas bounds, have zero text overflow/clipping, do not overlap each other, and never intersect protected `clear_areas` (faces).
5. **Multimodal Vision Quality Gate & Self-Healing Loop**:
   - Vision AI reviews the rendered PNG for contrast, visual spacing, and human-designer quality.
   - If either code geometry or vision checks fail, `AI Fix CSS` automatically repairs the HTML/CSS and re-verifies (up to 3 attempts; halts safely if unresolved).
6. **Human-Style Captioning & Live Publishing**:
   - Generates natural, non-cliché LinkedIn copy and publishes the verified PNG + caption via **LinkedIn OAuth2 API**.

---

## Microservice Endpoints (`server.js`)

### `GET /health`
Health check endpoint for Docker / Render.
```json
{ "status": "ok", "service": "devsil-renderer" }
```

### `POST /render-and-check`
Renders HTML/CSS to PNG and runs all DOM bounding-box & clear-area checks.

**Request Body:**
```json
{
  "html": "<!DOCTYPE html>...",
  "width": 1200,
  "height": 627,
  "user_image_base64": "",
  "user_image_mime": "image/png",
  "clear_areas": []
}
```

**Response:**
```json
{
  "passed": true,
  "errors": [],
  "checked_elements": [],
  "width": 1200,
  "height": 627,
  "attempt": 1,
  "clean_html": "<!DOCTYPE html>...",
  "image_base64": "<base64-png>",
  "mime_type": "image/png"
}
```

---

## Local Development

```bash
npm install
npx playwright install chromium
npm start
```

Run local verification test:
```bash
node test-local.js
```

---

## Deployment (Render.com with Docker)

1. Push this repository to GitHub.
2. On [Render.com](https://render.com), click **New +** -> **Web Service** and connect this GitHub repo.
3. Runtime will automatically detect **Docker** (`Dockerfile`). Choose the **Free** plan and deploy.
4. Set your n8n **`Render & Check Geometry`** node URL to:
   `https://<your-service-name>.onrender.com/render-and-check`
   *(Recommended n8n HTTP Request Timeout: `90000` ms to handle free-tier cold starts.)*
