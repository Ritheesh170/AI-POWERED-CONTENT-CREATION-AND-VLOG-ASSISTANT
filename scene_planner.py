"""
scene_planner.py
Generates a vlog scene plan from script.

NEW: 1 scene every 8 seconds (much more visual variety)
  - 1 min video  →  ~8 scenes
  - 5 min video  →  ~37 scenes
  - 10 min video →  ~75 scenes (capped at 80)

Image prompts always in English (Imagen requirement).
"""

import sys
import json
import re
import os
import vertexai
from dotenv import load_dotenv
from vertexai.generative_models import GenerativeModel, GenerationConfig

load_dotenv()

PROJECT_ID  = os.getenv("GOOGLE_CLOUD_PROJECT")
LOCATION    = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1")
ENDPOINT_ID = os.getenv("VERTEX_ENDPOINT_ID")

ENDPOINT_PATH = f"projects/{PROJECT_ID}/locations/{LOCATION}/endpoints/{ENDPOINT_ID}"

VERTEX_AVAILABLE = False
model = None

if PROJECT_ID and ENDPOINT_ID:
    try:
        vertexai.init(project=PROJECT_ID, location=LOCATION)
        model = GenerativeModel(ENDPOINT_PATH)
        VERTEX_AVAILABLE = True
    except Exception:
        pass


def emit(obj):
    print(json.dumps(obj), flush=True)


def split_script(script, parts):
    """Split script text evenly into N segments."""
    words    = script.split()
    size     = max(1, len(words) // parts)
    segments = []
    for i in range(parts):
        start = i * size
        end   = (i + 1) * size if i < parts - 1 else len(words)
        segments.append(" ".join(words[start:end]))
    return segments


def extract_english_keywords(text):
    """Extract English/Latin words from any-language text."""
    stop = {
        "the","and","for","with","that","this","from","are","was","were",
        "has","have","had","not","but","they","their","you","your","our",
        "scene","vlog","video","like","just","also","some","more","into",
        "will","been","when","then","than","what","which","who","how",
    }
    words    = re.findall(r'[A-Za-z]{3,}', text)
    keywords = [w.lower() for w in words if w.lower() not in stop]
    return " ".join(keywords[:6]) if keywords else None


def translate_to_english_prompt(segment, index, total):
    """Use Vertex AI to translate segment to English image keywords."""
    if not (VERTEX_AVAILABLE and model):
        return None
    try:
        prompt = f"""You are a visual scene descriptor for a vlog video.

Script segment (may be any language):
---
{segment[:400]}
---

Write a SHORT English image description (max 12 words) for this moment.
Output ONLY the English description. No quotes, no explanation.

Examples:
- tiger stalking prey through dense Indian jungle
- elephants bathing in river at sunset India
- colorful birds perched in tropical rainforest
- deer grazing in misty forest morning"""

        config   = GenerationConfig(temperature=0.3, top_p=0.8, max_output_tokens=30)
        response = model.generate_content(contents=prompt, generation_config=config)
        if response.text:
            result = response.text.strip()
            result = re.sub(r'^["\'`]|["\'`]$', '', result).split('\n')[0].strip()
            if result and len(result) > 5:
                return result
    except Exception:
        pass
    return None


def build_visual_prompt(keywords, caption=""):
    """Build a Pexels/Imagen-friendly prompt."""
    base = keywords or caption or "wildlife nature"
    return f"cinematic nature photography, {base}, natural lighting, 16:9"


def main():
    script_input = sys.stdin.read().strip()

    if not script_input:
        emit({"status": "error", "error": "Empty script"})
        sys.exit(1)

    # Detect language
    non_ascii_ratio = sum(1 for c in script_input if ord(c) > 127) / max(len(script_input), 1)
    is_non_english  = non_ascii_ratio > 0.3

    # Read caption from first line if passed as "CAPTION:xxx\nSCRIPT:..."
    caption = ""
    if script_input.startswith("CAPTION:"):
        lines        = script_input.split("\n", 2)
        caption      = lines[0].replace("CAPTION:", "").strip()
        script_input = "\n".join(lines[1:]).strip()

    word_count  = len(script_input.split())
    est_minutes = max(0.5, word_count / 140)

    # ── NEW: 1 scene every 8 seconds ─────────────────────────────────────────
    SECONDS_PER_SCENE = 8
    est_seconds       = est_minutes * 60
    target_scenes     = max(3, min(80, int(est_seconds / SECONDS_PER_SCENE)))
    scene_dur         = SECONDS_PER_SCENE

    emit({
        "status":  "processing",
        "message": f"Planning {target_scenes} scenes for {est_minutes:.1f} min script ({SECONDS_PER_SCENE}s each)…",
        "percent": 30,
    })

    segments = split_script(script_input, target_scenes)
    scenes   = []

    for i, seg in enumerate(segments):
        pct = 35 + int((i / target_scenes) * 55)
        emit({
            "status":  "processing",
            "message": f"Scene {i+1}/{target_scenes}…",
            "percent": pct,
        })

        # Build English keywords for this scene
        if is_non_english:
            # For non-English scripts, translate first 2 scenes with AI
            # rest use keyword extraction (faster)
            if i < 3 and VERTEX_AVAILABLE:
                english_kw = translate_to_english_prompt(seg, i, target_scenes)
            else:
                english_kw = extract_english_keywords(seg)

            # If extraction failed, use caption words + position hint
            if not english_kw and caption:
                cap_words = re.findall(r'[A-Za-z]{3,}', caption)
                english_kw = " ".join(cap_words[:4]) if cap_words else "wildlife nature india"
        else:
            # English script — extract directly
            english_kw = extract_english_keywords(seg)
            if not english_kw and caption:
                english_kw = " ".join(caption.split()[:5])

        if not english_kw:
            english_kw = f"{caption[:30]} scene" if caption else "nature wildlife scene"

        visual_prompt = build_visual_prompt(english_kw, caption)

        scenes.append({
            "scene_number":   i + 1,
            "title":          f"Scene {i + 1}",
            "visual_prompt":  visual_prompt,
            "prompt_keywords": english_kw,
            "voiceover":      seg,
            "duration_sec":   scene_dur,
        })

    emit({
        "status": "success",
        "scenes": scenes,
        "total_scenes": len(scenes),
        "seconds_per_scene": scene_dur,
    })


if __name__ == "__main__":
    main()