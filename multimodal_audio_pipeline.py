"""
multimodal_audio_pipeline.py
stdin JSON: { audio_path, text_prompt, duration, useAiVisuals, useOrigAudio }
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

# Resolve ffmpeg from env (set by server.js) or fall back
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


def analyze_audio(audio_path, text_prompt, duration):
    emit("processing", "Transcribing & analyzing audio with Gemini...", 15)
    ext  = os.path.splitext(audio_path)[1].lower().lstrip(".")
    mime = {"mp3": "audio/mpeg", "wav": "audio/wav", "m4a": "audio/mp4", "mp4": "audio/mp4"}.get(ext, "audio/mpeg")
    with open(audio_path, "rb") as f:
        audio_part = Part.from_data(data=f.read(), mime_type=mime)
    prompt = f"""You are a professional vlog director.
Listen to this audio. Then:
1. Transcribe it verbatim.
2. Write a full spoken vlog SCRIPT (~{duration} minute, {duration * 140}-{duration * 160} words).
3. Create a scene plan with SPECIFIC, DETAILED visual descriptions.

Return ONLY valid JSON (no markdown):
{{
  "transcript": "verbatim transcription...",
  "script": "full vlog narration...",
  "scenes": [{{"scene_number": 1, "title": "Scene title", "description": "Specific visual description", "voiceover": "script portion", "duration_sec": 15}}]
}}
User brief: {text_prompt or "none"}"""
    response = model.generate_content([prompt, audio_part])
    raw = response.text.strip()
    if "```" in raw:
        raw = raw.split("```")[1].replace("json", "").strip()
    data = json.loads(raw)
    scenes = normalize_scenes(data.get("scenes", []))
    emit("processing", f"Transcript, script and {len(scenes)} scenes ready", 35)
    return data["transcript"], data["script"], scenes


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


def make_plain_backgrounds(scenes):
    emit("processing", "Creating plain backgrounds...", 55)
    os.makedirs(IMAGE_DIR, exist_ok=True)
    for f in os.listdir(IMAGE_DIR):
        if f.startswith("scene_"):
            os.remove(os.path.join(IMAGE_DIR, f))
    for i, _ in enumerate(scenes, start=1):
        dest = os.path.join(IMAGE_DIR, f"scene_{i:03d}.jpg")
        subprocess.run([FFMPEG, "-y", "-f", "lavfi", "-i", "color=c=black:s=1920x1080:r=1",
                        "-frames:v", "1", dest], capture_output=True)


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
    audio_path     = data["audio_path"]
    text_prompt    = data.get("text_prompt", "")
    duration       = int(data.get("duration", 1))
    use_ai_visuals = data.get("useAiVisuals", "true").lower() == "true"
    use_orig_audio = data.get("useOrigAudio", "true").lower() == "true"
    try:
        emit("processing", "Starting audio pipeline...", 5)
        transcript, script, scenes = analyze_audio(audio_path, text_prompt, duration)
        if use_ai_visuals:
            run_ai_visuals(scenes)
        else:
            make_plain_backgrounds(scenes)
        total_sec = sum(s["duration_sec"] for s in scenes)
        if total_sec <= 0:
            total_sec = duration * 60
        voiceover = audio_path if use_orig_audio else run_tts(script)
        video = run_video(voiceover, total_sec)
        emit("success", "Audio vlog ready", 100, video=video, scenes=scenes, transcript=transcript, script=script)
    except Exception as e:
        emit("error", str(e))
        traceback.print_exc(file=sys.stderr)

if __name__ == "__main__":
    main()