"""
multimodal_image_pipeline.py
stdin JSON: { image_path, text_prompt, duration, useAiVisuals, useAiVoice }
"""
import sys, os, json, subprocess, shutil, traceback
import vertexai
from dotenv import load_dotenv
from vertexai.generative_models import GenerativeModel, Part

load_dotenv()

PROJECT_ID  = os.getenv("GOOGLE_CLOUD_PROJECT")
LOCATION    = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1")
ENDPOINT_ID = os.getenv("VERTEX_ENDPOINT_ID")
OUTPUT_DIR  = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "outputs"))
IMAGE_DIR   = os.path.join(OUTPUT_DIR, "images")

FFMPEG = os.environ.get("FFMPEG_PATH", "ffmpeg")

vertexai.init(project=PROJECT_ID, location=LOCATION)
ENDPOINT_PATH = f"projects/{PROJECT_ID}/locations/{LOCATION}/endpoints/{ENDPOINT_ID}"
model = GenerativeModel(ENDPOINT_PATH)


def emit(status, message, percent=0, **extra):
    print(json.dumps({"status": status, "message": message, "percent": percent, **extra}), flush=True)


def normalize_scenes(scenes, fallback_dur=15):
    for sc in scenes:
        if "duration_sec" not in sc:
            sc["duration_sec"] = sc.pop("duration_seconds", fallback_dur)
        try:
            sc["duration_sec"] = max(5, int(sc["duration_sec"]))
        except (TypeError, ValueError):
            sc["duration_sec"] = fallback_dur
    return scenes


def analyze_image(image_path, text_prompt, duration):
    emit("processing", "Analyzing image with Gemini...", 15)
    ext  = os.path.splitext(image_path)[1].lower().lstrip(".")
    mime = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}.get(ext, "image/jpeg")
    with open(image_path, "rb") as f:
        image_part = Part.from_data(data=f.read(), mime_type=mime)
    prompt = f"""You are a professional vlog director.
Analyze this image carefully. Generate:
1. A full spoken vlog SCRIPT (~{duration} minute, {duration * 140}-{duration * 160} words). First-person, conversational.
2. A scene plan JSON array with SPECIFIC visual descriptions.

Return ONLY valid JSON:
{{
  "script": "full spoken narration...",
  "scenes": [{{"scene_number": 1, "title": "Scene title", "description": "Specific visual description", "voiceover": "script portion", "duration_sec": 15}}]
}}
User brief: {text_prompt or "none"}"""
    response = model.generate_content([prompt, image_part])
    raw = response.text.strip()
    if "```" in raw:
        raw = raw.split("```")[1].replace("json", "").strip()
    data = json.loads(raw)
    scenes = normalize_scenes(data.get("scenes", []))
    emit("processing", f"Script and {len(scenes)} scenes generated", 35)
    return data["script"], scenes


def run_ai_visuals(scenes):
    emit("processing", "Generating AI visuals with Imagen...", 55)
    script_path = os.path.join(os.path.dirname(__file__), "image_generator.py")
    proc = subprocess.run([sys.executable, script_path], input=json.dumps(scenes), text=True, capture_output=True)
    for line in proc.stdout.splitlines():
        try:
            j = json.loads(line)
            if j.get("status") == "processing":
                print(json.dumps(j), flush=True)
        except Exception:
            pass


def use_original_image(image_path, scenes):
    emit("processing", "Using original image for all scenes...", 55)
    os.makedirs(IMAGE_DIR, exist_ok=True)
    for f in os.listdir(IMAGE_DIR):
        if f.startswith("scene_"):
            os.remove(os.path.join(IMAGE_DIR, f))
    ext = os.path.splitext(image_path)[1].lower() or ".jpg"
    for i, _ in enumerate(scenes, start=1):
        shutil.copy(image_path, os.path.join(IMAGE_DIR, f"scene_{i:03d}{ext}"))


def run_tts(script):
    emit("processing", "Generating TTS voiceover...", 70)
    script_path = os.path.join(os.path.dirname(__file__), "tts_generator.py")
    proc = subprocess.run([sys.executable, script_path], input=script, capture_output=True, text=True)
    for line in proc.stdout.splitlines():
        try:
            j = json.loads(line)
            if j.get("status") == "success":
                audio_file = j["audio"]
                return audio_file if os.path.isabs(audio_file) else os.path.join(OUTPUT_DIR, audio_file)
        except Exception:
            pass
    raise RuntimeError(f"TTS failed: {proc.stderr[-800:]}")


def make_silent_audio(total_sec):
    path = os.path.join(OUTPUT_DIR, "silent.mp3")
    subprocess.run([FFMPEG, "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono",
                    "-t", str(total_sec), "-q:a", "9", "-acodec", "libmp3lame", path], capture_output=True)
    return path


def run_video(audio_path, total_sec):
    emit("processing", "Building final video...", 85)
    script_path = os.path.join(os.path.dirname(__file__), "video_builder_pro.py")
    proc = subprocess.run([sys.executable, script_path, audio_path, str(total_sec)],
                          capture_output=True, text=True)
    for line in proc.stdout.splitlines():
        try:
            j = json.loads(line)
            if j.get("status") == "processing":
                print(json.dumps(j), flush=True)
            elif j.get("status") == "success":
                return j["video"]
        except Exception:
            pass
    raise RuntimeError(f"Video build failed:\n{proc.stderr[-800:]}")


def main():
    data           = json.loads(sys.stdin.read())
    image_path     = data["image_path"]
    text_prompt    = data.get("text_prompt", "")
    duration       = int(data.get("duration", 1))
    use_ai_visuals = data.get("useAiVisuals", "false").lower() == "true"
    use_ai_voice   = data.get("useAiVoice",   "true").lower()  == "true"
    try:
        emit("processing", "Starting image pipeline...", 5)
        script, scenes = analyze_image(image_path, text_prompt, duration)
        if use_ai_visuals:
            run_ai_visuals(scenes)
        else:
            use_original_image(image_path, scenes)
        total_sec = sum(s["duration_sec"] for s in scenes)
        if total_sec <= 0:
            total_sec = duration * 60
        audio_path = run_tts(script) if use_ai_voice else make_silent_audio(total_sec)
        video = run_video(audio_path, total_sec)
        emit("success", "Image vlog ready", 100, video=video, scenes=scenes, script=script)
    except Exception as e:
        emit("error", str(e))
        traceback.print_exc(file=sys.stderr)

if __name__ == "__main__":
    main()