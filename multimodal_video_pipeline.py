"""
multimodal_video_pipeline.py
stdin JSON: { video_path, audio_path, text_prompt, duration, visualMode }
"""
import sys, os, json, subprocess, tempfile, glob, shutil, traceback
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


def extract_frames(video_path):
    emit("processing", "Extracting video frames...", 10)
    tmp = tempfile.mkdtemp()
    subprocess.run([FFMPEG, "-y", "-i", video_path, "-vf", "fps=1",
                    os.path.join(tmp, "frame_%03d.jpg")], capture_output=True)
    frames = sorted(glob.glob(os.path.join(tmp, "*.jpg")))
    emit("processing", f"{len(frames)} frames extracted", 22)
    return frames, tmp


def analyze_frames(frames, text_prompt, duration):
    emit("processing", "Analyzing frames with Gemini...", 30)
    prompt = f"""You are a professional vlog director.
These frames are from a video. Analyze them and:
1. Write a full spoken vlog SCRIPT (~{duration} minute, {duration * 140}-{duration * 160} words).
2. Create a scene plan with SPECIFIC visual descriptions.

Return ONLY valid JSON:
{{
  "script": "full vlog narration...",
  "scenes": [{{"scene_number": 1, "title": "Scene title", "description": "Specific visual description", "voiceover": "script portion", "duration_sec": 10}}]
}}
User brief: {text_prompt or "none"}"""
    parts = [prompt]
    for f in frames[:10]:
        with open(f, "rb") as img:
            parts.append(Part.from_data(data=img.read(), mime_type="image/jpeg"))
    response = model.generate_content(parts)
    raw = response.text.strip()
    if "```" in raw:
        raw = raw.split("```")[1].replace("json", "").strip()
    data = json.loads(raw)
    scenes = normalize_scenes(data.get("scenes", []))
    emit("processing", f"Script and {len(scenes)} scenes generated", 50)
    return data["script"], scenes


def use_original_frames(frames, scenes):
    emit("processing", "Copying original frames as scene images...", 62)
    os.makedirs(IMAGE_DIR, exist_ok=True)
    for f in os.listdir(IMAGE_DIR):
        if f.startswith("scene_"):
            os.remove(os.path.join(IMAGE_DIR, f))
    n = len(frames)
    for i, _ in enumerate(scenes, start=1):
        idx = min(int((i - 1) / len(scenes) * n), n - 1)
        shutil.copy(frames[idx], os.path.join(IMAGE_DIR, f"scene_{i:03d}.jpg"))


def run_ai_visuals(scenes):
    emit("processing", "Generating AI visuals with Imagen...", 62)
    script_path = os.path.join(os.path.dirname(__file__), "image_generator.py")
    proc = subprocess.run([sys.executable, script_path], input=json.dumps(scenes),
                          text=True, capture_output=True)
    for line in proc.stdout.splitlines():
        try:
            j = json.loads(line)
            if j.get("status") == "processing":
                print(json.dumps(j), flush=True)
        except Exception:
            pass


def extract_video_audio(video_path):
    out = os.path.join(OUTPUT_DIR, "video_audio.mp3")
    proc = subprocess.run([FFMPEG, "-y", "-i", video_path, "-vn",
                           "-acodec", "libmp3lame", "-q:a", "3", out], capture_output=True)
    return out if proc.returncode == 0 and os.path.exists(out) else None


def run_tts(script):
    emit("processing", "Generating TTS voiceover...", 75)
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
    raise RuntimeError(f"TTS failed: {proc.stderr}")


def run_video(audio_path, total_sec):
    emit("processing", "Building final video...", 88)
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
    raise RuntimeError(f"Video build failed:\n{proc.stderr}")


def main():
    data        = json.loads(sys.stdin.read())
    video_path  = data["video_path"]
    audio_path  = data.get("audio_path", "")
    text_prompt = data.get("text_prompt", "")
    duration    = int(data.get("duration", 1))
    visual_mode = data.get("visualMode", "original")
    try:
        emit("processing", "Starting video pipeline...", 5)
        frames, tmp_dir = extract_frames(video_path)
        if not frames:
            raise RuntimeError("No frames could be extracted from the video.")
        script, scenes = analyze_frames(frames, text_prompt, duration)
        if visual_mode == "ai":
            run_ai_visuals(scenes)
        else:
            use_original_frames(frames, scenes)
        total_sec = sum(s["duration_sec"] for s in scenes)
        if total_sec <= 0:
            total_sec = duration * 60
        if audio_path and os.path.exists(audio_path):
            voiceover = audio_path
        else:
            voiceover = extract_video_audio(video_path)
        if not voiceover:
            voiceover = run_tts(script)
        video_file = run_video(voiceover, total_sec)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        emit("success", "Video vlog ready", 100, video=video_file, scenes=scenes, script=script)
    except Exception as e:
        emit("error", str(e))
        traceback.print_exc(file=sys.stderr)

if __name__ == "__main__":
    main()