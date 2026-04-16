import sys
import json
import os
import re
import vertexai
from dotenv import load_dotenv
from vertexai.generative_models import GenerativeModel, GenerationConfig

load_dotenv()

PROJECT_ID  = os.getenv("GOOGLE_CLOUD_PROJECT")
LOCATION    = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1")
ENDPOINT_ID = os.getenv("VERTEX_ENDPOINT_ID")

if not PROJECT_ID or not ENDPOINT_ID:
    print(json.dumps({"status": "error", "error": "Missing GOOGLE_CLOUD_PROJECT or VERTEX_ENDPOINT_ID"}), flush=True)
    sys.exit(1)

ENDPOINT_PATH = f"projects/{PROJECT_ID}/locations/{LOCATION}/endpoints/{ENDPOINT_ID}"

try:
    vertexai.init(project=PROJECT_ID, location=LOCATION)
except Exception as e:
    print(json.dumps({"status": "error", "error": f"Vertex AI init failed: {str(e)}"}), flush=True)
    sys.exit(1)

def safe_exit(obj):
    print(json.dumps(obj), flush=True)
    sys.exit(0)

def main():
    raw = sys.stdin.read().strip()
    if not raw:
        safe_exit({"status": "error", "error": "No input data"})

    try:
        data = json.loads(raw)
    except Exception:
        safe_exit({"status": "error", "error": "Invalid JSON input"})

    script      = (data.get("script") or "")[:1500]
    title       = (data.get("title") or "")[:200]
    description = (data.get("description") or "")[:500]

    if not script and not title:
        safe_exit({"status": "error", "error": "script or title required"})

    prompt = f"""You are a YouTube SEO expert with deep knowledge of trending topics and search optimization.

Analyze this video content and generate highly optimized YouTube tags:

Title: {title}
Description: {description}
Script excerpt: {script}

Generate 25 YouTube tags following these rules:
1. Mix broad tags (high volume) and specific niche tags (high relevance)
2. Include 5-8 long-tail keyword phrases (3-5 words)
3. Include synonyms and related terms people search for
4. Keep each tag under 30 characters where possible
5. Prioritize tags by search volume and relevance
6. Include trending variations if applicable

Also provide:
- A trending score 1-10 for each tag (10 = highly trending)
- A relevance score 1-10 for each tag (10 = highly relevant)

Return ONLY a valid JSON object in this exact format, no markdown, no explanation:
{{
  "tags": [
    {{"tag": "example tag", "trending": 8, "relevance": 9}},
    ...
  ]
}}"""

    model  = GenerativeModel(ENDPOINT_PATH)
    config = GenerationConfig(temperature=0.4, top_p=0.85, max_output_tokens=1024)

    try:
        print(json.dumps({"status": "processing", "message": "Generating SEO tags…", "percent": 30}), flush=True)
        response = model.generate_content(contents=prompt, generation_config=config)

        if not response.text:
            safe_exit({"status": "error", "error": "Model returned no text"})

        text = response.text.strip()

        # Strip markdown fences if present
        text = re.sub(r'^```(?:json)?\s*', '', text)
        text = re.sub(r'\s*```$', '', text)
        text = text.strip()

        try:
            parsed = json.loads(text)
            tags_raw = parsed.get("tags", [])
        except Exception:
            # Fallback: try to extract tags array
            match = re.search(r'"tags"\s*:\s*(\[.*?\])', text, re.DOTALL)
            if match:
                tags_raw = json.loads(match.group(1))
            else:
                safe_exit({"status": "error", "error": "Could not parse tag response"})

        # Normalize output
        tags = []
        for t in tags_raw:
            if isinstance(t, dict) and "tag" in t:
                tags.append({
                    "tag":       str(t["tag"])[:100],
                    "trending":  int(t.get("trending", 5)),
                    "relevance": int(t.get("relevance", 5)),
                })
            elif isinstance(t, str):
                tags.append({"tag": t[:100], "trending": 5, "relevance": 5})

        # Limit to 500 chars total (YouTube tag limit)
        total_chars = 0
        filtered = []
        for t in tags:
            if total_chars + len(t["tag"]) + 1 <= 500:
                filtered.append(t)
                total_chars += len(t["tag"]) + 1

        safe_exit({
            "status": "success",
            "tags":   filtered,
            "totalChars": total_chars,
            "maxChars":   500,
        })

    except Exception as e:
        safe_exit({"status": "error", "error": f"Tag generation failed: {str(e)}"})

if __name__ == "__main__":
    main()