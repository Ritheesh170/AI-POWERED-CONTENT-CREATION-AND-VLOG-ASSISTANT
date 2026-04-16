import os
import sys
import json
import subprocess
import shutil
from pathlib import Path

SCRIPT_DIR  = Path(__file__).parent.resolve()
OUTPUT_DIR  = SCRIPT_DIR.parent / "outputs"
IMAGE_DIR   = OUTPUT_DIR / "images"
FINAL_VIDEO = "final_vlog.mp4"
FPS         = 25
MIN_SCENE_SEC = 2.0
MAX_SCENE_SEC = 9999.0  # No upper cap — long videos need long scenes


def emit(status, message, percent=None):
    payload = {"status": status, "message": message}
    if percent is not None:
        payload["percent"] = percent
    print(json.dumps(payload), flush=True)


def find_ffmpeg():
    for key in ("FFMPEG_PATH", "FFMPEG"):
        val = os.environ.get(key, "")
        if val and Path(val).exists():
            return val
    ff = shutil.which("ffmpeg")
    if ff:
        return ff
    raise RuntimeError("ffmpeg not found in PATH or environment")


def find_ffprobe():
    for key in ("FFPROBE_PATH", "FFPROBE"):
        val = os.environ.get(key, "")
        if val and Path(val).exists():
            return val
    fp = shutil.which("ffprobe")
    if fp:
        return fp
    raise RuntimeError("ffprobe not found in PATH or environment")


def get_audio_duration(audio_path):
    """
    Measure actual audio duration using ffprobe.
    More reliable than trusting the WAV header or sys.argv,
    especially for manually-merged LINEAR16 WAV files from TTS.
    """
    ffprobe = find_ffprobe()
    result  = subprocess.run([
        ffprobe,
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "json",
        str(audio_path),
    ], capture_output=True, text=True)

    if result.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {result.stderr}")

    data = json.loads(result.stdout)
    duration = float(data["format"]["duration"])
    return duration


def run(cmd):
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr[-800:] if result.stderr else "ffmpeg error")


def gather_images():
    if not IMAGE_DIR.exists():
        return []
    return sorted([
        f for f in IMAGE_DIR.iterdir()
        if f.suffix.lower() in (".png", ".jpg", ".jpeg")
        and f.stem.startswith("scene_")
    ])


def distribute_images(images, total_sec):
    """
    Distribute total_sec evenly across all images.
    Each image gets equal time. Minimum MIN_SCENE_SEC per image.
    No upper cap — a 5-min video with 8 scenes = 37.5s per scene, that is correct.
    Last image absorbs any rounding difference.
    """
    n = len(images)
    if n == 0:
        return []

    base = max(total_sec / n, MIN_SCENE_SEC)
    durations = [base] * n

    # Force exact total sum
    diff = total_sec - sum(durations)
    durations[-1] = max(durations[-1] + diff, MIN_SCENE_SEC)

    return list(zip(images, durations))


def build_slideshow(image_durations, output, total_dur):
    concat = OUTPUT_DIR / "_concat.txt"

    with open(concat, "w", encoding="utf-8") as f:
        for img, dur in image_durations:
            p = str(img).replace("\\", "/")
            f.write(f"file '{p}'\n")
            f.write(f"duration {dur:.4f}\n")
        # ffmpeg concat demuxer needs a trailing entry
        last_img = str(image_durations[-1][0]).replace("\\", "/")
        f.write(f"file '{last_img}'\n")

    run([
        FFMPEG, "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", str(concat),
        "-vf",
        "scale=1920:1080:force_original_aspect_ratio=decrease,"
        "pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,"
        "format=yuv420p",
        "-r", str(FPS),
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "22",
        "-t", f"{total_dur:.4f}",
        str(output),
    ])

    concat.unlink(missing_ok=True)


def mux_audio(video, audio, out):
    run([
        FFMPEG, "-y",
        "-i", str(video),
        "-i", str(audio),
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "192k",
        "-shortest",
        str(out),
    ])


def main():
    global FFMPEG
    FFMPEG = find_ffmpeg()

    if len(sys.argv) < 2:
        emit("error", "Usage: video_builder_pro.py <audio_path> [hint_duration]")
        sys.exit(1)

    audio = Path(sys.argv[1])
    if not audio.exists():
        emit("error", f"Audio not found: {audio}")
        sys.exit(1)

    # ── Measure actual audio duration using ffprobe ───────────────────────────
    # Do NOT trust sys.argv[2] — merged WAV headers can be incorrect,
    # causing video to be cut short. Measure the real duration directly.
    emit("processing", "Measuring audio duration…", 78)
    try:
        duration = get_audio_duration(audio)
        emit("processing", f"Audio duration: {duration:.2f}s ({duration/60:.1f} min)", 79)
    except Exception as e:
        # Fallback to sys.argv[2] if ffprobe fails
        if len(sys.argv) >= 3:
            duration = float(sys.argv[2])
            emit("processing", f"ffprobe failed, using hint: {duration:.2f}s", 79)
        else:
            emit("error", f"Could not determine audio duration: {e}")
            sys.exit(1)

    OUTPUT_DIR.mkdir(exist_ok=True)
    IMAGE_DIR.mkdir(exist_ok=True)

    # ── Gather scene images ───────────────────────────────────────────────────
    emit("processing", "Loading scene images…", 80)
    images = gather_images()

    if not images:
        emit("error", "No scene images found in outputs/images/")
        sys.exit(1)

    emit("processing", f"Found {len(images)} scenes — distributing {duration:.1f}s…", 82)

    # ── Distribute duration ───────────────────────────────────────────────────
    image_durations = distribute_images(images, duration)

    for img, dur in image_durations:
        emit("processing", f"  {img.name}: {dur:.2f}s", None)

    # ── Build slideshow ───────────────────────────────────────────────────────
    emit("processing", "Building slideshow…", 85)
    slide = OUTPUT_DIR / "_slideshow.mp4"
    build_slideshow(image_durations, slide, duration)

    # ── Mux audio ─────────────────────────────────────────────────────────────
    emit("processing", "Adding audio track…", 92)
    final = OUTPUT_DIR / FINAL_VIDEO
    mux_audio(slide, audio, final)

    # ── Cleanup ───────────────────────────────────────────────────────────────
    if slide.exists():
        slide.unlink()

    emit("processing", "Done!", 99)

    print(json.dumps({
        "status":   "success",
        "video":    FINAL_VIDEO,
        "scenes":   len(images),
        "duration": round(duration, 2),
    }), flush=True)


if __name__ == "__main__":
    main()