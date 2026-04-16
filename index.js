import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import cors from "cors";
import multer from "multer";
import { spawn } from "child_process";
import { createServer } from "http";
import { Server } from "socket.io";
import ffmpeg from "fluent-ffmpeg";
import fetch from "node-fetch";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import User from "./models/User.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

/* ─── Execution timer ────────────────────────────────────────────────────── */
function measureExecution(label, fn) {
  return async (...args) => {
    const start = Date.now();
    try {
      const result = await fn(...args);
      const time   = Date.now() - start;
      console.log(`⏱ ${label} Time: ${time}ms`);
      return { result, time };
    } catch (err) {
      console.log(`⏱ ${label} Failed after: ${Date.now() - start}ms`);
      throw err;
    }
  };
}

/* ─── ffmpeg discovery ───────────────────────────────────────────────────── */
function findBin(name) {
  const ext = process.platform === "win32" ? ".exe" : "";
  const candidates = [
    process.env[name.toUpperCase() + "_PATH"],
    `C:\\Program Files\\ffmpeg-8.0.1-essentials_build\\bin\\${name}${ext}`,
    `C:\\ffmpeg\\bin\\${name}${ext}`,
    `C:\\Program Files\\ffmpeg\\bin\\${name}${ext}`,
    `C:\\tools\\ffmpeg\\bin\\${name}${ext}`,
    `C:\\ProgramData\\chocolatey\\bin\\${name}${ext}`,
    path.join(process.env.USERPROFILE || "", "scoop", "shims", `${name}${ext}`),
    path.join(__dirname, "ffmpeg", "bin", `${name}${ext}`),
    `/usr/bin/${name}`,
    `/usr/local/bin/${name}`,
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return name;
}

const FFMPEG_BIN  = findBin("ffmpeg");
const FFPROBE_BIN = findBin("ffprobe");
ffmpeg.setFfmpegPath(FFMPEG_BIN);
ffmpeg.setFfprobePath(FFPROBE_BIN);
console.log(`🎬 ffmpeg:  ${FFMPEG_BIN}`);
console.log(`🎬 ffprobe: ${FFPROBE_BIN}`);

/* ─── App setup ──────────────────────────────────────────────────────────── */
const app        = express();
const PORT       = process.env.PORT || 4000;
const httpServer = createServer(app);
const io         = new Server(httpServer, { cors: { origin: "*" } });

app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use("/outputs", express.static(path.join(__dirname, "outputs")));
io.on("connection", () => console.log("🔌 Client connected"));

/* ─── MongoDB ────────────────────────────────────────────────────────────── */
const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/vlas";
mongoose
  .connect(MONGO_URI)
  .then(() => console.log("🍃 MongoDB connected"))
  .catch((err) => console.error("❌ MongoDB error:", err.message));

/* ─── Directories ────────────────────────────────────────────────────────── */
["uploads", "outputs", "outputs/images", "outputs/clips"].forEach((d) => {
  const full = path.join(__dirname, d);
  if (!fs.existsSync(full)) fs.mkdirSync(full, { recursive: true });
});

/* ─── Multer ─────────────────────────────────────────────────────────────── */
const uploadsDir = path.join(__dirname, "uploads");
const storage    = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename:    (_req, file, cb) =>
    cb(null, `${Date.now()}_${Math.random().toString(36).slice(2)}${path.extname(file.originalname)}`),
});
const upload = multer({ storage, limits: { fileSize: 500 * 1024 * 1024 } });

/* ─── Python runner ──────────────────────────────────────────────────────── */
const VENV_PY    = path.join(__dirname, "venv", "Scripts", "python.exe");
const PYTHON     = fs.existsSync(VENV_PY) ? VENV_PY : "python";
const PYTHON_ENV = {
  ...process.env,
  FFMPEG_PATH:  FFMPEG_BIN,
  FFPROBE_PATH: FFPROBE_BIN,
  PEXELS_API_KEY: process.env.PEXELS_API_KEY || "",
  HF_API_KEY:     process.env.HF_API_KEY     || "",
};
console.log(`🐍 Python: ${PYTHON}`);
console.log(`🖼  Pexels: ${process.env.PEXELS_API_KEY ? "✓ configured" : "⚠ not set (add PEXELS_API_KEY to .env)"}`);
console.log(`🤗 HF API: ${process.env.HF_API_KEY     ? "✓ configured" : "— not set (Ken Burns will be used)"}`);

function runPython(args, stdinData = null) {
  return new Promise((resolve, reject) => {
    const py = spawn(PYTHON, args, { env: PYTHON_ENV, cwd: __dirname });
    let lineBuf = "", lastResult = null, stderrBuf = "";

    if (stdinData !== null) {
      const payload = typeof stdinData === "string" ? stdinData : JSON.stringify(stdinData);
      py.stdin.write(payload);
      py.stdin.end();
    }

    py.stdout.on("data", (chunk) => {
      lineBuf += chunk.toString();
      const lines = lineBuf.split("\n");
      lineBuf = lines.pop();
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        let parsed = null;
        try { parsed = JSON.parse(line); } catch (_) { continue; }
        if (parsed.status === "processing") {
          io.emit("progress-update", parsed);
        } else if (parsed.status === "success" || parsed.status === "error") {
          lastResult = parsed;
        }
      }
    });

    py.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString();
      console.error("🐍", chunk.toString().trim());
    });

    py.on("error", reject);
    py.on("close", () => {
      const tail = lineBuf.trim();
      if (tail) {
        try {
          const p = JSON.parse(tail);
          if (p.status === "success" || p.status === "error") lastResult = p;
        } catch (_) {}
      }
      if (lastResult) resolve(lastResult);
      else reject(new Error(`Python produced no final output.\nstderr: ${stderrBuf.slice(-800)}`));
    });
  });
}

function runPipeline(scriptName, payload) {
  return runPython([path.join(__dirname, "python", scriptName)], payload);
}

function getAudioDuration(audioPath) {
  return new Promise((resolve, reject) =>
    ffmpeg.ffprobe(audioPath, (err, meta) =>
      err
        ? reject(new Error(`ffprobe failed: ${err.message}`))
        : resolve(meta.format.duration)
    )
  );
}

/* ─── Timed wrappers ─────────────────────────────────────────────────────── */
const timedScript = measureExecution("Script Generation", runPython);
const timedTTS    = measureExecution("TTS Generation",    runPython);
const timedScene  = measureExecution("Scene Planning",    runPipeline);
const timedImage  = measureExecution("Image Generation",  runPipeline);
const timedVideo  = measureExecution("Video Generation",  runPython);

/* ════════════════════════════════════════════════════════
   AUTH
════════════════════════════════════════════════════════ */
const JWT_SECRET = process.env.JWT_SECRET || "vlas_dev_secret_change_me";

function signToken(id) {
  return jwt.sign({ id }, JWT_SECRET, { expiresIn: "7d" });
}

function authMiddleware(req, res, next) {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer "))
    return res.status(401).json({ error: "No token" });
  try {
    req.user = jwt.verify(h.slice(7), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

app.post("/api/auth/signup", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password)
      return res.status(400).json({ error: "Name, email and password required" });
    if (password.length < 6)
      return res.status(400).json({ error: "Password must be ≥ 6 characters" });
    if (await User.findOne({ email }))
      return res.status(409).json({ error: "Email already registered" });
    const user = await User.create({ name, email, password });
    res.status(201).json({
      token: signToken(user._id),
      user:  { id: user._id, name: user.name, email: user.email, plan: user.plan },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/auth/signin", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ error: "Email and password required" });
    const user = await User.findOne({ email });
    if (!user || !(await user.matchPassword(password)))
      return res.status(401).json({ error: "Invalid email or password" });
    res.json({
      token: signToken(user._id),
      user:  { id: user._id, name: user.name, email: user.email, plan: user.plan },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/auth/me", authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("-password");
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/auth/tokens", authMiddleware, async (req, res) => {
  try {
    const { youtubeAccessToken, youtubeChannelId, instagramAccessToken, instagramUserId } = req.body;
    const upd = {};
    if (youtubeAccessToken)   upd["youtube.accessToken"]   = youtubeAccessToken;
    if (youtubeChannelId)     upd["youtube.channelId"]     = youtubeChannelId;
    if (instagramAccessToken) upd["instagram.accessToken"] = instagramAccessToken;
    if (instagramUserId)      upd["instagram.igUserId"]    = instagramUserId;
    const user = await User.findByIdAndUpdate(
      req.user.id, { $set: upd }, { new: true }
    ).select("-password");
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ════════════════════════════════════════════════════════
   PEXELS PROXY — lets frontend check connectivity
════════════════════════════════════════════════════════ */
app.get("/api/pexels/status", (_req, res) => {
  res.json({
    configured: !!process.env.PEXELS_API_KEY,
    hf_configured: !!process.env.HF_API_KEY,
  });
});

/* ════════════════════════════════════════════════════════
   SCRIPT — multi-language
════════════════════════════════════════════════════════ */
app.post("/api/generate-script", async (req, res) => {
  const { caption, duration, language = "en" } = req.body;
  if (!caption) return res.status(400).json({ error: "Caption required" });
  try {
    const { result, time } = await timedScript([
      path.join(__dirname, "python", "script_generator.py"),
      caption,
      String(duration || 1),
      language,
    ]);
    if (result.status === "error")
      return res.status(500).json({ ...result, execution_time_ms: time });
    res.json({ ...result, execution_time_ms: time });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/save-script", (req, res) => {
  try {
    const { script } = req.body;
    if (!script) return res.status(400).json({ error: "Script required" });
    fs.writeFileSync(
      path.join(__dirname, "outputs", "current_script.txt"),
      script,
      "utf-8"
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/generate-tts", async (req, res) => {
  const { script, language = "en", duration = 1 } = req.body;
  if (!script) return res.status(400).json({ error: "Script required" });
  io.emit("progress-update", {
    status: "processing", message: "Synthesizing voice…", percent: 10,
  });
  try {
    const { result, time } = await timedTTS(
      [path.join(__dirname, "python", "tts_generator.py")],
      JSON.stringify({ script, language, duration })
    );
    if (result.status === "error")
      return res.status(500).json({ ...result, execution_time_ms: time });
    res.json({ ...result, execution_time_ms: time });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/plan-scenes", async (req, res) => {
  const { script } = req.body;
  if (!script) return res.status(400).json({ error: "Script required" });
  io.emit("progress-update", {
    status: "processing", message: "Planning scenes…", percent: 10,
  });
  try {
    const { result, time } = await timedScene("scene_planner.py", script);
    if (result.status === "error")
      return res.status(500).json({ ...result, execution_time_ms: time });

    // ── Save scenes to disk so video_clip_generator can read voiceover text ──
    if (result.scenes?.length) {
      fs.writeFileSync(
        path.join(__dirname, "outputs", "current_scenes.json"),
        JSON.stringify(result.scenes, null, 2),
        "utf-8"
      );
    }

    res.json({ ...result, execution_time_ms: time });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/generate-visuals", async (req, res) => {
  const { scenes, caption = "" } = req.body;
  if (!scenes) return res.status(400).json({ error: "Scenes required" });
  io.emit("progress-update", {
    status: "processing", message: "Generating visuals (Imagen + Pexels fallback)…", percent: 20,
  });
  try {
    // Pass caption so Pexels can use it as a fallback search query
    const { result, time } = await timedImage("image_generator.py", { scenes, caption });
    if (result.status === "error")
      return res.status(500).json({ ...result, execution_time_ms: time });
    res.json({ ...result, execution_time_ms: time });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ════════════════════════════════════════════════════════
   GENERATE VLOG — now uses video_clip_generator.py
   (Ken Burns animation + Pexels images)
════════════════════════════════════════════════════════ */
app.post("/api/generate-vlog", async (req, res) => {
  const { audio } = req.body;
  if (!audio) return res.status(400).json({ error: "Audio required" });

  const audioPath = path.join(__dirname, "outputs", audio);
  if (!fs.existsSync(audioPath))
    return res.status(400).json({ error: `Audio not found: ${audio}` });

  try {
    const duration = await getAudioDuration(audioPath);

    io.emit("progress-update", {
      status: "processing",
      message: "Animating scenes and building video…",
      percent: 80,
    });

    // ← KEY CHANGE: use video_clip_generator instead of video_builder_pro
    const { result, time } = await timedVideo([
      path.join(__dirname, "python", "video_clip_generator.py"),
      audioPath,
      String(duration),
    ]);

    if (result.status === "error")
      return res.status(500).json({ ...result, execution_time_ms: time });

    res.json({ ...result, execution_time_ms: time });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ─── Multimodal ─────────────────────────────────────────────────────────── */
app.post(
  "/api/multimodal/vlog",
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "video", maxCount: 1 },
    { name: "audio", maxCount: 1 },
  ]),
  async (req, res) => {
    const imageFile = req.files?.image?.[0];
    const videoFile = req.files?.video?.[0];
    const audioFile = req.files?.audio?.[0];
    const {
      textPrompt = "", duration = 1,
      useAiVisuals = "false", useAiVoice = "true",
      useOrigAudio = "true",  visualMode = "original",
    } = req.body;

    let pipelineScript, payload;
    if (videoFile) {
      pipelineScript = "multimodal_video_pipeline.py";
      payload = {
        video_path: videoFile.path,
        audio_path: audioFile?.path || "",
        text_prompt: textPrompt,
        duration: Number(duration),
        visualMode,
      };
    } else if (audioFile) {
      pipelineScript = "multimodal_audio_pipeline.py";
      payload = {
        audio_path: audioFile.path,
        text_prompt: textPrompt,
        duration: Number(duration),
        useAiVisuals, useOrigAudio,
      };
    } else if (imageFile) {
      pipelineScript = "multimodal_image_pipeline.py";
      payload = {
        image_path: imageFile.path,
        text_prompt: textPrompt,
        duration: Number(duration),
        useAiVisuals, useAiVoice,
      };
    } else {
      return res.status(400).json({ error: "image, video, or audio required" });
    }

    io.emit("progress-update", {
      status: "processing", message: "Pipeline starting…", percent: 2,
    });

    try {
      const result = await runPipeline(pipelineScript, payload);
      if (result.status === "error") return res.status(500).json(result);

      // Save scenes for video sync
      if (result.scenes?.length) {
        fs.writeFileSync(
          path.join(__dirname, "outputs", "current_scenes.json"),
          JSON.stringify(result.scenes, null, 2),
          "utf-8"
        );
      }

      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/* ─── Editor ─────────────────────────────────────────────────────────────── */
app.get("/api/editor/scenes", (_req, res) => {
  const imgDir = path.join(__dirname, "outputs", "images");
  if (!fs.existsSync(imgDir)) return res.json({ scenes: [] });
  const files = fs
    .readdirSync(imgDir)
    .filter((f) => /^scene_\d+\.(png|jpg|jpeg)$/i.test(f))
    .sort();
  res.json({
    scenes: files.map((f, i) => ({
      index: i, filename: f, url: `/outputs/images/${f}`,
    })),
  });
});

app.post("/api/editor/replace-scene", upload.single("image"), (req, res) => {
  const { filename } = req.body;
  if (!filename || !req.file)
    return res.status(400).json({ error: "filename and image required" });
  if (!/^scene_\d+\.(png|jpg|jpeg)$/i.test(filename))
    return res.status(400).json({ error: "Invalid filename" });
  const dest = path.join(__dirname, "outputs", "images", filename);
  fs.copyFileSync(req.file.path, dest);
  fs.unlinkSync(req.file.path);
  res.json({ success: true, url: `/outputs/images/${filename}` });
});

app.post("/api/editor/reorder-scenes", (req, res) => {
  const { order } = req.body;
  if (!Array.isArray(order))
    return res.status(400).json({ error: "order array required" });
  const imgDir = path.join(__dirname, "outputs", "images");
  const tmp    = `__tmp_${Date.now()}_`;
  try {
    order.forEach((f, i) => {
      const s = path.join(imgDir, f);
      if (fs.existsSync(s))
        fs.renameSync(s, path.join(imgDir, `${tmp}${i}${path.extname(f)}`));
    });
    order.forEach((f, i) => {
      const t = path.join(imgDir, `${tmp}${i}${path.extname(f)}`);
      if (fs.existsSync(t))
        fs.renameSync(
          t,
          path.join(imgDir, `scene_${String(i + 1).padStart(3, "0")}${path.extname(f)}`)
        );
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/editor/delete-scene", (req, res) => {
  const { filename } = req.body;
  if (!filename || !/^scene_\d+\.(png|jpg|jpeg)$/i.test(filename))
    return res.status(400).json({ error: "Invalid filename" });
  const target = path.join(__dirname, "outputs", "images", filename);
  if (fs.existsSync(target)) fs.unlinkSync(target);
  res.json({ success: true });
});

app.post("/api/editor/add-scene", upload.single("image"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "image required" });
  const imgDir = path.join(__dirname, "outputs", "images");
  const next   =
    fs.readdirSync(imgDir).filter((f) => /^scene_\d+\.(png|jpg|jpeg)$/i.test(f)).length + 1;
  const ext    = path.extname(req.file.originalname) || ".jpg";
  const dest   = path.join(imgDir, `scene_${String(next).padStart(3, "0")}${ext}`);
  fs.copyFileSync(req.file.path, dest);
  fs.unlinkSync(req.file.path);
  res.json({
    success:  true,
    filename: path.basename(dest),
    url:      `/outputs/images/${path.basename(dest)}`,
  });
});

app.post("/api/editor/rebuild-video", async (req, res) => {
  const { audio } = req.body;
  if (!audio) return res.status(400).json({ error: "audio required" });
  const audioPath = path.join(__dirname, "outputs", audio);
  if (!fs.existsSync(audioPath))
    return res.status(400).json({ error: `Audio not found: ${audio}` });

  io.emit("progress-update", {
    status: "processing", message: "Rebuilding video with animated scenes…", percent: 80,
  });
  try {
    const duration = await getAudioDuration(audioPath);
    // Also use the new animated video builder for rebuilds
    const result   = await runPython([
      path.join(__dirname, "python", "video_clip_generator.py"),
      audioPath,
      String(duration),
    ]);
    if (result.status === "error") return res.status(500).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ════════════════════════════════════════════════════════
   SEO TAG SUGGESTIONS
════════════════════════════════════════════════════════ */
app.post("/api/seo/suggest-tags", async (req, res) => {
  const { script = "", title = "", description = "" } = req.body;
  if (!script && !title)
    return res.status(400).json({ error: "script or title required" });
  try {
    const result = await runPython(
      [path.join(__dirname, "python", "tag_generator.py")],
      JSON.stringify({ script, title, description })
    );
    if (result.status === "error") return res.status(500).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ════════════════════════════════════════════════════════
   PUBLISH
════════════════════════════════════════════════════════ */
app.post("/api/publish/youtube", async (req, res) => {
  const {
    refreshToken,
    title,
    description = "",
    tags = [],
    privacyStatus = "private",
  } = req.body;

  if (!refreshToken)
    return res.status(400).json({ error: "refreshToken required" });

  const videoPath = path.join(__dirname, "outputs", "final_vlog.mp4");

  if (!fs.existsSync(videoPath)) {
    return res.status(400).json({
      error: "final_vlog.mp4 not found — build a vlog first",
    });
  }

  try {
    /* 🔑 STEP 1: Get fresh access token */
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });

    const tokenData = await tokenRes.json();

    if (!tokenData.access_token) {
      return res.status(401).json({
        error: "Failed to generate access token",
        details: tokenData,
      });
    }

    const accessToken = tokenData.access_token;

    /* 📤 STEP 2: Initialize upload */
    const initRes = await fetch(
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "video/mp4",
          "X-Upload-Content-Length": String(fs.statSync(videoPath).size),
        },
        body: JSON.stringify({
          snippet: {
            title,
            description,
            tags,
            categoryId: "22",
          },
          status: {
            privacyStatus,
          },
        }),
      }
    );

    if (!initRes.ok) {
      return res.status(initRes.status).json({
        error: `YouTube init failed: ${await initRes.text()}`,
      });
    }

    const uploadUrl = initRes.headers.get("location");

    /* 📦 STEP 3: Upload video */
    const uploadRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(fs.statSync(videoPath).size),
      },
      body: fs.createReadStream(videoPath),
    });

    if (!uploadRes.ok) {
      return res.status(uploadRes.status).json({
        error: `YouTube upload failed: ${await uploadRes.text()}`,
      });
    }

    const data = await uploadRes.json();

    /* ✅ SUCCESS */
    res.json({
      success: true,
      videoId: data.id,
      url: `https://youtube.com/watch?v=${data.id}`,
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/publish/tiktok", async (req, res) => {
  const { accessToken, title = "", privacyLevel = "SELF_ONLY" } = req.body;
  if (!accessToken) return res.status(400).json({ error: "accessToken required" });
  const videoPath = path.join(__dirname, "outputs", "final_vlog.mp4");
  if (!fs.existsSync(videoPath))
    return res.status(400).json({ error: "final_vlog.mp4 not found" });
  const fileSize = fs.statSync(videoPath).size;
  try {
    const initRes = await fetch("https://open.tiktokapis.com/v2/post/publish/video/init/", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        post_info: {
          title, privacy_level: privacyLevel,
          disable_duet: false, disable_comment: false, disable_stitch: false,
        },
        source_info: {
          source: "FILE_UPLOAD",
          video_size: fileSize, chunk_size: fileSize, total_chunk_count: 1,
        },
      }),
    });
    const initData = await initRes.json();
    if (!initRes.ok || initData.error?.code !== "ok")
      return res.status(initRes.status).json({
        error: `TikTok init failed: ${JSON.stringify(initData)}`,
      });
    const uploadRes = await fetch(initData.data.upload_url, {
      method: "PUT",
      headers: {
        "Content-Type":  "video/mp4",
        "Content-Range": `bytes 0-${fileSize - 1}/${fileSize}`,
        "Content-Length": String(fileSize),
      },
      body: fs.createReadStream(videoPath),
    });
    if (!uploadRes.ok)
      return res.status(uploadRes.status).json({
        error: `TikTok upload failed: ${await uploadRes.text()}`,
      });
    res.json({ success: true, publishId: initData.data.publish_id, note: "Check your TikTok account." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/publish/instagram", async (req, res) => {
  const { accessToken, igUserId, caption = "", publicBaseUrl } = req.body;
  if (!accessToken || !igUserId || !publicBaseUrl)
    return res.status(400).json({ error: "accessToken, igUserId, publicBaseUrl required" });
  try {
    const cRes = await fetch(`https://graph.facebook.com/v19.0/${igUserId}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        media_type: "REELS",
        video_url:  `${publicBaseUrl.replace(/\/$/, "")}/outputs/final_vlog.mp4`,
        caption,
        access_token: accessToken,
      }),
    });
    const cData = await cRes.json();
    if (!cRes.ok || cData.error)
      return res.status(cRes.status).json({ error: cData.error?.message || "Container failed" });
    const pRes = await fetch(`https://graph.facebook.com/v19.0/${igUserId}/media_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ creation_id: cData.id, access_token: accessToken }),
    });
    const pData = await pRes.json();
    if (!pRes.ok || pData.error)
      return res.status(pRes.status).json({ error: pData.error?.message || "Publish failed" });
    res.json({ success: true, mediaId: pData.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ════════════════════════════════════════════════════════
   ANALYTICS — YOUTUBE
════════════════════════════════════════════════════════ */
app.get("/api/analytics/youtube", async (req, res) => {
  const { token, channelId, days = 28 } = req.query;
  if (!token || !channelId)
    return res.status(400).json({ error: "token and channelId required" });
  const endDate   = new Date().toISOString().split("T")[0];
  const startDate = new Date(Date.now() - Number(days) * 86400000).toISOString().split("T")[0];
  const h = { Authorization: `Bearer ${token}` };
  try {
    const chData  = await (
      await fetch(`https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet&id=${channelId}`, { headers: h })
    ).json();
    const chStats = chData.items?.[0]?.statistics || {};
    const base    = "https://youtubeanalytics.googleapis.com/v2/reports";
    const common  = `ids=channel==${channelId}&startDate=${startDate}&endDate=${endDate}`;
    const mData   = await (
      await fetch(`${base}?${common}&metrics=views,estimatedMinutesWatched,likes,comments,shares,impressions,impressionClickThroughRate&dimensions=day&sort=day`, { headers: h })
    ).json();
    const tvData  = await (
      await fetch(`${base}?${common}&metrics=views,likes,comments,estimatedMinutesWatched&dimensions=video&sort=-views&maxResults=5`, { headers: h })
    ).json();
    const subData = await (
      await fetch(`${base}?${common}&metrics=subscribersGained,subscribersLost&dimensions=day&sort=day`, { headers: h })
    ).json();
    let topVideos = [];
    if (tvData.rows?.length) {
      const ids   = tvData.rows.map((r) => r[0]).join(",");
      const vData = await (
        await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${ids}`, { headers: h })
      ).json();
      const tm = Object.fromEntries((vData.items || []).map((v) => [v.id, v.snippet.title]));
      topVideos = tvData.rows.map((r) => ({
        id: r[0], title: tm[r[0]] || r[0],
        views: r[1], likes: r[2], comments: r[3], watchMin: r[4],
      }));
    }
    const daily    = (mData.rows   || []).map((r) => ({
      date: r[0], views: r[1], watchMin: r[2], likes: r[3],
      comments: r[4], shares: r[5], impressions: r[6],
      ctr: parseFloat((r[7] * 100).toFixed(2)),
    }));
    const subDaily = (subData.rows || []).map((r) => ({
      date: r[0], gained: r[1], lost: r[2], net: r[1] - r[2],
    }));
    res.json({
      channel:  {
        subscribers: parseInt(chStats.subscriberCount || 0),
        totalViews:  parseInt(chStats.viewCount       || 0),
        videoCount:  parseInt(chStats.videoCount      || 0),
      },
      daily, subDaily, topVideos,
      period: { startDate, endDate, days: Number(days) },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ════════════════════════════════════════════════════════
   ANALYTICS — INSTAGRAM
════════════════════════════════════════════════════════ */
app.get("/api/analytics/instagram", async (req, res) => {
  const { token, igUserId, days = 28 } = req.query;
  if (!token || !igUserId)
    return res.status(400).json({ error: "token and igUserId required" });
  const since = Math.floor((Date.now() - Number(days) * 86400000) / 1000);
  const until = Math.floor(Date.now() / 1000);
  const base  = "https://graph.facebook.com/v19.0";
  try {
    const acctData  = await (
      await fetch(`${base}/${igUserId}?fields=name,username,followers_count,media_count,profile_picture_url&access_token=${token}`)
    ).json();
    const insData   = await (
      await fetch(`${base}/${igUserId}/insights?metric=reach,impressions,profile_views,follower_count&period=day&since=${since}&until=${until}&access_token=${token}`)
    ).json();
    const mediaData = await (
      await fetch(`${base}/${igUserId}/media?fields=id,caption,media_type,timestamp,like_count,comments_count,insights.metric(reach,impressions)&limit=10&access_token=${token}`)
    ).json();
    const mm = {};
    for (const m of insData.data || [])
      for (const v of m.values || []) {
        const d = v.end_time?.split("T")[0] || "";
        if (!mm[d]) mm[d] = { date: d };
        mm[d][m.name] = v.value;
      }
    const daily    = Object.values(mm).sort((a, b) => a.date.localeCompare(b.date));
    const topPosts = (mediaData.data || []).map((m) => ({
      id:          m.id,
      type:        m.media_type,
      timestamp:   m.timestamp,
      caption:     (m.caption || "").slice(0, 80),
      likes:       m.like_count     || 0,
      comments:    m.comments_count || 0,
      reach:       m.insights?.data?.find((i) => i.name === "reach")?.values?.[0]?.value       || 0,
      impressions: m.insights?.data?.find((i) => i.name === "impressions")?.values?.[0]?.value || 0,
    }));
    res.json({
      account: {
        name:       acctData.name,
        username:   acctData.username,
        followers:  acctData.followers_count,
        mediaCount: acctData.media_count,
        avatar:     acctData.profile_picture_url,
      },
      daily, topPosts,
      period: { since, until, days: Number(days) },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ─── Start ──────────────────────────────────────────────────────────────── */
httpServer.listen(PORT, () => {
  console.log(`🚀 VLAS Backend running on http://localhost:${PORT}`);
  console.log(`📷 Image pipeline: Imagen 3 → Pexels → Placeholder`);
  console.log(`🎬 Video pipeline: Ken Burns animation (SVD if HF_API_KEY set)`);
});