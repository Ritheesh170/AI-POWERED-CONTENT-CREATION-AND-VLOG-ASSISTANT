import sys
import json
import hashlib
import io
import wave
import re
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

def safe_exit(obj):
    print(json.dumps(obj), flush=True)
    sys.exit(0)

def emit(msg, pct=None):
    obj = {"status": "processing", "message": msg}
    if pct is not None:
        obj["percent"] = pct
    print(json.dumps(obj), flush=True)

# ── Read stdin ────────────────────────────────────────────────────────────────
try:
    raw = sys.stdin.buffer.read().decode("utf-8", errors="replace").strip()
except Exception as e:
    safe_exit({"status": "error", "error": f"stdin read failed: {str(e)}"})

if not raw:
    safe_exit({"status": "error", "error": "No input data"})

try:
    data     = json.loads(raw)
    script   = data.get("script", "").strip()
    language = data.get("language", "en").strip()
    duration = float(data.get("duration", 0))   # target duration in minutes (0 = no adjustment)
except Exception:
    script   = raw
    language = "en"
    duration = 0

if not script:
    safe_exit({"status": "error", "error": "Empty script"})

try:
    from google.cloud import texttospeech
except Exception as e:
    safe_exit({"status": "error", "error": f"TTS import failed: {str(e)}"})

SCRIPT_DIR = Path(__file__).parent.resolve()
OUTPUT_DIR = SCRIPT_DIR.parent / "outputs"

# ── TTS natural WPM at speaking_rate=1.0 ─────────────────────────────────────
# Measured / estimated for each voice — different from script_generator WPM
# (script WPM accounts for listener comprehension pace, TTS WPM is raw output)
TTS_NATURAL_WPM = {
    "en": 155, "te": 85,  "hi": 135, "ta": 82,  "kn": 78,
    "ml": 78,  "mr": 105, "bn": 78,  "gu": 78,  "pa": 78,
    "zh": 185, "ja": 185, "ko": 125, "es": 165, "fr": 155,
    "de": 148, "pt": 165, "it": 158, "nl": 148, "pl": 138,
    "ru": 138, "uk": 133, "ro": 143, "sv": 148, "fi": 128,
    "tr": 138, "ar": 115, "id": 148, "vi": 125, "th": 93,
}

# ── Voice config ──────────────────────────────────────────────────────────────
# (lang_code, voice_name, base_rate, pause_ms, use_ssml)
#
# base_rate  : starting point before dynamic adjustment
# pause_ms   : SSML <break> between sentences (Standard voices only)
# use_ssml   : True = Standard voices support SSML; False = Studio/Neural2 plain text
#
# Rate is NOW COMPUTED DYNAMICALLY in compute_dynamic_rate() to hit the
# target duration exactly.  base_rate is the fallback when duration=0.

VOICE_MAP = {
    "en": ("en-US",  "en-US-Studio-O",    0.82,  0,    False),
    "te": ("te-IN",  "te-IN-Standard-A",  0.95,  900,  True),
    "hi": ("hi-IN",  "hi-IN-Standard-A",  0.95,  700,  True),
    "ta": ("ta-IN",  "ta-IN-Standard-A",  0.95,  750,  True),
    "kn": ("kn-IN",  "kn-IN-Standard-A",  0.95,  750,  True),
    "ml": ("ml-IN",  "ml-IN-Standard-A",  0.95,  750,  True),
    "mr": ("mr-IN",  "mr-IN-Standard-A",  0.95,  700,  True),
    "bn": ("bn-IN",  "bn-IN-Standard-A",  0.95,  750,  True),
    "gu": ("gu-IN",  "gu-IN-Standard-A",  0.95,  750,  True),
    "pa": ("pa-IN",  "pa-IN-Standard-A",  0.95,  750,  True),
    "zh": ("cmn-CN", "cmn-CN-Standard-A", 0.90,  400,  True),
    "ja": ("ja-JP",  "ja-JP-Standard-A",  0.90,  400,  True),
    "ko": ("ko-KR",  "ko-KR-Standard-A",  0.82,  0,    False),
    "es": ("es-ES",  "es-ES-Standard-A",  0.82,  0,    False),
    "fr": ("fr-FR",  "fr-FR-Standard-A",  0.82,  0,    False),
    "de": ("de-DE",  "de-DE-Standard-A",  0.82,  0,    False),
    "pt": ("pt-BR",  "pt-BR-Standard-A",  0.82,  0,    False),
    "ar": ("ar-XA",  "ar-XA-Standard-A",  0.82,  0,    False),
    "ru": ("ru-RU",  "ru-RU-Standard-A",  0.82,  0,    False),
    "tr": ("tr-TR",  "tr-TR-Standard-A",  0.82,  0,    False),
    "it": ("it-IT",  "it-IT-Standard-A",  0.82,  0,    False),
    "nl": ("nl-NL",  "nl-NL-Standard-A",  0.82,  0,    False),
    "id": ("id-ID",  "id-ID-Standard-A",  0.82,  0,    False),
    "vi": ("vi-VN",  "vi-VN-Standard-A",  0.82,  0,    False),
    "th": ("th-TH",  "th-TH-Standard-A",  0.82,  0,    False),
    "sv": ("sv-SE",  "sv-SE-Standard-A",  0.82,  0,    False),
    "pl": ("pl-PL",  "pl-PL-Standard-A",  0.82,  0,    False),
    "uk": ("uk-UA",  "uk-UA-Standard-A",  0.82,  0,    False),
    "ro": ("ro-RO",  "ro-RO-Standard-A",  0.82,  0,    False),
    "fi": ("fi-FI",  "fi-FI-Standard-A",  0.82,  0,    False),
}

MAX_BYTES   = 4500   # Increased from 4000 → fewer chunks per script
MAX_WORKERS = 5      # Parallel TTS threads — Google TTS API is thread-safe
RATE_MIN    = 0.50   # TTS API floor
RATE_MAX    = 2.00   # Practical TTS ceiling (quality degrades above 2.0)


# ── Dynamic rate computation ──────────────────────────────────────────────────
def compute_dynamic_rate(script, language, duration_min, base_rate, pause_ms, use_ssml):
    """
    Calculate speaking_rate so TTS output duration ≈ target_duration.

    Algorithm
    ---------
    1. Estimate how long the script takes to speak at rate=1.0
       natural_speech_s = word_count / (natural_wpm / 60)
    2. Add SSML pause overhead (only for Standard voices with pauses)
       pause_overhead_s = sentence_count × pause_ms / 1000
    3. Desired rate  = (natural_speech_s + pause_overhead_s) / target_s

    Then proportionally scale pause_ms so pauses don't dominate when
    the rate shifts significantly.

    Returns: (adjusted_rate, adjusted_pause_ms)
    """
    if duration_min <= 0:
        return base_rate, pause_ms

    target_s       = duration_min * 60
    word_count     = len(script.split())
    natural_wpm    = TTS_NATURAL_WPM.get(language, 130)
    natural_s      = word_count / (natural_wpm / 60)

    if use_ssml and pause_ms > 0:
        sentence_count = len(re.findall(r'[.!?।\u3002\uff01\uff1f]', script))
        pause_overhead = sentence_count * pause_ms / 1000
        natural_s     += pause_overhead

    raw_rate       = natural_s / target_s
    adjusted_rate  = round(max(RATE_MIN, min(RATE_MAX, raw_rate)), 3)

    # Scale pause_ms proportionally so pauses stay consistent with rate
    adjusted_pause = pause_ms
    if use_ssml and pause_ms > 0 and raw_rate > 0:
        scale          = adjusted_rate / raw_rate   # <1 if clamped
        adjusted_pause = int(pause_ms * scale)
        adjusted_pause = max(100, min(1500, adjusted_pause))

    return adjusted_rate, adjusted_pause


# ── SSML helpers ──────────────────────────────────────────────────────────────
def build_ssml(text, pause_ms, rate):
    """Build valid SSML with sentence-level pauses and prosody rate."""
    for old, new in [("&","&amp;"),("<","&lt;"),(">","&gt;"),('"',"&quot;"),("'","&apos;")]:
        text = text.replace(old, new)
    sentences = re.split(r'(?<=[.!?।\u3002\uff01\uff1f])\s+', text)
    pause_tag = f'<break time="{pause_ms}ms"/>'
    body      = " ".join(s.strip() + pause_tag for s in sentences if s.strip())
    return f'<speak><prosody rate="{rate}">{body}</prosody></speak>'


def split_plain(text):
    """Split plain text into byte-safe chunks at sentence boundaries."""
    text      = " ".join(text.split())
    sentences = re.split(r'(?<=[.!?।\u3002\uff01\uff1f])\s+', text)
    chunks, current = [], ""
    for s in sentences:
        s    = s.strip()
        test = (current + " " + s).strip() if current else s
        if len(test.encode("utf-8")) < MAX_BYTES:
            current = test
        else:
            if current:
                chunks.append(current)
            current = s
    if current:
        chunks.append(current)
    return chunks or [text[:500]]


def split_ssml_chunks(text, pause_ms, rate):
    """Split text into <speak>…</speak> SSML chunks within MAX_BYTES."""
    text      = " ".join(text.split())
    sentences = re.split(r'(?<=[.!?।\u3002\uff01\uff1f])\s+', text)
    chunks, current_sents = [], []
    for s in sentences:
        s = s.strip()
        if not s:
            continue
        test_sents = current_sents + [s]
        test_ssml  = build_ssml(" ".join(test_sents), pause_ms, rate)
        if len(test_ssml.encode("utf-8")) < MAX_BYTES:
            current_sents = test_sents
        else:
            if current_sents:
                chunks.append(build_ssml(" ".join(current_sents), pause_ms, rate))
            current_sents = [s]
    if current_sents:
        chunks.append(build_ssml(" ".join(current_sents), pause_ms, rate))
    return chunks or [build_ssml(text[:300], pause_ms, rate)]


# ── WAV merge ─────────────────────────────────────────────────────────────────
def merge_wav(wav_list):
    """
    Merge LINEAR16 WAV byte strings into one correct WAV.
    Writes nframes explicitly so ffprobe reports the right duration.
    """
    all_frames = b""
    params     = None
    for wav_bytes in wav_list:
        try:
            with wave.open(io.BytesIO(wav_bytes), 'rb') as wf:
                if params is None:
                    params = wf.getparams()
                all_frames += wf.readframes(wf.getnframes())
        except Exception as e:
            emit(f"Warning: chunk merge issue: {e}")
    if not all_frames or params is None:
        raise RuntimeError("No audio frames to merge")
    correct_nframes = len(all_frames) // (params.sampwidth * params.nchannels)
    out = io.BytesIO()
    with wave.open(out, 'wb') as wf:
        wf.setnchannels(params.nchannels)
        wf.setsampwidth(params.sampwidth)
        wf.setframerate(params.framerate)
        wf.setnframes(correct_nframes)
        wf.setcomptype(params.comptype, params.compname)
        wf.writeframes(all_frames)
    return out.getvalue()


# ── Parallel synthesizer ──────────────────────────────────────────────────────
def synthesize_chunk(args):
    """
    Synthesize a single chunk.  Runs inside a ThreadPoolExecutor thread.
    Returns (original_index, audio_bytes) so chunks can be reassembled in order.
    """
    idx, chunk, client, voice_params, audio_cfg, use_ssml_input = args
    for attempt in range(3):
        try:
            inp = texttospeech.SynthesisInput(
                ssml=chunk if use_ssml_input  else None,
                text=chunk if not use_ssml_input else None,
            )
            res = client.synthesize_speech(
                input=inp,
                voice=voice_params,
                audio_config=audio_cfg,
            )
            return idx, res.audio_content
        except Exception as e:
            err = str(e)
            if ("429" in err or "quota" in err.lower() or "RESOURCE_EXHAUSTED" in err) and attempt < 2:
                time.sleep(3 * (attempt + 1))
                continue
            raise RuntimeError(f"Chunk {idx} failed: {err}")
    raise RuntimeError(f"Chunk {idx} exhausted retries")


# ── Main ──────────────────────────────────────────────────────────────────────
try:
    lang_code, voice_name, base_rate, pause_ms, use_ssml = VOICE_MAP.get(
        language, ("en-US", "en-US-Standard-B", 0.82, 0, False)
    )

    # ── 1. Compute rate dynamically to match target duration ──────────────────
    rate, pause_ms = compute_dynamic_rate(
        script, language, duration, base_rate, pause_ms, use_ssml
    )

    word_count    = len(script.split())
    est_duration  = (word_count / TTS_NATURAL_WPM.get(language, 130)) / rate
    emit(
        f"Voice: {voice_name} | rate={rate} (base={base_rate}) | "
        f"SSML={use_ssml} | pause={pause_ms}ms | "
        f"target={duration:.1f}min | est={est_duration:.1f}min | {word_count} words",
        5
    )

    client       = texttospeech.TextToSpeechClient()
    voice_params = texttospeech.VoiceSelectionParams(
        language_code=lang_code,
        name=voice_name,
    )

    # ── 2. Build chunks ───────────────────────────────────────────────────────
    if use_ssml and pause_ms > 0:
        chunks         = split_ssml_chunks(script, pause_ms, rate)
        use_ssml_input = True
        audio_cfg      = texttospeech.AudioConfig(
            audio_encoding=texttospeech.AudioEncoding.LINEAR16,
            # Note: speaking_rate is embedded in SSML <prosody rate="…">
            # Cannot set it here for SSML input — Google ignores it.
        )
    else:
        chunks         = split_plain(script)
        use_ssml_input = False
        audio_cfg      = texttospeech.AudioConfig(
            audio_encoding=texttospeech.AudioEncoding.LINEAR16,
            speaking_rate=rate,
        )

    emit(
        f"Synthesizing {len(chunks)} chunks in parallel "
        f"(workers={min(MAX_WORKERS, len(chunks))}, mode={'SSML' if use_ssml_input else 'plain'})…",
        8
    )

    # ── 3. Parallel synthesis ─────────────────────────────────────────────────
    # ThreadPoolExecutor is safe here — TextToSpeechClient is thread-safe.
    # Chunks are processed concurrently but reassembled in original order.
    wav_results = [None] * len(chunks)
    args_list   = [
        (i, chunk, client, voice_params, audio_cfg, use_ssml_input)
        for i, chunk in enumerate(chunks)
    ]
    completed   = 0
    n_workers   = min(MAX_WORKERS, len(chunks))

    with ThreadPoolExecutor(max_workers=n_workers) as executor:
        future_map = {
            executor.submit(synthesize_chunk, args): args[0]
            for args in args_list
        }
        for future in as_completed(future_map):
            original_idx = future_map[future]
            completed   += 1
            pct          = 10 + int((completed / len(chunks)) * 75)
            try:
                chunk_idx, audio_content  = future.result()
                wav_results[chunk_idx]    = audio_content
                emit(f"Chunk {completed}/{len(chunks)} synthesized ✓", pct)
            except Exception as e:
                emit(f"Chunk {original_idx} failed: {e}", pct)

    # ── 4. Merge ──────────────────────────────────────────────────────────────
    valid_chunks = [c for c in wav_results if c is not None]
    if not valid_chunks:
        safe_exit({"status": "error", "error": "All TTS chunks failed — check quota and credentials"})

    failed = len(chunks) - len(valid_chunks)
    if failed:
        emit(f"Warning: {failed} chunk(s) failed — audio may be shorter than expected", 87)

    emit("Merging audio chunks…", 88)
    merged = merge_wav(valid_chunks)

    # ── 5. Save ───────────────────────────────────────────────────────────────
    OUTPUT_DIR.mkdir(exist_ok=True)
    h        = hashlib.sha256(script.encode("utf-8")).hexdigest()[:10]
    filename = f"vlog_audio_{h}.wav"

    with open(OUTPUT_DIR / filename, "wb") as f:
        f.write(merged)

    (OUTPUT_DIR / "current_script.txt").write_text(script, encoding="utf-8")

    safe_exit({
        "status":        "success",
        "audio":         filename,
        "chunks":        len(valid_chunks),
        "language":      language,
        "voice":         voice_name,
        "speaking_rate": rate,
        "target_min":    duration,
        "est_min":       round(est_duration, 2),
    })

except Exception as e:
    safe_exit({"status": "error", "error": str(e)})