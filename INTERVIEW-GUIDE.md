# Interview Preparation Guide — AI Social Media Content & Publishing Automation

Use this guide before any technical or portfolio interview to explain **what you built, why you designed it this way, and what engineering challenges you solved**.

---

## 1. 30-Second Elevator Pitch (English)
> *"I built an end-to-end AI Social Media Design and Auto-Publishing system using **n8n, Groq LLMs, Multimodal Vision, Node.js, and Playwright**. Instead of using AI image generators that misspell text and distort brand logos, my system acts like a real creative agency: an LLM plans the post hierarchy and writes custom HTML/CSS at exact LinkedIn dimensions (`1200x627`), a headless Playwright microservice renders it to PNG and mathematically checks DOM bounding boxes for text clipping, overlap, and face protection, and a Multimodal Vision model acts as an Art Director in a self-healing retry loop before auto-publishing to LinkedIn via OAuth 2.0."*

### Roman Urdu Samajhne ke Liye:
- Aam AI image tools (jaise Midjourney/DALL-E) poster par spelling kharab kar dete hain aur company logo bigar dete hain.
- Is liye humne **HTML/CSS + Playwright Headless Browser** use kiya taake typography (`Plus Jakarta Sans`), exact `1200x627` size, aur official Devsil logo **100% pixel-perfect** aaye.
- Aur publish karne se pehle **2-layer quality gate** lagaya: (1) JavaScript DOM math se overlap/cut-text/face check, aur (2) Vision AI se contrast aur design score check — agar koi masla ho to AI khud CSS theek karke dubara test karta hai (self-healing loop).

---

## 2. Step-by-Step System Flow (How It Works)
1. **Frontend Studio (`Express + Vanilla JS`)**: User selects `Full CSS Poster` or `Own Image`, uploads an optional photo, writes a 1-line update, and triggers the n8n Webhook via a backend proxy (`/api/generate`).
2. **AI Creative Planner (`Groq - openai/gpt-oss-120b`)**: Classifies the event (`meeting`, `delivery`, `experience`, `announcement`) and outputs structured JSON (`badge_text`, `headline`, `highlight_word`, `subtext`, `layout_theme`).
3. **Conditional Branching (`Check Mode`)**:
   - **Way 1 (`Own Image`)**: Extracts binary photo -> calls Multimodal Vision (`qwen/qwen3.8-27b`) to find `clear_areas` (human faces) and `safe_areas` -> generates a frosted-glass or split side-panel HTML/CSS overlay that never covers faces.
   - **Way 2 (`Full CSS Poster`)**: Generates a full HTML/CSS editorial poster tailored to the post type.
4. **Playwright Renderer & Geometry Checker (`POST /render-and-check`)**:
   - Injects official brand logo (`__DEVSIL_LOGO__`) and user photo (`__USER_IMAGE__`).
   - Waits for Google Fonts & images to decode, then runs `getBoundingClientRect()` on every `[data-check="text"]` and `[data-check="logo"]` element to verify:
     - Inside `1200x627` canvas bounds
     - Zero internal text overflow (`scrollWidth <= clientWidth`, `scrollHeight <= clientHeight`)
     - Zero element-to-element overlap
     - Zero overlap with protected human faces (`clear_areas`)
5. **Vision Quality Gate & Self-Healing Loop**:
   - `qwen/qwen3.8-27b` inspects the rendered PNG and scores visual contrast & spacing (`1–10`).
   - `Quality Decision` (`Switch` node):
     - **Approved**: Converts PNG to binary -> writes a natural human LinkedIn caption -> publishes via **LinkedIn OAuth2 API** -> returns live preview & telemetry to the frontend.
     - **Retry Fix (`attempt < 3`)**: Sends exact error list + clean HTML to `AI Fix CSS` and loops back to Playwright.
     - **Fallback (`attempt >= 3`)**: Halts safely instead of publishing a broken graphic.

---

## 3. Top 5 Technical Interview Questions & Strong Answers

### Q1: Why didn't you just use DALL-E or Stable Diffusion to generate the poster?
**Answer:** Diffusion models struggle with exact brand hex colors, crisp vector logos, and multi-word typography without spelling artifacts. By generating semantic **HTML/CSS** and rendering via **Playwright**, we get deterministic brand consistency, sharp Google Fonts, and exact DOM coordinates that we can verify mathematically in code.

### Q2: Why did you combine Code Geometry Checks AND AI Vision Checks?
**Answer:** Neither one is enough alone:
- **Code measurements (`getBoundingClientRect`)** give 100% mathematical certainty on pixel bounds, clipping, and bounding-box intersections—things vision models often estimate poorly.
- **Vision AI** catches aesthetic defects that math misses, such as poor foreground/background contrast over a busy photo or awkward visual balance. Combining both gives deterministic safety plus human-level visual judgment.

### Q3: How did you prevent text from covering people's faces on uploaded photos?
**Answer:** In `Own Image` mode, a Vision model first returns tight percentage bounding boxes (`clear_areas`) around human faces and chooses between a bottom frosted-glass card (`frosted_overlay`) or a split solid panel (`solid_side_band`). After rendering, Playwright converts those `clear_areas` to pixels and verifies zero intersection with any text or logo box—triggering the CSS auto-fix loop if a collision occurs.

### Q4: What real-world production challenges did you debug while building this?
**Answer:**
1. **LLM Reasoning Token Exhaustion (Rate Limits):** Our multimodal model (`qwen/qwen3.8-27b`) initially consumed ~960 hidden thinking tokens per request against a 1,000 OTPM limit. Disabling thinking (`reasoning_effort: "none"`), right-sizing `max_completion_tokens`, separating text generation onto `openai/gpt-oss-120b`, and enabling exponential backoff retries reduced vision token usage by **93%** (down to ~30–65 tokens).
2. **Template Placeholder Collision in n8n:** Double-curly placeholders (`{{DEVSIL_LOGO}}`) collided with n8n's expression parser, causing broken logo `src` attributes. Switching to `__DEVSIL_LOGO__` and adding a DOM fallback check (`img.naturalWidth === 0`) in Playwright eliminated broken brand assets.
3. **Binary Data Loss Across LLM Chains:** LangChain LLM nodes in n8n drop binary attachments, so I built adapter `Code` nodes using `getBinaryDataBuffer` and `prepareBinaryData` to preserve binary streams reliably across filesystem/memory storage modes.

### Q5: How is the system deployed for production?
**Answer:** The orchestration workflow runs on a cloud **n8n** instance, while the **Node.js + Express + Playwright** microservice and frontend web studio are containerized in **Docker** (`mcr.microsoft.com/playwright`) and deployed on **Render** with `/health` monitoring and a server-side webhook proxy (`/api/generate`) to eliminate browser CORS issues.
