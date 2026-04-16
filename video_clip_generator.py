"""
video_clip_generator.py — SIMPLE FIXED CLIPS
=============================================
Each image shows for exactly CLIP_DURATION seconds (default 8s).
With 37 scenes for a 5-min video, images change every 8s automatically.
Audio plays continuously over the top — naturally synced by image count.

No complex word-count logic. Simple, reliable, fast.
"""

import os
import sys
import json
import subprocess
import shutil
import requests
from pathlib import Path

FFMPEG_BIN  = os.getenv("FFMPEG_PATH",  "ffmpeg")
FFPROBE_BIN = os.getenv("FFPROBE_PATH", "ffprobe")
HF_API_KEY  = os.getenv("HF_API_KEY",   "")

SVD_API_URL = (
    "https://api-inference.huggingface.co/models/"
    "stabilityai/stable-video-diffusion-img2vid-xt"
)

OUTPUT_FPS    = 25
OUTPUT_WIDTH  = 1920
OUTPUT_HEIGHT = 1080
CRF           = 20
PRESET        = "fast"

# ── Each image shows for this many seconds ────────────────────────────────────
CLIP_DURATION = 8   # seconds per scene image

SCRIPT_DIR  = Path(__file__).parent.resolve()
IMAGE_DIR   = SCRIPT_DIR.parent / "outputs" / "images"
CLIPS_DIR   = SCRIPT_DIR.parent / "outputs" / "clips"
OUTPUT_DIR  = SCRIPT_DIR.parent / "outputs"


def emit(msg: str, pct: int = None):
    obj = {"status": "processing", "message": msg}
    if pct is not None:
        obj["percent"] = pct
    print(json.dumps(obj), flush=True)


def safe_exit(obj: dict):
    print(json.dumps(obj), flush=True)
    sys.exit(0 if obj.get("status") == "success" else 1)


# ── Ken Burns presets (8 motions for variety) ─────────────────────────────────
KEN_BURNS_PRESETS = [
    (1.00, 1.08, "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)", "center zoom in"),
    (1.08, 1.00, "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)", "center zoom out"),
    (1.00, 1.08, "0",                "ih/2-(ih/zoom/2)", "left zoom in"),
    (1.00, 1.08, "iw-(iw/zoom)",     "ih/2-(ih/zoom/2)", "right zoom in"),
    (1.05, 1.05, "0+on*0.4",         "ih/2-(ih/zoom/2)", "pan left to right"),
    (1.05, 1.05, "iw-(iw/zoom)-on*0.4","ih/2-(ih/zoom/2)","pan right to left"),
    (1.00, 1.08, "iw/2-(iw/zoom/2)", "0",                "top zoom in"),
    (1.00, 1.08, "iw/2-(iw/zoom/2)", "ih-(ih/zoom)",     "bottom zoom in"),
]


def ken_burns(img_path: Path, clip_path: Path,
              duration: float, preset_index: int) -> bool:
    n_frames = max(1, int(duration * OUTPUT_FPS))
    zs, ze, x_expr, y_expr, label = KEN_BURNS_PRESETS[preset_index % len(KEN_BURNS_PRESETS)]

    z_step = (ze - zs) / n_frames
    z_sign = "+" if z_step >= 0 else "-"
    z_expr = f"if(lte(zoom,{zs:.4f}),{zs:.4f},zoom{z_sign}{abs(z_step):.6f})"

    vf = (
        f"scale={OUTPUT_WIDTH*2}:{OUTPUT_HEIGHT*2}:flags=lanczos,"
        f"zoompan=z='{z_expr}':x='{x_expr}':y='{y_expr}'"
        f":d={n_frames}:s={OUTPUT_WIDTH}x{OUTPUT_HEIGHT}:fps={OUTPUT_FPS},"
        f"scale={OUTPUT_WIDTH}:{OUTPUT_HEIGHT}"
    )

    cmd = [
        FFMPEG_BIN, "-y", "-loop", "1", "-i", str(img_path),
        "-vf", vf, "-t", str(duration),
        "-c:v", "libx264", "-preset", PRESET, "-crf", str(CRF),
        "-pix_fmt", "yuv420p", "-r", str(OUTPUT_FPS), str(clip_path),
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if r.returncode != 0:
        return static_clip(img_path, clip_path, duration)
    return True


def static_clip(img_path: Path, clip_path: Path, duration: float) -> bool:
    cmd = [
        FFMPEG_BIN, "-y", "-loop", "1", "-i", str(img_path),
        "-vf", (f"scale={OUTPUT_WIDTH}:{OUTPUT_HEIGHT}:"
                f"force_original_aspect_ratio=increase,"
                f"crop={OUTPUT_WIDTH}:{OUTPUT_HEIGHT}"),
        "-t", str(duration),
        "-c:v", "libx264", "-preset", PRESET, "-crf", str(CRF),
        "-pix_fmt", "yuv420p", "-r", str(OUTPUT_FPS), str(clip_path),
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    return r.returncode == 0


def svd_clip(img_path: Path, clip_path: Path) -> bool:
    if not HF_API_KEY:
        return False
    try:
        import time
        with open(img_path, "rb") as f:
            data = f.read()
        resp = requests.post(
            SVD_API_URL,
            headers={"Authorization": f"Bearer {HF_API_KEY}"},
            data=data, timeout=120,
        )
        if resp.status_code == 200:
            tmp = clip_path.with_suffix(".tmp.mp4")
            tmp.write_bytes(resp.content)
            cmd = [
                FFMPEG_BIN, "-y", "-i", str(tmp),
                "-vf", (f"scale={OUTPUT_WIDTH}:{OUTPUT_HEIGHT}:"
                        f"force_original_aspect_ratio=increase,"
                        f"crop={OUTPUT_WIDTH}:{OUTPUT_HEIGHT}"),
                "-c:v", "libx264", "-preset", PRESET, "-crf", str(CRF),
                "-pix_fmt", "yuv420p", "-r", str(OUTPUT_FPS), str(clip_path),
            ]
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            tmp.unlink(missing_ok=True)
            return r.returncode == 0
    except Exception as e:
        emit(f"  SVD error: {e}")
    return False


def build_clip(img_path: Path, clip_path: Path, duration: float, idx: int) -> bool:
    if HF_API_KEY and svd_clip(img_path, clip_path):
        return True
    return ken_burns(img_path, clip_path, duration, preset_index=idx)


def stitch(clip_paths: list, audio_path: Path, output_path: Path) -> bool:
    concat_file = CLIPS_DIR / "concat_list.txt"
    with open(concat_file, "w", encoding="utf-8") as f:
        for cp in clip_paths:
            f.write(f"file '{str(cp.resolve()).replace(chr(92), '/')}'\n")

    cmd = [
        FFMPEG_BIN, "-y",
        "-f", "concat", "-safe", "0", "-i", str(concat_file),
        "-i", str(audio_path),
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "libx264", "-preset", PRESET, "-crf", str(CRF),
        "-c:a", "aac", "-b:a", "192k",
        "-shortest",
        "-movflags", "+faststart",
        str(output_path),
    ]
    emit("Stitching clips + audio…", 88)
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        emit(f"Stitch error: {r.stderr[-300:]}")
        return False
    return True


def main():
    if len(sys.argv) < 3:
        safe_exit({"status": "error",
                   "error": "Usage: video_clip_generator.py <audio> <duration_s>"})

    audio_path     = Path(sys.argv[1])
    audio_duration = float(sys.argv[2])

    if not audio_path.exists():
        safe_exit({"status": "error", "error": f"Audio not found: {audio_path}"})

    images = sorted(
        list(IMAGE_DIR.glob("scene_*.png"))
        + list(IMAGE_DIR.glob("scene_*.jpg"))
        + list(IMAGE_DIR.glob("scene_*.jpeg"))
    )

    if not images:
        safe_exit({"status": "error", "error": "No scene images in outputs/images/"})

    if CLIPS_DIR.exists():
        shutil.rmtree(CLIPS_DIR)
    CLIPS_DIR.mkdir(parents=True, exist_ok=True)

    # ── Simple fixed 8s clips ────────────────────────────────────────────────
    # Each image = CLIP_DURATION seconds
    # Total video = n_images × CLIP_DURATION (audio cuts it at exact length)
    clip_dur   = float(CLIP_DURATION)
    total_clip = len(images) * clip_dur
    mode       = "SVD (AI)" if HF_API_KEY else "Ken Burns"

    emit(
        f"{len(images)} scenes × {clip_dur:.0f}s = {total_clip:.0f}s clips | "
        f"Audio: {audio_duration:.0f}s ({audio_duration/60:.1f} min) | {mode}",
        20
    )

    if total_clip < audio_duration * 0.95:
        # Not enough images to cover audio — warn but continue
        emit(
            f"⚠ Only {total_clip:.0f}s of clips for {audio_duration:.0f}s audio. "
            f"Last image will hold until audio ends.",
            21
        )
        # Extend last clip to cover the gap
        images_extended = list(images)
        extra = audio_duration - total_clip + clip_dur
        clip_durations  = [clip_dur] * (len(images) - 1) + [extra]
    else:
        clip_durations = [clip_dur] * len(images)

    clip_paths = []
    failed     = 0

    for i, (img_path, dur) in enumerate(zip(images, clip_durations)):
        clip_path = CLIPS_DIR / f"clip_{i+1:03d}.mp4"
        pct = 22 + int((i / len(images)) * 62)
        motion = KEN_BURNS_PRESETS[i % len(KEN_BURNS_PRESETS)][4]
        emit(f"Scene {i+1}/{len(images)}: {img_path.name} | {dur:.1f}s | {motion}", pct)

        ok = build_clip(img_path, clip_path, dur, i)

        if ok and clip_path.exists() and clip_path.stat().st_size > 500:
            clip_paths.append(clip_path)
        else:
            emit(f"  ✗ fallback to static")
            if static_clip(img_path, clip_path, dur):
                clip_paths.append(clip_path)
            else:
                failed += 1

    if not clip_paths:
        safe_exit({"status": "error", "error": "All clips failed."})

    emit(f"{len(clip_paths)}/{len(images)} clips ready ({failed} failed)", 85)

    output_path = OUTPUT_DIR / "final_vlog.mp4"
    if not stitch(clip_paths, audio_path, output_path):
        safe_exit({"status": "error", "error": "Stitch failed"})

    if not output_path.exists() or output_path.stat().st_size < 10000:
        safe_exit({"status": "error", "error": "Output empty"})

    size_mb = output_path.stat().st_size / (1024 * 1024)
    emit(f"✓ final_vlog.mp4 — {size_mb:.1f} MB | {audio_duration/60:.1f} min", 99)

    safe_exit({
        "status":       "success",
        "video":        "final_vlog.mp4",
        "clips":        len(clip_paths),
        "failed_clips": failed,
        "duration_s":   audio_duration,
        "duration_min": round(audio_duration / 60, 2),
        "size_mb":      round(size_mb, 2),
        "mode":         mode,
        "clip_duration": clip_dur,
    })


if __name__ == "__main__":
    main()