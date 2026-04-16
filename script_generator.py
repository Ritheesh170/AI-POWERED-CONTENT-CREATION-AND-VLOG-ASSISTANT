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

if not PROJECT_ID or not ENDPOINT_ID:
    print(json.dumps({"error": "Missing GOOGLE_CLOUD_PROJECT or VERTEX_ENDPOINT_ID"}), flush=True)
    sys.exit(1)

ENDPOINT_PATH = f"projects/{PROJECT_ID}/locations/{LOCATION}/endpoints/{ENDPOINT_ID}"

vertexai.init(project=PROJECT_ID, location=LOCATION)

# ── Words per minute calibrated from real TTS measurements ────────────────────
WORDS_PER_MIN = {
    "en": 165, "te": 95,  "hi": 155, "ta": 95,  "kn": 64,
    "ml": 63,  "mr": 85,  "bn": 64,  "gu": 64,  "pa": 64,
    "zh": 200, "ja": 200, "ko": 130, "es": 180, "fr": 170,
    "de": 160, "pt": 180, "it": 170, "nl": 160, "pl": 150,
    "ru": 150, "uk": 145, "ro": 155, "sv": 160, "fi": 140,
    "tr": 150, "ar": 120, "id": 160, "vi": 130, "th": 100,
}

DEFAULT_WPM = 150

LANGUAGE_NAMES = {
    "en": "English",    "te": "Telugu",      "hi": "Hindi",
    "ta": "Tamil",      "kn": "Kannada",     "ml": "Malayalam",
    "mr": "Marathi",    "bn": "Bengali",     "gu": "Gujarati",
    "pa": "Punjabi",    "zh": "Mandarin Chinese", "ja": "Japanese",
    "ko": "Korean",     "es": "Spanish",     "fr": "French",
    "de": "German",     "pt": "Portuguese",  "it": "Italian",
    "nl": "Dutch",      "pl": "Polish",      "ru": "Russian",
    "uk": "Ukrainian",  "ro": "Romanian",    "sv": "Swedish",
    "fi": "Finnish",    "tr": "Turkish",     "ar": "Arabic",
    "id": "Indonesian", "vi": "Vietnamese",  "th": "Thai",
}

LANGUAGE_HINTS = {
    "te": "Write entirely in Telugu. Natural spoken Telugu as a vlogger.",
    "hi": "Write entirely in Hindi using Devanagari script.",
    "ta": "Write entirely in Tamil.",
    "kn": "Write entirely in Kannada.",
    "ml": "Write entirely in Malayalam.",
    "mr": "Write entirely in Marathi.",
    "bn": "Write entirely in Bengali.",
    "gu": "Write entirely in Gujarati.",
    "pa": "Write entirely in Punjabi.",
    "zh": "Write entirely in Mandarin Chinese.",
    "ja": "Write entirely in Japanese.",
    "ko": "Write entirely in Korean.",
    "ar": "Write entirely in Arabic.",
    "th": "Write entirely in Thai.",
}

# Max words safely generated per API call within 8192 token limit
SAFE_WORDS_PER_CALL = {
    "te": 600,  "hi": 500,  "ta": 400,  "kn": 400,  "ml": 400,
    "mr": 500,  "bn": 400,  "gu": 400,  "pa": 400,
    "zh": 600,  "ja": 600,  "ko": 800,  "ar": 500,  "th": 500,
    "en": 1200, "es": 1200, "fr": 1200, "de": 1100, "pt": 1200,
    "it": 1200, "nl": 1100, "pl": 1100, "ru": 1100, "uk": 1100,
    "ro": 1100, "sv": 1200, "fi": 1000, "tr": 1100,
    "id": 1200, "vi": 1000,
}
DEFAULT_SAFE_WORDS = 1500

# Acceptable word count tolerance (±5% of target)
WORD_TOLERANCE = 0.05
# Max recovery attempts when script is too short
MAX_RECOVERY_ATTEMPTS = 2


def clean_text(text):
    text = re.sub(r'```.*?```', '', text, flags=re.DOTALL)
    text = re.sub(r'[*_#~`]', '', text)
    text = re.sub(r'\s+', ' ', text)
    return text.strip()


def count_words(text):
    """Count words — handles CJK and space-delimited languages."""
    # For CJK scripts, count characters as rough word proxy
    cjk_chars = len(re.findall(r'[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]', text))
    if cjk_chars > len(text) * 0.3:
        return cjk_chars
    return len(text.split())


def smart_trim(text, max_words, tolerance=WORD_TOLERANCE):
    """
    Trim text to max_words at a sentence boundary.
    Returns (trimmed_text, within_tolerance).
    within_tolerance=False signals the caller to run a recovery pass.
    """
    words = text.split()
    actual = len(words)

    # Already at or under target
    if actual <= max_words:
        within = actual >= max_words * (1 - tolerance)
        return text, within

    # Use a wide lookahead so we find a sentence boundary close to the target
    lookahead = 150  # was 60 — increased for better boundary finding
    buffer = " ".join(words[:max_words + lookahead])
    matches = list(re.finditer(r'[.!?।\u3002\uff01\uff1f]', buffer))

    if matches:
        trimmed = buffer[:matches[-1].end()].strip()
        trimmed_count = len(trimmed.split())
        within = trimmed_count >= max_words * (1 - tolerance)
        return trimmed, within

    # Fallback: hard cut at max_words
    trimmed = " ".join(words[:max_words])
    return trimmed, True


def ensure_ending(text):
    """Make sure the script ends on a complete sentence."""
    text = text.strip()
    if text and text[-1] not in ".!?।\u3002\uff01\uff1f":
        m = list(re.finditer(r'[.!?।\u3002\uff01\uff1f]', text))
        if m:
            return text[:m[-1].end()].strip()
    return text


def generate_part(model, config_gen, caption, lang_name, lang_hint,
                  part_num, total_parts, target_words, previous_text="",
                  is_recovery=False):
    """Generate one part (or a recovery continuation) of the script."""

    if is_recovery:
        last = previous_text[-300:].strip() if previous_text else ""
        position = (
            f"The script is too short. Continue naturally from where it left off.\n"
            f"Previous text ends: \"...{last}\"\n"
            f"Write approximately {target_words} more words to meet the duration.\n"
            f"DO NOT re-introduce the topic. Just continue speaking naturally."
        )
    elif total_parts == 1:
        position = (
            f"Write a complete narration from start to finish.\n"
            f"Target: exactly {target_words} words.\n"
            f"End with a proper conclusion."
        )
    elif part_num == 1:
        position = (
            f"PART 1 of {total_parts}: Write the introduction and opening.\n"
            f"Target: {target_words} words.\n"
            f"DO NOT conclude — story continues."
        )
    elif part_num == total_parts:
        last = previous_text[-250:].strip() if previous_text else ""
        position = (
            f"FINAL PART ({part_num}/{total_parts}).\n"
            f"Previous text ends: \"...{last}\"\n"
            f"Continue naturally and bring to a proper end.\n"
            f"Target: {target_words} words."
        )
    else:
        last = previous_text[-250:].strip() if previous_text else ""
        position = (
            f"PART {part_num}/{total_parts}.\n"
            f"Previous text ends: \"...{last}\"\n"
            f"Continue naturally. DO NOT conclude.\n"
            f"Target: {target_words} words."
        )

    lang_rule = f"\nLANGUAGE: {lang_hint}\n" if lang_hint else ""

    prompt = f"""You are a vlog creator speaking naturally to your audience.
{lang_rule}
Topic: {caption}

{position}

RULES:
- First-person narration only
- Conversational tone — speak naturally out loud
- NO headings, bullet points, or formatting
- NO scene directions or camera notes
- NO meta commentary
- ONLY spoken words — pure flowing narration
- Write in {lang_name} only
"""

    response = model.generate_content(
        contents=prompt,
        generation_config=config_gen,
    )

    return clean_text(response.text or "")


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: script_generator.py <caption> <duration> [lang]"}), flush=True)
        sys.exit(1)

    caption  = sys.argv[1].strip()
    duration = int(sys.argv[2])
    language = sys.argv[3].strip() if len(sys.argv) > 3 else "en"

    lang_name = LANGUAGE_NAMES.get(language, "English")
    lang_hint = LANGUAGE_HINTS.get(language, "")
    wpm       = WORDS_PER_MIN.get(language, DEFAULT_WPM)

    total_words    = duration * wpm
    safe_words     = SAFE_WORDS_PER_CALL.get(language, DEFAULT_SAFE_WORDS)
    total_parts    = max(1, -(-total_words // safe_words))  # ceiling division
    words_per_part = total_words // total_parts

    print(json.dumps({
        "status":  "processing",
        "message": f"Generating {duration} min {lang_name} script — {total_words} words in {total_parts} part(s)…",
        "percent": 5,
    }), flush=True)

    model = GenerativeModel(ENDPOINT_PATH)
    config_gen = GenerationConfig(
        temperature=0.75,
        top_p=0.90,
        max_output_tokens=8192,
    )

    # ── Phase 1: Generate all parts ───────────────────────────────────────────
    parts    = []
    combined = ""

    for i in range(total_parts):
        part_num = i + 1

        print(json.dumps({
            "status":  "processing",
            "message": f"Writing part {part_num}/{total_parts} (~{words_per_part} words)…",
            "percent": 5 + int((i / total_parts) * 70),
        }), flush=True)

        for attempt in range(2):
            try:
                part_text = generate_part(
                    model         = model,
                    config_gen    = config_gen,
                    caption       = caption,
                    lang_name     = lang_name,
                    lang_hint     = lang_hint,
                    part_num      = part_num,
                    total_parts   = total_parts,
                    target_words  = words_per_part,
                    previous_text = combined,
                )
                if part_text:
                    parts.append(part_text)
                    combined = " ".join(parts)
                    break
            except Exception as e:
                if attempt == 1:
                    print(json.dumps({
                        "status":  "processing",
                        "message": f"Part {part_num} failed: {str(e)}",
                        "percent": 10,
                    }), flush=True)

    if not combined:
        print(json.dumps({"error": "No content generated"}), flush=True)
        sys.exit(1)

    # ── Phase 2: Trim overages ────────────────────────────────────────────────
    combined, within_tolerance = smart_trim(combined, total_words)

    # ── Phase 3: Recovery — fill shortfalls ──────────────────────────────────
    for recovery_attempt in range(MAX_RECOVERY_ATTEMPTS):
        actual_words = count_words(combined)
        shortfall    = total_words - actual_words

        if actual_words >= total_words * (1 - WORD_TOLERANCE):
            # Within acceptable range — stop
            break

        print(json.dumps({
            "status":  "processing",
            "message": f"Script is {shortfall} words short — generating recovery content (attempt {recovery_attempt + 1}/{MAX_RECOVERY_ATTEMPTS})…",
            "percent": 80 + recovery_attempt * 5,
        }), flush=True)

        try:
            filler = generate_part(
                model         = model,
                config_gen    = config_gen,
                caption       = caption,
                lang_name     = lang_name,
                lang_hint     = lang_hint,
                part_num      = total_parts + 1,
                total_parts   = total_parts + 1,
                target_words  = shortfall,
                previous_text = combined,
                is_recovery   = True,
            )
            if filler:
                combined = combined.rstrip() + " " + filler
                combined, _ = smart_trim(combined, total_words)
        except Exception as e:
            print(json.dumps({
                "status":  "processing",
                "message": f"Recovery attempt {recovery_attempt + 1} failed: {str(e)}",
                "percent": 82,
            }), flush=True)
            break

    # ── Phase 4: Final cleanup ────────────────────────────────────────────────
    combined     = ensure_ending(combined)
    actual_words = count_words(combined)

    accuracy_pct = round((actual_words / total_words) * 100, 1)

    print(json.dumps({
        "status":  "processing",
        "message": f"Script complete: {actual_words} words (target: {total_words}, accuracy: {accuracy_pct}%)",
        "percent": 90,
    }), flush=True)

    print(json.dumps({
        "status":       "success",
        "script":       combined,
        "words":        actual_words,
        "target_words": total_words,
        "metadata": {
            "duration_requested": duration,
            "language":           language,
            "language_name":      lang_name,
            "target_words":       total_words,
            "actual_words":       actual_words,
            "accuracy_percent":   accuracy_pct,
        },
    }), flush=True)


if __name__ == "__main__":
    main()