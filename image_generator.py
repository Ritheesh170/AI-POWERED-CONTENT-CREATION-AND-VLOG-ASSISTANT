"""
image_generator.py — Pexels FIRST, Imagen fallback
=====================================================
Priority per scene:
  1. Pexels API  (fast, free, high quality, relevant)
  2. Imagen 3    (AI generated, uses quota)
  3. Placeholder (always works)

Handles many scenes (30-80) efficiently with threading.
"""

import os
import sys
import json
import time
import shutil
import threading
import re
import requests
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

PROJECT_ID     = os.getenv("GOOGLE_CLOUD_PROJECT", "")
LOCATION       = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1")
PEXELS_API_KEY = os.getenv("PEXELS_API_KEY", "")
IMAGEN_ENABLED = os.getenv("IMAGEN_ENABLED", "true").lower() != "false"

SCRIPT_DIR = Path(__file__).parent.resolve()
IMAGE_DIR  = SCRIPT_DIR.parent / "outputs" / "images"

# ── Imagen (optional fallback) ────────────────────────────────────────────────
imagen_model = None
if IMAGEN_ENABLED and PROJECT_ID:
    try:
        from google.cloud import aiplatform
        from vertexai.preview.vision_models import ImageGenerationModel
        aiplatform.init(project=PROJECT_ID, location=LOCATION)
        imagen_model = ImageGenerationModel.from_pretrained("imagen-3.0-generate-001")
    except Exception:
        pass

# ── Settings ──────────────────────────────────────────────────────────────────
MAX_WORKERS         = 8    # More workers for many scenes
PEXELS_TIMEOUT      = 12
IMAGEN_DELAY        = 1.0  # Rate limit between Imagen calls
MAX_IMAGEN_RETRIES  = 2

PEXELS_SEARCH_URL  = "https://api.pexels.com/v1/search"
PEXELS_CURATED_URL = "https://api.pexels.com/v1/curated"

# Junk words to strip before searching Pexels
JUNK = {
    "photorealistic","cinematic","vlog","scene","natural","lighting","shallow",
    "depth","field","composition","high","quality","dslr","photo","photograph",
    "image","picture","shot","16:9","uhd","hdr","bokeh","8k","4k","render",
    "hyperrealistic","detailed","sharp","focus","studio","wide","angle",
    "footage","frame","clip","background","foreground","aesthetic","beautiful",
    "stunning","epic","dramatic","amazing","incredible",
}

_imagen_lock      = threading.Lock()
_last_imagen_time = 0.0
_pexels_cache     = {}   # query → list of photo URLs (avoid duplicate API calls)
_pexels_lock      = threading.Lock()


def emit(status, message, percent=None):
    payload = {"status": status, "message": message}
    if percent is not None:
        payload["percent"] = percent
    print(json.dumps(payload), flush=True)


# ═══════════════════════════════════════════════════════════════════════════════
#  PEXELS  (PRIMARY)
# ═══════════════════════════════════════════════════════════════════════════════

def clean_query(raw: str, caption: str = "") -> list:
    """
    Build ranked list of Pexels search queries from most to least specific.
    Keeps subject words, strips photography jargon.
    """
    queries = []

    def extract(text):
        cleaned = re.sub(r'[^\w\s]', ' ', text.lower())
        words   = [w for w in cleaned.split() if w not in JUNK and len(w) > 2]
        return words

    # Q1: first 5 words of visual prompt
    pwords = extract(raw)
    if pwords:
        queries.append(" ".join(pwords[:5]))

    # Q2: first 3 words (broader)
    if pwords and len(pwords) > 3:
        queries.append(" ".join(pwords[:3]))

    # Q3: caption words (most reliable topic signal)
    if caption:
        cwords = extract(caption)
        if cwords:
            queries.append(" ".join(cwords[:4]))

    # Deduplicate
    seen, unique = set(), []
    for q in queries:
        q = q.strip()
        if q and q not in seen:
            seen.add(q)
            unique.append(q)

    return unique or ["nature photography"]


def fetch_pexels(query: str, scene_index: int) -> str | None:
    """
    Returns a photo URL for the query.
    Caches results per query to avoid repeat API calls for similar scenes.
    """
    if not PEXELS_API_KEY:
        return None

    headers = {"Authorization": PEXELS_API_KEY}

    with _pexels_lock:
        if query in _pexels_cache:
            photos = _pexels_cache[query]
            if photos:
                return photos[scene_index % len(photos)]
            return None

    # Not cached — fetch
    try:
        resp = requests.get(
            PEXELS_SEARCH_URL,
            headers=headers,
            params={"query": query, "per_page": 20,
                    "orientation": "landscape", "size": "large"},
            timeout=PEXELS_TIMEOUT,
        )
        if resp.status_code == 200:
            photos = [p["src"]["large2x"] for p in resp.json().get("photos", [])]
            with _pexels_lock:
                _pexels_cache[query] = photos
            if photos:
                return photos[scene_index % len(photos)]
        elif resp.status_code == 429:
            time.sleep(3)
    except Exception:
        pass

    with _pexels_lock:
        _pexels_cache[query] = []
    return None


def pexels_image(raw_prompt: str, caption: str,
                 out_path: Path, scene_index: int) -> bool:
    """Try multiple queries until one gives a photo."""
    if not PEXELS_API_KEY:
        return False

    queries = clean_query(raw_prompt, caption)

    for q in queries:
        url = fetch_pexels(q, scene_index)
        if url:
            try:
                r = requests.get(url, timeout=PEXELS_TIMEOUT)
                if r.status_code == 200:
                    out_path.write_bytes(r.content)
                    return True
            except Exception:
                pass

    # Last resort: curated
    try:
        headers = {"Authorization": PEXELS_API_KEY}
        resp = requests.get(
            PEXELS_CURATED_URL,
            headers=headers,
            params={"per_page": 20, "page": (scene_index // 20) + 1},
            timeout=PEXELS_TIMEOUT,
        )
        if resp.status_code == 200:
            photos = resp.json().get("photos", [])
            if photos:
                url = photos[scene_index % len(photos)]["src"]["large2x"]
                r   = requests.get(url, timeout=PEXELS_TIMEOUT)
                if r.status_code == 200:
                    out_path.write_bytes(r.content)
                    return True
    except Exception:
        pass

    return False


# ═══════════════════════════════════════════════════════════════════════════════
#  IMAGEN  (FALLBACK)
# ═══════════════════════════════════════════════════════════════════════════════

def imagen_image(scene: dict, out_path: Path) -> bool:
    if not imagen_model:
        return False
    global _last_imagen_time

    raw = (scene.get("visual_prompt") or scene.get("prompt_keywords")
           or scene.get("title") or "wildlife nature scene")
    english = re.sub(r'[^\x00-\x7F]+', ' ', raw).strip()
    if len(english) < 8:
        english = "wildlife nature photography"

    prompt = (f"Photorealistic cinematic vlog scene, {english}, "
              f"natural lighting, 16:9, high quality photography")

    with _imagen_lock:
        now     = time.monotonic()
        elapsed = now - _last_imagen_time
        if elapsed < IMAGEN_DELAY:
            time.sleep(IMAGEN_DELAY - elapsed)
        _last_imagen_time = time.monotonic()

    for attempt in range(MAX_IMAGEN_RETRIES):
        try:
            result = imagen_model.generate_images(
                prompt=prompt, number_of_images=1, aspect_ratio="16:9"
            )
            result.images[0].save(str(out_path))
            return True
        except Exception as e:
            err = str(e)
            if ("429" in err or "quota" in err.lower()
                    or "RESOURCE_EXHAUSTED" in err) and attempt < MAX_IMAGEN_RETRIES - 1:
                time.sleep(5 * (attempt + 1))
            else:
                break
    return False


# ═══════════════════════════════════════════════════════════════════════════════
#  PLACEHOLDER
# ═══════════════════════════════════════════════════════════════════════════════

def placeholder(out_path: Path, num: int) -> bool:
    try:
        from PIL import Image as PILImage, ImageDraw
        colors = [(20,40,30),(30,20,50),(40,25,15),(15,35,50),(35,15,40),(25,40,20)]
        img  = PILImage.new("RGB", (1920, 1080), colors[num % len(colors)])
        draw = ImageDraw.Draw(img)
        draw.text((960, 540), f"Scene {num}", fill=(180,180,180), anchor="mm")
        img.save(str(out_path), "PNG")
        return True
    except Exception:
        pass
    # Minimal PNG fallback
    try:
        import struct, zlib
        def chunk(name, data):
            crc = zlib.crc32(name + data) & 0xFFFFFFFF
            return struct.pack(">I", len(data)) + name + data + struct.pack(">I", crc)
        w, h = 640, 360
        raw  = (b'\x00' + b'\x10\x20\x20' * w) * h
        ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
        png  = (b'\x89PNG\r\n\x1a\n'
                + chunk(b'IHDR', ihdr)
                + chunk(b'IDAT', zlib.compress(raw))
                + chunk(b'IEND', b''))
        out_path.write_bytes(png)
        return True
    except Exception:
        return False


# ═══════════════════════════════════════════════════════════════════════════════
#  WORKER  — Pexels first, Imagen fallback
# ═══════════════════════════════════════════════════════════════════════════════

_caption_global = ""

def generate_one(args):
    scene, index, total = args
    num      = int(scene.get("scene_number", index + 1))
    filename = f"scene_{num:03d}.png"
    out_path = IMAGE_DIR / filename
    pct      = 20 + int((index / total) * 60)

    raw_prompt = (scene.get("visual_prompt") or
                  scene.get("prompt_keywords") or "")

    # 1. Pexels
    if pexels_image(raw_prompt, _caption_global, out_path, index):
        emit("processing", f"[Pexels] Scene {num:03d} ✓", pct)
        return num, filename, "pexels"

    # 2. Imagen
    emit("processing", f"[Imagen] Scene {num} (Pexels failed)…", pct)
    if imagen_image(scene, out_path):
        emit("processing", f"[Imagen] Scene {num:03d} ✓", pct)
        return num, filename, "imagen"

    # 3. Placeholder
    placeholder(out_path, num)
    emit("processing", f"[Placeholder] Scene {num}", pct)
    return num, filename, "placeholder"


# ═══════════════════════════════════════════════════════════════════════════════
#  MAIN
# ═══════════════════════════════════════════════════════════════════════════════

def main():
    global _caption_global

    raw = sys.stdin.read().strip()
    if not raw:
        emit("error", "No scenes received")
        sys.exit(1)

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        emit("error", f"Invalid JSON: {e}")
        sys.exit(1)

    if isinstance(data, dict):
        scenes          = data.get("scenes", [])
        _caption_global = data.get("caption", "")
    elif isinstance(data, list):
        scenes = data
    else:
        emit("error", "Unexpected payload")
        sys.exit(1)

    if not scenes:
        emit("error", "No scenes in payload")
        sys.exit(1)

    if IMAGE_DIR.exists():
        shutil.rmtree(IMAGE_DIR)
    IMAGE_DIR.mkdir(parents=True, exist_ok=True)

    total = len(scenes)
    emit("processing",
         f"Generating {total} images | "
         f"Pexels={'✓' if PEXELS_API_KEY else '✗ no key'} | "
         f"Imagen={'✓' if imagen_model else '✗ off'} | "
         f"Caption: '{_caption_global[:40]}'",
         18)

    results   = {"pexels": 0, "imagen": 0, "placeholder": 0}
    args_list = [(s, i, total) for i, s in enumerate(scenes)]

    with ThreadPoolExecutor(max_workers=min(MAX_WORKERS, total)) as executor:
        future_map = {executor.submit(generate_one, a): a[1] for a in args_list}
        for future in as_completed(future_map):
            idx = future_map[future]
            try:
                num, fname, source = future.result()
                results[source] += 1
            except Exception as e:
                emit("processing", f"Scene {idx+1} error: {str(e)[:80]}")
                placeholder(IMAGE_DIR / f"scene_{idx+1:03d}.png", idx + 1)
                results["placeholder"] += 1

    total_gen = sum(results.values())
    summary   = (f"{total_gen}/{total} images | "
                 f"Pexels:{results['pexels']} "
                 f"Imagen:{results['imagen']} "
                 f"Placeholder:{results['placeholder']}")
    emit("processing", summary, 82)

    print(json.dumps({
        "status":    "success",
        "message":   summary,
        "total":     total,
        "generated": total_gen,
        "by_source": results,
        "percent":   82,
    }), flush=True)


if __name__ == "__main__":
    main()