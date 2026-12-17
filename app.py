import base64
import os

# Disable Gradio 6 SvelteKit SSR proxy so FastAPI serves /, /health, and /render-and-check directly on port 7860
os.environ["GRADIO_SSR_MODE"] = "false"
os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/tmp/pw-browsers")

import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

import gradio as gr
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from playwright.async_api import Browser, Playwright, async_playwright

try:
    import spaces

    @spaces.GPU
    def _zerogpu_ready() -> str:
        return "ok"
except Exception:
    def _zerogpu_ready() -> str:
        return "ok"

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_WEBHOOK_URL = os.environ.get(
    "N8N_WEBHOOK_URL",
    "https://n8n.srv1037863.hstgr.cloud/webhook/devsil-generate",
)

_pw: Optional[Playwright] = None
_browser: Optional[Browser] = None


def ensure_playwright_chromium() -> None:
    target = Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"])
    if not target.exists() or not any(target.iterdir()):
        try:
            subprocess.run(
                [sys.executable, "-m", "playwright", "install", "chromium"],
                check=False,
            )
        except Exception as exc:
            print("Playwright install warning:", exc)


async def get_browser() -> Browser:
    global _pw, _browser
    if _browser and _browser.is_connected():
        return _browser

    if _pw is None:
        ensure_playwright_chromium()
        _pw = await async_playwright().start()

    launch_args = [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
    ]
    try:
        _browser = await _pw.chromium.launch(headless=True, args=launch_args)
    except Exception:
        sys_chromium = "/usr/bin/chromium"
        if Path(sys_chromium).exists():
            _browser = await _pw.chromium.launch(
                executable_path=sys_chromium, headless=True, args=launch_args
            )
        else:
            raise
    return _browser


def load_default_logo_data_uri() -> str:
    for png_path in (BASE_DIR / "assets" / "logo.png", BASE_DIR / "logo.png"):
        if png_path.exists():
            b64 = base64.b64encode(png_path.read_bytes()).decode("ascii")
            return f"data:image/png;base64,{b64}"
    for svg_path in (BASE_DIR / "assets" / "devsil-logo.svg", BASE_DIR / "devsil-logo.svg"):
        if svg_path.exists():
            b64 = base64.b64encode(svg_path.read_bytes()).decode("ascii")
            return f"data:image/svg+xml;base64,{b64}"
    return ""


def normalize_data_uri(raw: str, fallback_mime: str = "image/png") -> str:
    if not raw or not isinstance(raw, str):
        return ""
    trimmed = raw.strip()
    if trimmed.startswith("data:"):
        return trimmed
    return f"data:{fallback_mime};base64,{trimmed}"


def clean_html(raw_html: Any) -> str:
    if not isinstance(raw_html, str):
        return ""
    html = re.sub(r"<think>[\s\S]*?</think>", "", raw_html, flags=re.IGNORECASE).strip()
    fence = re.search(r"```(?:html)?\s*([\s\S]*?)```", html, flags=re.IGNORECASE)
    if fence:
        html = fence.group(1).strip()
    return html


def normalize_clear_areas(
    raw_areas: Any, canvas_w: int, canvas_h: int
) -> List[Dict[str, Any]]:
    if not isinstance(raw_areas, list):
        return []
    result: List[Dict[str, Any]] = []
    for idx, area in enumerate(raw_areas):
        if not isinstance(area, dict):
            continue
        try:
            if all(k in area for k in ("x", "y", "width", "height")):
                left = float(area["x"])
                top = float(area["y"])
                w = float(area["width"])
                h = float(area["height"])
            elif all(k in area for k in ("x_min", "y_min", "x_max", "y_max")):
                left = float(area["x_min"])
                top = float(area["y_min"])
                w = float(area["x_max"]) - left
                h = float(area["y_max"]) - top
            else:
                continue
        except (TypeError, ValueError):
            continue

        unit = area.get("unit")
        is_percent = unit == "percent" or (
            unit != "px" and left <= 100 and top <= 100 and w <= 100 and h <= 100
        )
        if is_percent:
            left = (left / 100.0) * canvas_w
            top = (top / 100.0) * canvas_h
            w = (w / 100.0) * canvas_w
            h = (h / 100.0) * canvas_h

        result.append(
            {
                "label": area.get("label") or f"clear_area_{idx + 1}",
                "left": left,
                "top": top,
                "right": left + w,
                "bottom": top + h,
            }
        )
    return result


CHECK_JS = """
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
  if (logoNodes.length === 0) {
    errors.push('No Devsil logo ([data-check="logo"]) found in HTML.');
  }

  Array.from(document.querySelectorAll('img')).forEach((img, i) => {
    if (!img.complete || img.naturalWidth === 0) {
      errors.push(`img#${i + 1} (${img.alt || 'no alt'}) failed to load (broken image).`);
    }
  });

  const describeEl = (el, kind, index) => {
    const tag = el.tagName.toLowerCase();
    const txt = (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 30);
    return txt ? `${kind}#${index + 1}<${tag}>("${txt}")` : `${kind}#${index + 1}<${tag}>`;
  };

  const boxes = [];
  const addElements = (nodes, kind) => {
    nodes.forEach((el, idx) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const label = describeEl(el, kind, idx);
      const style = window.getComputedStyle(el);

      if (rect.left < -1 || rect.top < -1 || rect.right > w + 1 || rect.bottom > h + 1) {
        errors.push(
          `${label} goes outside canvas (${Math.round(rect.left)},${Math.round(rect.top)} to ${Math.round(rect.right)},${Math.round(rect.bottom)} vs ${w}x${h}).`
        );
      }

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
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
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
}
"""


def find_index_html() -> Optional[Path]:
    for candidate in (BASE_DIR / "public" / "index.html", BASE_DIR / "index.html"):
        if candidate.exists():
            return candidate
    return None


api_router = APIRouter()


@api_router.get("/", response_class=HTMLResponse)
@api_router.get("/studio", response_class=HTMLResponse)
async def serve_studio():
    idx = find_index_html()
    if idx:
        return FileResponse(idx)
    return HTMLResponse("<h1>index.html not found</h1>", status_code=404)


@api_router.get("/health")
async def health():
    return {
        "status": "ok",
        "service": "devsil-renderer",
        "webhook_url": DEFAULT_WEBHOOK_URL,
    }


@api_router.post("/api/generate")
async def api_generate(request: Request):
    body = await request.json()
    description = str(body.get("description") or "").strip()
    mode = body.get("mode") or "Full CSS Poster"
    image_base64 = body.get("image_base64") or ""
    image_mime = body.get("image_mime") or "image/png"
    image_name = body.get("image_name") or "upload.png"
    webhook_override = str(body.get("webhook_override") or "").strip()

    if not description:
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": "Please enter a short post description."},
        )
    if mode == "Own Image" and not image_base64:
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": "Please upload a photo for Own Image mode."},
        )

    target_url = webhook_override or DEFAULT_WEBHOOK_URL

    try:
        async with httpx.AsyncClient(timeout=150.0) as client:
            resp = await client.post(
                target_url,
                json={
                    "description": description,
                    "mode": mode,
                    "image_base64": image_base64,
                    "image_mime": image_mime,
                    "image_name": image_name,
                },
            )
        try:
            data = resp.json()
        except Exception:
            data = {"raw": resp.text}

        if resp.status_code >= 400:
            err_msg = (
                (data.get("error") if isinstance(data, dict) else None)
                or (data.get("message") if isinstance(data, dict) else None)
                or (str(data.get("raw"))[:300] if isinstance(data, dict) and data.get("raw") else None)
                or f"n8n webhook returned HTTP {resp.status_code}"
            )
            return JSONResponse(status_code=resp.status_code, content={"success": False, "error": err_msg})

        payload = data[0] if isinstance(data, list) and data else (data if isinstance(data, dict) else {})
        return {"success": True, **payload}
    except httpx.TimeoutException:
        return JSONResponse(
            status_code=504,
            content={"success": False, "error": "Request timed out after 150s waiting for workflow."},
        )
    except Exception as exc:
        return JSONResponse(status_code=502, content={"success": False, "error": str(exc)})


@api_router.post("/render-and-check")
async def render_and_check(request: Request):
    body = await request.json()
    raw_html = body.get("html")
    canvas_w = int(body.get("width") or 1200)
    canvas_h = int(body.get("height") or 627)
    attempt = int(body.get("attempt") or 1)
    raw_clear_areas = body.get("clear_areas") or []
    user_image_base64 = body.get("user_image_base64") or ""
    user_image_mime = body.get("user_image_mime") or "image/png"
    logo_base64 = body.get("logo_base64") or ""

    template_html = clean_html(raw_html)
    if not template_html:
        return JSONResponse(
            status_code=400,
            content={"passed": False, "errors": ["Missing or empty html field"]},
        )

    logo_uri = (
        normalize_data_uri(logo_base64, "image/png")
        if logo_base64
        else load_default_logo_data_uri()
    )
    user_img_uri = (
        normalize_data_uri(user_image_base64, user_image_mime)
        if user_image_base64
        else ""
    )

    html = re.sub(r"\{\{\s*DEVSIL_LOGO\s*\}\}|__DEVSIL_LOGO__", lambda _: logo_uri, template_html)
    if user_img_uri:
        html = re.sub(r"\{\{\s*USER_IMAGE\s*\}\}|__USER_IMAGE__", lambda _: user_img_uri, html)

    clear_areas = normalize_clear_areas(raw_clear_areas, canvas_w, canvas_h)

    context = None
    try:
        browser = await get_browser()
        context = await browser.new_context(
            viewport={"width": canvas_w, "height": canvas_h},
            device_scale_factor=1,
        )
        page = await context.new_page()
        await page.set_content(html, wait_until="load", timeout=15000)

        await page.evaluate(
            """(logoSrc) => {
              const candidates = Array.from(
                document.querySelectorAll('[data-check="logo"] img, img[alt*="devsil" i]')
              );
              candidates.forEach((img) => {
                const src = img.getAttribute('src') || '';
                if (!src || src.includes('DEVSIL_LOGO') || src.trim() === '') {
                  img.setAttribute('src', logoSrc);
                }
              });
            }""",
            logo_uri,
        )

        await page.evaluate(
            """async () => {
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
            }"""
        )

        check_result = await page.evaluate(
            CHECK_JS, {"w": canvas_w, "h": canvas_h, "clearRects": clear_areas}
        )
        png_bytes = await page.screenshot(type="png", full_page=False)

        return {
            "passed": check_result["passed"],
            "errors": check_result["errors"],
            "checked_elements": check_result["checked_elements"],
            "width": canvas_w,
            "height": canvas_h,
            "attempt": attempt,
            "clean_html": template_html,
            "image_base64": base64.b64encode(png_bytes).decode("ascii"),
            "mime_type": "image/png",
        }
    except Exception as exc:
        return JSONResponse(
            status_code=500, content={"passed": False, "errors": [str(exc)]}
        )
    finally:
        if context:
            try:
                await context.close()
            except Exception:
                pass


if hasattr(gr, "Server"):
    server = gr.Server()
    server.include_router(api_router)
    server.api(_zerogpu_ready, name="warmup")
    if __name__ == "__main__":
        server.launch(ssr_mode=False)
else:
    with gr.Blocks(title="Devsil Social Media Content Generation LinkedIn") as demo:
        btn = gr.Button("Warmup", visible=False)
        btn.click(_zerogpu_ready)
    fastapi_app, _, _ = demo.launch(ssr_mode=False, prevent_thread_lock=True)
    fastapi_app.router.routes[0:0] = api_router.routes
    demo.block_thread()
