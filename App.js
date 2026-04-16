import React, { useState, useEffect, useRef, useCallback } from "react";
import axios from "axios";
import { io } from "socket.io-client";
import "./VLAS.css";

const API    = "http://localhost:4000";
const socket = io(API);

const LANGUAGES = [
  { code: "en", label: "English"    },
  { code: "te", label: "Telugu"     },
  { code: "hi", label: "Hindi"      },
  { code: "ta", label: "Tamil"      },
  { code: "kn", label: "Kannada"    },
  { code: "ml", label: "Malayalam"  },
  { code: "mr", label: "Marathi"    },
  { code: "bn", label: "Bengali"    },
  { code: "gu", label: "Gujarati"   },
  { code: "pa", label: "Punjabi"    },
  { code: "es", label: "Spanish"    },
  { code: "fr", label: "French"     },
  { code: "de", label: "German"     },
  { code: "zh", label: "Chinese"    },
  { code: "ja", label: "Japanese"   },
  { code: "ko", label: "Korean"     },
  { code: "pt", label: "Portuguese" },
  { code: "ar", label: "Arabic"     },
  { code: "ru", label: "Russian"    },
  { code: "tr", label: "Turkish"    },
  { code: "it", label: "Italian"    },
  { code: "nl", label: "Dutch"      },
  { code: "id", label: "Indonesian" },
  { code: "vi", label: "Vietnamese" },
  { code: "th", label: "Thai"       },
];

/* ─── Auth helpers ───────────────────────────────────────────────────────── */
function getToken() { return localStorage.getItem("vlas_token"); }
function getUser()  {
  try { return JSON.parse(localStorage.getItem("vlas_user") || "null"); }
  catch { return null; }
}
function authHeaders() { return { Authorization: `Bearer ${getToken()}` }; }

/* ─── Ripple Button ──────────────────────────────────────────────────────── */
function RippleBtn({ onClick, disabled, className, children, style }) {
  const ref = useRef(null);
  const fire = (e) => {
    if (disabled) return;
    const btn = ref.current;
    const r   = btn.getBoundingClientRect();
    const span = document.createElement("span");
    span.className  = "ripple-fx";
    span.style.left = `${e.clientX - r.left - 50}px`;
    span.style.top  = `${e.clientY - r.top  - 50}px`;
    btn.appendChild(span);
    setTimeout(() => span.remove(), 650);
    onClick && onClick(e);
  };
  return (
    <button ref={ref} className={className} disabled={disabled} onClick={fire}
      style={{ position: "relative", overflow: "hidden", ...style }}>
      {children}
    </button>
  );
}

/* ─── Toggle Row ─────────────────────────────────────────────────────────── */
function ToggleRow({ label, sub, value, onChange }) {
  return (
    <div className="toggle-row" onClick={() => onChange(!value)}>
      <div className="toggle-row-text">
        <span className="toggle-label">{label}</span>
        {sub && <span className="toggle-sub">{sub}</span>}
      </div>
      <div className={`toggle-switch${value ? " toggle-on" : ""}`}>
        <div className="toggle-knob" />
      </div>
    </div>
  );
}

/* ─── Upload Zone ────────────────────────────────────────────────────────── */
function UploadZone({ label, icon, hint, accept, file, onFile, onClear }) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);
  return (
    <div className={`upload-zone${file ? " upload-zone-filled" : ""}${drag ? " upload-zone-drag" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
      onClick={() => inputRef.current?.click()}>
      <div className="upload-icon">{icon}</div>
      <div className="upload-label">{label}</div>
      <div className="upload-hint">{file ? file.name : hint}</div>
      {!file && <div className="upload-drop-cue">Drop or click</div>}
      {file  && <button className="upload-clear" onClick={(e) => { e.stopPropagation(); onClear(); }}>✕</button>}
      <input ref={inputRef} type="file" accept={accept} className="upload-input"
        onChange={(e) => { const f = e.target.files[0]; if (f) onFile(f); e.target.value = ""; }} />
    </div>
  );
}

/* ─── Scene Card ─────────────────────────────────────────────────────────── */
function SceneCard({ sc, i }) {
  const [show, setShow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShow(true), i * 70); return () => clearTimeout(t); }, [i]);
  return (
    <div className={`scene-row${show ? " scene-visible" : ""}`}>
      <div className="scene-num">{String(sc.scene_number ?? i + 1).padStart(2, "0")}</div>
      <div className="scene-info">
        <div className="scene-title">{sc.title}</div>
        <div className="scene-desc">{sc.voiceover || sc.description}</div>
      </div>
      <div className="scene-dur">{sc.duration_sec ?? sc.duration_seconds ?? "–"}s</div>
    </div>
  );
}

/* ─── Editor Tile ────────────────────────────────────────────────────────── */
function EditorTile({ scene, index, selected, onSelect, onReplace, onDelete, onDragStart, onDragOver, onDrop, cacheBust }) {
  const fileRef = useRef(null);
  return (
    <div className={`editor-tile${selected ? " editor-tile-selected" : ""}`}
      draggable
      onDragStart={() => onDragStart(index)}
      onDragOver={(e) => { e.preventDefault(); onDragOver(index); }}
      onDrop={() => onDrop(index)}
      onClick={() => onSelect(index)}>
      <img src={`${API}${scene.url}?v=${cacheBust}`} alt={scene.filename} className="editor-tile-img" />
      <div className="editor-tile-label">{String(index + 1).padStart(2, "0")}</div>
      <div className="editor-tile-actions">
        <button className="editor-tile-btn" onClick={(e) => { e.stopPropagation(); fileRef.current?.click(); }}>⟳ Replace</button>
        <button className="editor-tile-btn editor-tile-del" onClick={(e) => { e.stopPropagation(); onDelete(scene.filename); }}>✕ Delete</button>
      </div>
      <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files[0]; if (f) onReplace(scene.filename, f); e.target.value = ""; }} />
    </div>
  );
}

/* ─── Mini Chart (SVG) ───────────────────────────────────────────────────── */
function MiniLineChart({ data, valueKey, color = "#f4602a", label }) {
  if (!data?.length) return <div className="chart-empty">No data</div>;
  const vals   = data.map((d) => d[valueKey] || 0);
  const max    = Math.max(...vals, 1);
  const min    = Math.min(...vals);
  const W = 340, H = 90, pad = 8;
  const pts = vals.map((v, i) => {
    const x = pad + (i / Math.max(vals.length - 1, 1)) * (W - pad * 2);
    const y = H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2);
    return `${x},${y}`;
  });
  const polyline = pts.join(" ");
  const area     = `${pad},${H - pad} ${polyline} ${W - pad},${H - pad}`;
  return (
    <div className="mini-chart">
      <div className="mini-chart-label">{label}</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 90 }}>
        <defs>
          <linearGradient id={`grad-${valueKey}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.25" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <polygon points={area} fill={`url(#grad-${valueKey})`} />
        <polyline points={polyline} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={pts[pts.length - 1].split(",")[0]} cy={pts[pts.length - 1].split(",")[1]} r="3" fill={color} />
      </svg>
      <div className="mini-chart-footer">
        <span>{data[0]?.date || ""}</span>
        <span style={{ color, fontWeight: 700 }}>{vals[vals.length - 1]?.toLocaleString()}</span>
        <span>{data[data.length - 1]?.date || ""}</span>
      </div>
    </div>
  );
}

/* ─── Stat Card ──────────────────────────────────────────────────────────── */
function StatCard({ icon, label, value, sub, color = "peach" }) {
  return (
    <div className={`stat-card stat-card-${color}`}>
      <div className="stat-card-icon">{icon}</div>
      <div className="stat-card-body">
        <div className="stat-card-value">{typeof value === "number" ? value.toLocaleString() : value}</div>
        <div className="stat-card-label">{label}</div>
        {sub && <div className="stat-card-sub">{sub}</div>}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════
   AUTH SCREENS
══════════════════════════════════════════ */
function AuthScreen({ onAuth }) {
  const [mode, setMode]     = useState("signin"); // "signin" | "signup"
  const [name, setName]     = useState("");
  const [email, setEmail]   = useState("");
  const [pass, setPass]     = useState("");
  const [err, setErr]       = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setErr(""); setLoading(true);
    try {
      const url  = mode === "signup" ? "/api/auth/signup" : "/api/auth/signin";
      const body = mode === "signup" ? { name, email, password: pass } : { email, password: pass };
      const res  = await axios.post(`${API}${url}`, body);
      localStorage.setItem("vlas_token", res.data.token);
      localStorage.setItem("vlas_user",  JSON.stringify(res.data.user));
      onAuth(res.data.user);
    } catch (e) {
      setErr(e.response?.data?.error || e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-logo">
          <div className="nav-logo-mark" style={{ width: 44, height: 44, fontSize: 20, borderRadius: 14 }}>V</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, letterSpacing: "-0.04em" }}>VLAS Studio</div>
            <div style={{ fontSize: 11, color: "var(--ink-400)", fontWeight: 500 }}>AI-powered vlog automation</div>
          </div>
        </div>

        <div className="auth-tabs">
          <button className={`auth-tab${mode === "signin" ? " active" : ""}`} onClick={() => { setMode("signin"); setErr(""); }}>Sign in</button>
          <button className={`auth-tab${mode === "signup" ? " active" : ""}`} onClick={() => { setMode("signup"); setErr(""); }}>Create account</button>
        </div>

        <div className="auth-form">
          {mode === "signup" && (
            <div className="field">
              <label className="field-label">Full name</label>
              <input className="field-input" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label className="field-label">Email</label>
            <input className="field-input" type="email" placeholder="you@example.com" value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()} />
          </div>
          <div className="field">
            <label className="field-label">Password</label>
            <input className="field-input" type="password" placeholder="••••••••" value={pass}
              onChange={(e) => setPass(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()} />
          </div>

          {err && <div className="auth-error">{err}</div>}

          <RippleBtn className="btn-primary" style={{ width: "100%", justifyContent: "center" }}
            onClick={submit} disabled={loading || !email || !pass || (mode === "signup" && !name)}>
            {loading ? <><span className="btn-spinner" />{mode === "signup" ? "Creating…" : "Signing in…"}</> : mode === "signup" ? "Create account →" : "Sign in →"}
          </RippleBtn>
        </div>

        <p className="auth-footer-text">
          By continuing you agree to VLAS's Terms of Service and Privacy Policy.
        </p>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════
   ANALYTICS TAB
══════════════════════════════════════════ */
function AnalyticsTab() {
  const [platform,   setPlatform]   = useState("youtube");
  const [ytToken,    setYtToken]    = useState("");
  const [ytChannel,  setYtChannel]  = useState("");
  const [igToken,    setIgToken]    = useState("");
  const [igUser,     setIgUser]     = useState("");
  const [days,       setDays]       = useState(28);
  const [ytData,     setYtData]     = useState(null);
  const [igData,     setIgData]     = useState(null);
  const [loading,    setLoading]    = useState(false);
  const [err,        setErr]        = useState("");

  const fetchYT = async () => {
    if (!ytToken || !ytChannel) return setErr("YouTube token and channel ID required");
    setLoading(true); setErr(""); setYtData(null);
    try {
      const res = await axios.get(`${API}/api/analytics/youtube`, { params: { token: ytToken, channelId: ytChannel, days } });
      setYtData(res.data);
    } catch (e) { setErr(e.response?.data?.error || e.message); }
    finally { setLoading(false); }
  };

  const fetchIG = async () => {
    if (!igToken || !igUser) return setErr("Instagram token and user ID required");
    setLoading(true); setErr(""); setIgData(null);
    try {
      const res = await axios.get(`${API}/api/analytics/instagram`, { params: { token: igToken, igUserId: igUser, days } });
      setIgData(res.data);
    } catch (e) { setErr(e.response?.data?.error || e.message); }
    finally { setLoading(false); }
  };

  return (
    <div className="workflow" style={{ maxWidth: 900 }}>
      {/* Platform picker */}
      <div className="workflow-card">
        <div className="wcard-head">
          <div className="wcard-num">01</div>
          <div><div className="wcard-title">Analytics Platform</div><div className="wcard-sub">Connect your channel to view performance data</div></div>
          <div className="wcard-badges">
            <select className="field-input" style={{ width: "auto", padding: "4px 10px", fontSize: 12 }}
              value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={28}>Last 28 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </div>
        </div>
        <div className="wcard-body">
          <div className="platform-cards">
            {[{ id: "youtube", icon: "▶", label: "YouTube", color: "#ff0000" },
              { id: "instagram", icon: "◉", label: "Instagram", color: "#e1306c" }].map((p) => (
              <div key={p.id} className={`platform-card${platform === p.id ? " active" : ""}`}
                onClick={() => { setPlatform(p.id); setErr(""); }}>
                <div className="platform-icon" style={{ background: p.color }}>{p.icon}</div>
                <div className="platform-label">{p.label}</div>
                {platform === p.id && <div className="platform-check">✓</div>}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Credentials */}
      <div className="workflow-card animate-in">
        <div className="wcard-head">
          <div className="wcard-num">02</div>
          <div><div className="wcard-title">{platform === "youtube" ? "YouTube" : "Instagram"} Credentials</div>
            <div className="wcard-sub">Your tokens are never stored on our servers</div></div>
        </div>
        <div className="wcard-body">
          {platform === "youtube" ? (
            <>
              <div className="field-row">
                <div className="field flex-1">
                  <label className="field-label">OAuth Access Token</label>
                  <input className="field-input" type="password" placeholder="ya29.xxx…"
                    value={ytToken} onChange={(e) => setYtToken(e.target.value)} />
                </div>
                <div className="field flex-1">
                  <label className="field-label">Channel ID</label>
                  <input className="field-input" placeholder="UCxxxxxxxxxx"
                    value={ytChannel} onChange={(e) => setYtChannel(e.target.value)} />
                </div>
              </div>
              {err && <div className="auth-error">{err}</div>}
              <RippleBtn className="btn-primary" onClick={fetchYT} disabled={loading}>
                {loading ? <><span className="btn-spinner" />Fetching…</> : "📊 Fetch YouTube Analytics →"}
              </RippleBtn>
            </>
          ) : (
            <>
              <div className="field-row">
                <div className="field flex-1">
                  <label className="field-label">Access Token</label>
                  <input className="field-input" type="password" placeholder="EAAxxxxx…"
                    value={igToken} onChange={(e) => setIgToken(e.target.value)} />
                </div>
                <div className="field flex-1">
                  <label className="field-label">Instagram User ID</label>
                  <input className="field-input" placeholder="17841400000000000"
                    value={igUser} onChange={(e) => setIgUser(e.target.value)} />
                </div>
              </div>
              {err && <div className="auth-error">{err}</div>}
              <RippleBtn className="btn-primary" onClick={fetchIG} disabled={loading}>
                {loading ? <><span className="btn-spinner" />Fetching…</> : "📊 Fetch Instagram Analytics →"}
              </RippleBtn>
            </>
          )}
        </div>
      </div>

      {/* YouTube results */}
      {ytData && platform === "youtube" && (
        <>
          <div className="workflow-card animate-in">
            <div className="wcard-head">
              <div className="wcard-num">03</div>
              <div><div className="wcard-title">Channel Overview</div>
                <div className="wcard-sub">{ytData.period.startDate} → {ytData.period.endDate}</div></div>
            </div>
            <div className="wcard-body">
              <div className="stats-grid">
                <StatCard icon="👁" label="Total Views" value={ytData.channel.totalViews} color="peach" />
                <StatCard icon="👥" label="Subscribers" value={ytData.channel.subscribers} color="mint" />
                <StatCard icon="🎬" label="Videos" value={ytData.channel.videoCount} color="peach" />
                <StatCard icon="📈" label="Period Views"
                  value={(ytData.daily.reduce((s, d) => s + d.views, 0))} color="mint" />
              </div>
            </div>
          </div>

          <div className="workflow-card animate-in">
            <div className="wcard-head">
              <div className="wcard-num">04</div>
              <div><div className="wcard-title">Performance Charts</div>
                <div className="wcard-sub">Daily breakdown over the selected period</div></div>
            </div>
            <div className="wcard-body">
              <div className="charts-grid">
                <MiniLineChart data={ytData.daily} valueKey="views"       color="#f4602a" label="Daily Views" />
                <MiniLineChart data={ytData.daily} valueKey="likes"       color="#00b876" label="Likes" />
                <MiniLineChart data={ytData.daily} valueKey="impressions" color="#6c63ff" label="Impressions" />
                <MiniLineChart data={ytData.daily} valueKey="ctr"         color="#f4b830" label="CTR %" />
                <MiniLineChart data={ytData.subDaily} valueKey="net"      color="#00b876" label="Subscriber Growth (net)" />
                <MiniLineChart data={ytData.daily} valueKey="shares"      color="#f4602a" label="Shares" />
              </div>
            </div>
          </div>

          {ytData.topVideos?.length > 0 && (
            <div className="workflow-card animate-in">
              <div className="wcard-head">
                <div className="wcard-num">05</div>
                <div><div className="wcard-title">Top Videos</div>
                  <div className="wcard-sub">Best performing content in this period</div></div>
              </div>
              <div className="wcard-body">
                <div className="top-videos-list">
                  {ytData.topVideos.map((v, i) => (
                    <div key={v.id} className="top-video-row">
                      <div className="tv-rank">{String(i + 1).padStart(2, "0")}</div>
                      <div className="tv-info">
                        <a className="tv-title" href={`https://youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer">{v.title}</a>
                        <div className="tv-meta">
                          <span>👁 {v.views?.toLocaleString()}</span>
                          <span>👍 {v.likes?.toLocaleString()}</span>
                          <span>💬 {v.comments?.toLocaleString()}</span>
                          <span>⏱ {Math.round(v.watchMin / 60)}h watch</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Instagram results */}
      {igData && platform === "instagram" && (
        <>
          <div className="workflow-card animate-in">
            <div className="wcard-head">
              <div className="wcard-num">03</div>
              <div>
                <div className="wcard-title">
                  {igData.account.avatar && <img src={igData.account.avatar} alt="" style={{ width: 24, height: 24, borderRadius: "50%", marginRight: 8, verticalAlign: "middle" }} />}
                  @{igData.account.username}
                </div>
                <div className="wcard-sub">{igData.account.name}</div>
              </div>
            </div>
            <div className="wcard-body">
              <div className="stats-grid">
                <StatCard icon="👥" label="Followers"   value={igData.account.followers}  color="peach" />
                <StatCard icon="📸" label="Posts"       value={igData.account.mediaCount}  color="mint"  />
                <StatCard icon="👁" label="Period Reach"
                  value={igData.daily.reduce((s, d) => s + (d.reach || 0), 0)}            color="peach" />
                <StatCard icon="📊" label="Impressions"
                  value={igData.daily.reduce((s, d) => s + (d.impressions || 0), 0)}      color="mint"  />
              </div>
            </div>
          </div>

          <div className="workflow-card animate-in">
            <div className="wcard-head">
              <div className="wcard-num">04</div>
              <div><div className="wcard-title">Reach & Impressions</div>
                <div className="wcard-sub">Daily breakdown</div></div>
            </div>
            <div className="wcard-body">
              <div className="charts-grid">
                <MiniLineChart data={igData.daily} valueKey="reach"        color="#e1306c" label="Daily Reach" />
                <MiniLineChart data={igData.daily} valueKey="impressions"  color="#f4602a" label="Impressions" />
                <MiniLineChart data={igData.daily} valueKey="profile_views" color="#00b876" label="Profile Views" />
                <MiniLineChart data={igData.daily} valueKey="follower_count" color="#6c63ff" label="Follower Count" />
              </div>
            </div>
          </div>

          {igData.topPosts?.length > 0 && (
            <div className="workflow-card animate-in">
              <div className="wcard-head">
                <div className="wcard-num">05</div>
                <div><div className="wcard-title">Recent Posts</div>
                  <div className="wcard-sub">Last 10 posts by reach</div></div>
              </div>
              <div className="wcard-body">
                <div className="top-videos-list">
                  {igData.topPosts.map((p, i) => (
                    <div key={p.id} className="top-video-row">
                      <div className="tv-rank">{String(i + 1).padStart(2, "0")}</div>
                      <div className="tv-info">
                        <div className="tv-title">{p.caption || `[${p.type}]`}</div>
                        <div className="tv-meta">
                          <span>❤ {p.likes}</span>
                          <span>💬 {p.comments}</span>
                          <span>👁 {p.reach} reach</span>
                          <span>📊 {p.impressions} imp.</span>
                          <span style={{ color: "var(--ink-400)" }}>{p.timestamp?.split("T")[0]}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════
   SEO TAG PANEL (used inside Publish tab)
══════════════════════════════════════════ */
function SeoTagPanel({ script, title, description, onApplyTags }) {
  const [tags,    setTags]    = useState([]);
  const [loading, setLoading] = useState(false);
  const [err,     setErr]     = useState("");
  const [selected, setSelected] = useState(new Set());

  const CHAR_LIMIT = 500;
  const totalChars = [...selected].reduce((s, t) => s + t.length + 1, 0);

  const suggestTags = async () => {
    setLoading(true); setErr(""); setTags([]); setSelected(new Set());
    try {
      const res = await axios.post(`${API}/api/seo/suggest-tags`, { script, title, description });
      setTags(res.data.tags || []);
    } catch (e) { setErr(e.response?.data?.error || e.message); }
    finally { setLoading(false); }
  };

  const toggleTag = (tag) => {
    const next = new Set(selected);
    if (next.has(tag)) { next.delete(tag); }
    else {
      if (totalChars + tag.length + 1 > CHAR_LIMIT) return;
      next.add(tag);
    }
    setSelected(next);
  };

  const apply = () => {
    onApplyTags([...selected].join(", "));
  };

  return (
    <div className="seo-panel">
      <div className="seo-panel-header">
        <span className="seo-panel-title">🎯 AI SEO Tag Suggestions</span>
        <RippleBtn className="btn-sm" onClick={suggestTags} disabled={loading}>
          {loading ? <><span className="btn-spinner" />Generating…</> : "✨ Generate tags"}
        </RippleBtn>
      </div>

      {err && <div className="auth-error">{err}</div>}

      {tags.length > 0 && (
        <>
          <div className="seo-char-bar">
            <div className="seo-char-fill" style={{ width: `${Math.min(100, (totalChars / CHAR_LIMIT) * 100)}%`,
              background: totalChars > 450 ? "var(--peach)" : "var(--mint)" }} />
          </div>
          <div className="seo-char-label">
            {totalChars}/{CHAR_LIMIT} characters used · {selected.size} tags selected
          </div>

          <div className="seo-tags-grid">
            {tags.map((t, i) => {
              const sel = selected.has(t.tag);
              return (
                <div key={i} className={`seo-tag-chip${sel ? " selected" : ""}`}
                  onClick={() => toggleTag(t.tag)}
                  title={`Trending: ${t.trending}/10 · Relevance: ${t.relevance}/10`}>
                  <span className="seo-tag-text">{t.tag}</span>
                  <span className="seo-tag-scores">
                    <span className="seo-score seo-score-trend" title="Trending">🔥{t.trending}</span>
                    <span className="seo-score seo-score-rel"   title="Relevance">🎯{t.relevance}</span>
                  </span>
                </div>
              );
            })}
          </div>

          {selected.size > 0 && (
            <RippleBtn className="btn-secondary" onClick={apply}>
              ✓ Apply {selected.size} tag{selected.size !== 1 ? "s" : ""} to post
            </RippleBtn>
          )}
        </>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════
   MAIN APP
══════════════════════════════════════════ */
export default function App() {
  /* ── Auth ── */
  const [user,       setUser]       = useState(getUser);
  const [showStudio, setShowStudio] = useState(false);
  const [activeTab,  setActiveTab]  = useState("script");

  /* ── Script tab ── */
  const [caption,     setCaption]     = useState("");
  const [duration,    setDuration]    = useState(1);
  const [language,    setLanguage]    = useState("en");
  const [script,      setScript]      = useState("");
  const [editingScript, setEditingScript] = useState(false);
  const [editedScript,  setEditedScript]  = useState("");
  const [audio,       setAudio]       = useState("");
  const [audioFile,   setAudioFile]   = useState("");
  const [video,       setVideo]       = useState("");

  /* ── Multimodal ── */
  const [imageFile,      setImageFile]      = useState(null);
  const [videoFile,      setVideoFile]      = useState(null);
  const [mmAudioFile,    setMmAudioFile]    = useState(null);
  const [mmDuration,     setMmDuration]     = useState(1);
  const [guideText,      setGuideText]      = useState("");
  const [imgUseAiVisuals,setImgUseAiVisuals]= useState(false);
  const [imgUseAiVoice,  setImgUseAiVoice]  = useState(true);
  const [audUseAiVisuals,setAudUseAiVisuals]= useState(true);
  const [audUseOrigAudio,setAudUseOrigAudio]= useState(true);
  const [vidVisualMode,  setVidVisualMode]  = useState("original");
  const [mmScript,       setMmScript]       = useState("");
  const [mmTranscript,   setMmTranscript]   = useState("");
  const [mmScenes,       setMmScenes]       = useState([]);
  const [mmVideo,        setMmVideo]        = useState("");

  /* ── Editor ── */
  const [editorScenes,    setEditorScenes]    = useState([]);
  const [editorSelected,  setEditorSelected]  = useState(null);
  const [editorAudio,     setEditorAudio]     = useState("");
  const [editorDragSrc,   setEditorDragSrc]   = useState(null);
  const [editorDragOver,  setEditorDragOver]  = useState(null);
  const [editorRebuilt,   setEditorRebuilt]   = useState("");
  const [editorCacheBust, setEditorCacheBust] = useState(1);
  const addSceneRef = useRef(null);

  /* ── Publish ── */
  const [pubPlatform,  setPubPlatform]  = useState("youtube");
  const [pubToken,     setPubToken]     = useState("");
  const [pubTitle,     setPubTitle]     = useState("My VLAS Vlog");
  const [pubDesc,      setPubDesc]      = useState("");
  const [pubTags,      setPubTags]      = useState("");
  const [pubPrivacy,   setPubPrivacy]   = useState("private");
  const [pubIgUserId,  setPubIgUserId]  = useState("");
  const [pubBaseUrl,   setPubBaseUrl]   = useState("http://localhost:4000");
  const [pubTtPrivacy, setPubTtPrivacy] = useState("SELF_ONLY");
  const [pubResult,    setPubResult]    = useState(null);
  const [showSeoPanel, setShowSeoPanel] = useState(false);

  /* ── Progress ── */
  const [status,      setStatus]      = useState("Ready to create!");
  const [progress,    setProgress]    = useState(0);
  const [progressMsg, setProgressMsg] = useState("");
  const [isLoading,   setIsLoading]   = useState(false);
  const progressTimer = useRef(null);

  useEffect(() => {
    socket.on("progress-update", (data) => {
      if (data.message) setProgressMsg(data.message);
      if (typeof data.percent === "number") setProgress(Math.max(0, Math.min(100, data.percent)));
      else setProgress((p) => (p < 90 ? p + 2 : p));
    });
    return () => socket.off("progress-update");
  }, []);

  const startProgress = (msg) => {
    setIsLoading(true); setProgress(5); setProgressMsg(msg);
    clearInterval(progressTimer.current);
    progressTimer.current = setInterval(() => setProgress((p) => p < 90 ? p + 0.6 : p), 350);
  };

  const finishProgress = (msg, isErr = false) => {
    clearInterval(progressTimer.current);
    setProgress(100); setProgressMsg(msg); setIsLoading(false);
    if (isErr) setStatus(`Error: ${msg}`);
    setTimeout(() => { setProgress(0); setProgressMsg(""); }, 2800);
  };

  const loadEditorScenes = useCallback(async () => {
    try {
      const res = await axios.get(`${API}/api/editor/scenes`);
      setEditorScenes(res.data.scenes || []);
      setEditorCacheBust((v) => v + 1);
    } catch (_) {}
  }, []);

  useEffect(() => {
    if (activeTab === "editor") loadEditorScenes();
  }, [activeTab, loadEditorScenes]);

  /* ── Script handlers ── */
  const generateScript = async () => {
    try {
      setStatus("Generating script…"); setScript(""); setAudio(""); setVideo("");
      setEditingScript(false);
      startProgress(`Writing ${duration} min script in ${LANGUAGES.find(l=>l.code===language)?.label}…`);
      const res = await axios.post(`${API}/api/generate-script`, { caption, duration, language });
      if (res.data.error) { finishProgress(res.data.error, true); return; }
      setScript(res.data.script);
      setEditedScript(res.data.script);
      setStatus("Script ready ✓"); finishProgress("Done!");
    } catch (e) { finishProgress(e.message, true); }
  };

  const saveScript = async () => {
    try {
      await axios.post(`${API}/api/save-script`, { script: editedScript });
      setScript(editedScript);
      setEditingScript(false);
      setStatus("Script saved ✓");
    } catch (e) { setStatus(`Error saving: ${e.message}`); }
  };

 const generateTTS = async () => {
    try {
      setStatus("Synthesizing voice…"); startProgress("Generating voiceover…");
      const res = await axios.post(`${API}/api/generate-tts`, {
        script:   editingScript ? editedScript : script,
        language,
        duration,   // ← pass the same duration used for script generation
      });
      if (res.data.error) { finishProgress(res.data.error, true); return; }
      setAudioFile(res.data.audio);
      setAudio(`${API}/outputs/${res.data.audio}`);
      setStatus("Voice ready ✓"); finishProgress("Done!");
    } catch (e) { finishProgress(e.message, true); }
  };
 

  const buildVlogVideo = async () => {
    try {
      setStatus("Planning scenes…"); startProgress("Planning scenes…");
      const sceneRes = await axios.post(`${API}/api/plan-scenes`, { script: editedScript || script });
      if (!sceneRes.data?.scenes) throw new Error("Invalid scene data");
      setStatus("Generating visuals…"); startProgress("Generating AI visuals…");
      await axios.post(`${API}/api/generate-visuals`, { scenes: sceneRes.data.scenes });
      setStatus("Compiling video…"); startProgress("Merging audio & visuals…");
      const fn = audioFile || (audio ? audio.split("/outputs/").pop() : "");
      if (!fn) throw new Error("No audio file — generate voiceover first.");
      const res = await axios.post(`${API}/api/generate-vlog`, { audio: fn });
      setVideo(`${API}/outputs/${res.data.video}`);
      setEditorAudio(fn);
      setStatus("Vlog ready! 🎬"); finishProgress("Done!");
    } catch (e) { finishProgress(e.message, true); }
  };

  /* ── Multimodal ── */
  const pipeline = videoFile ? "video" : mmAudioFile ? "audio" : imageFile ? "image" : null;

  const generateMultimodalVlog = async () => {
    if (!pipeline) return;
    setMmVideo(""); setMmScenes([]); setMmTranscript(""); setMmScript("");
    startProgress(`Uploading & analyzing ${pipeline}…`);
    const fd = new FormData();
    fd.append("textPrompt", guideText);
    fd.append("duration", String(mmDuration || 1));
    if (pipeline === "image") { fd.append("image", imageFile); fd.append("useAiVisuals", String(imgUseAiVisuals)); fd.append("useAiVoice", String(imgUseAiVoice)); }
    if (pipeline === "audio") { fd.append("audio", mmAudioFile); fd.append("useAiVisuals", String(audUseAiVisuals)); fd.append("useOrigAudio", String(audUseOrigAudio)); }
    if (pipeline === "video") { fd.append("video", videoFile); fd.append("visualMode", vidVisualMode); }
    try {
      const res = await axios.post(`${API}/api/multimodal/vlog`, fd, {
        headers: { "Content-Type": "multipart/form-data" }, timeout: 0,
        onUploadProgress: (e) => { if (e.total) { const p = Math.round((e.loaded/e.total)*25); setProgress(p); setProgressMsg(`Uploading… ${p}%`); } },
      });
      if (res.data.error) { finishProgress(res.data.error, true); return; }
      if (res.data.video)      setMmVideo(`${API}/outputs/${res.data.video}`);
      if (res.data.scenes)     setMmScenes(res.data.scenes);
      if (res.data.transcript) setMmTranscript(res.data.transcript);
      if (res.data.script)     setMmScript(res.data.script);
      setStatus("Multimodal vlog ready! 🎬"); finishProgress("Done!");
    } catch (err) { finishProgress(err.response?.data?.error || err.message || "Pipeline failed", true); }
  };

  /* ── Editor handlers ── */
  const handleReplaceScene = async (filename, file) => {
    const fd = new FormData(); fd.append("image", file); fd.append("filename", filename);
    startProgress("Replacing scene image…");
    try { await axios.post(`${API}/api/editor/replace-scene`, fd, { headers: { "Content-Type": "multipart/form-data" } }); await loadEditorScenes(); finishProgress("Scene replaced ✓"); setStatus("Scene replaced ✓"); }
    catch (e) { finishProgress(e.message, true); }
  };

  const handleDeleteScene = async (filename) => {
    if (!window.confirm(`Delete ${filename}?`)) return;
    try { await axios.post(`${API}/api/editor/delete-scene`, { filename }); await loadEditorScenes(); setStatus("Scene deleted"); }
    catch (e) { setStatus(`Error: ${e.message}`); }
  };

  const handleAddScene = async (file) => {
    const fd = new FormData(); fd.append("image", file);
    startProgress("Adding scene…");
    try { await axios.post(`${API}/api/editor/add-scene`, fd, { headers: { "Content-Type": "multipart/form-data" } }); await loadEditorScenes(); finishProgress("Scene added ✓"); setStatus("Scene added ✓"); }
    catch (e) { finishProgress(e.message, true); }
  };

  const handleDrop = async (dropIndex) => {
    if (editorDragSrc === null || editorDragSrc === dropIndex) return;
    const reordered = [...editorScenes];
    const [moved]   = reordered.splice(editorDragSrc, 1);
    reordered.splice(dropIndex, 0, moved);
    setEditorScenes(reordered); setEditorDragSrc(null); setEditorDragOver(null);
    try { await axios.post(`${API}/api/editor/reorder-scenes`, { order: reordered.map((s) => s.filename) }); await loadEditorScenes(); setStatus("Scenes reordered ✓"); }
    catch (e) { setStatus(`Reorder error: ${e.message}`); }
  };

  const handleRebuild = async () => {
    if (!editorAudio) { setStatus("No audio found — generate a vlog first."); return; }
    startProgress("Rebuilding video with edited scenes…");
    try {
      const res = await axios.post(`${API}/api/editor/rebuild-video`, { audio: editorAudio });
      setEditorRebuilt(`${API}/outputs/${res.data.video}`);
      setStatus("Rebuilt! 🎬"); finishProgress("Done!");
    } catch (e) { finishProgress(e.message, true); }
  };

  /* ── Publish ── */
  const handlePublish = async () => {
    setPubResult(null); startProgress(`Publishing to ${pubPlatform}…`);
    try {
      let res;
      if (pubPlatform === "youtube") {
        res = await axios.post(`${API}/api/publish/youtube`, {
          accessToken: pubToken, title: pubTitle, description: pubDesc,
          tags: pubTags.split(",").map((t) => t.trim()).filter(Boolean), privacyStatus: pubPrivacy,
        });
      } else if (pubPlatform === "tiktok") {
        res = await axios.post(`${API}/api/publish/tiktok`, { accessToken: pubToken, title: pubTitle, privacyLevel: pubTtPrivacy });
      } else if (pubPlatform === "instagram") {
        res = await axios.post(`${API}/api/publish/instagram`, { accessToken: pubToken, igUserId: pubIgUserId, caption: pubDesc, publicBaseUrl: pubBaseUrl });
      }
      setPubResult(res.data);
      setStatus(`Published to ${pubPlatform}! 🎉`); finishProgress("Done!");
    } catch (e) {
      const msg = e.response?.data?.error || e.message;
      setPubResult({ error: msg }); finishProgress(msg, true);
    }
  };

  const signOut = () => {
    localStorage.removeItem("vlas_token"); localStorage.removeItem("vlas_user");
    setUser(null); setShowStudio(false);
  };

  const isError = status.startsWith("Error");

  const tabs = [
    { id: "script",     icon: "✦", label: "Script & Voice" },
    { id: "multimodal", icon: "◈", label: "Multimodal"     },
    { id: "editor",     icon: "✎", label: "Scene Editor"   },
    { id: "analytics",  icon: "📊", label: "Analytics"      },
    { id: "publish",    icon: "⬆", label: "Publish"        },
  ];

  const tabTitles = {
    script:     "Script & Voice",
    multimodal: "Multimodal Studio",
    editor:     "Scene Editor",
    analytics:  "Analytics",
    publish:    "Publish",
  };

  const tabSubs = {
    script:     "Caption → Language → Script → Edit → Voice → Vlog",
    multimodal: "Upload media, choose options, build your vlog",
    editor:     "Drag to reorder · replace or delete scenes · rebuild",
    analytics:  "Connect YouTube or Instagram to view performance data",
    publish:    "Upload your vlog to YouTube, TikTok, or Instagram",
  };

  /* ── Auth gate ── */
  if (!user) return <AuthScreen onAuth={(u) => { setUser(u); }} />;

  /* ── Landing ── */
  if (!showStudio) return (
    <div className="app-shell">
      <div className="landing">
        <nav className="landing-nav">
          <div className="nav-logo">
            <div className="nav-logo-mark">V</div>VLAS
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "var(--ink-600)", fontWeight: 600 }}>👋 {user.name}</span>
            <RippleBtn className="nav-cta" onClick={() => setShowStudio(true)}>Open Studio →</RippleBtn>
            <button className="nav-cta" onClick={signOut} style={{ color: "var(--ink-400)" }}>Sign out</button>
          </div>
        </nav>

        <div className="landing-hero">
          <div className="hero-eyebrow"><span className="eyebrow-dot" />AI-powered vlog automation</div>
          <h1 className="hero-title">Turn any idea into a<br /><em>record-ready vlog</em></h1>
          <p className="hero-body">Upload an image, audio, or video — VLAS generates a script, voiceover, matching visuals, and exports your vlog. Edit scenes, then publish straight to YouTube, TikTok or Instagram.</p>
          <div className="hero-actions">
            <RippleBtn className="btn-primary-lg" onClick={() => setShowStudio(true)}>Open Studio →</RippleBtn>
            <span className="hero-hint">Welcome back, {user.name}!</span>
          </div>
          <div className="feature-pills">
            {["🖼 Image → Vlog","🎧 Audio → Vlog","🎥 Video → Vlog","✦ Multi-language Scripts","✎ Scene Editor","📊 Analytics"].map((f,i)=>(
              <span key={i} className="feature-pill" style={{ animationDelay: `${0.3+i*0.08}s` }}>{f}</span>
            ))}
          </div>
          <div className="hero-preview">
            <div className="preview-bar">
              <div className="preview-dots"><span/><span/><span/></div>
              <span className="preview-label">vlas-studio.local</span>
              <span className="preview-live">Live</span>
            </div>
            <div className="preview-body">
              {[
                { done: true,  title: "Script generated",    sub: "3-min vlog · 6 scenes · hook + CTA" },
                { done: true,  title: "Voice synthesized",   sub: "Natural tone · 2.8 min · WAV ready"  },
                { done: false, title: "Generating visuals…", sub: "Scene 4 of 6 · AI storyboard", pct: 66 },
              ].map((s, i) => (
                <div key={i} className={`preview-step${s.done?" done":" active"}`}>
                  <span className={`step-icon${s.done?"":" spin"}`}>{s.done?"✓":"◌"}</span>
                  <div style={{ flex: 1 }}>
                    <div className="step-title">{s.title}</div>
                    <div className="step-sub">{s.sub}</div>
                  </div>
                  {!s.done && <div className="step-progress" style={{ position:"absolute",bottom:0,left:0,right:0,height:3,background:"rgba(244,96,42,0.12)" }}><div className="step-progress-fill" style={{ width:`${s.pct}%` }} /></div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  /* ── Studio ── */
  return (
    <div className="app-shell">
      <div className="studio">
        <aside className="sidebar">
          <div className="sidebar-logo">
            <span className="sidebar-logo-mark">V</span>
            <div className="sidebar-logo-text">
              <span className="sidebar-logo-name">VLAS</span>
              <span className="sidebar-logo-sub">Studio</span>
            </div>
          </div>
          <span className="sidebar-section-label">Workspace</span>
          <nav className="sidebar-nav">
            {tabs.map((t) => (
              <button key={t.id} className={`sidebar-tab${activeTab===t.id?" active":""}`}
                onClick={() => setActiveTab(t.id)} title={t.label}>
                <span className="sidebar-tab-icon">{t.icon}</span>
                <span className="sidebar-tab-label">{t.label}</span>
              </button>
            ))}
          </nav>
          <div className="sidebar-footer">
            <button className="sidebar-home" onClick={() => setShowStudio(false)} title="Home">
              <span className="sidebar-home-icon">⌂</span><span>Home</span>
            </button>
          </div>
          <div className="sidebar-user">
            <div className="sidebar-user-avatar">{user.name?.[0]?.toUpperCase() || "U"}</div>
            <div className="sidebar-user-info">
              <span className="sidebar-user-name">{user.name}</span>
              <span className="sidebar-user-role">{user.plan} plan</span>
            </div>
          </div>
        </aside>

        <main className="studio-main">
          <header className="topbar">
            <div className="topbar-left">
              <h1 className="topbar-title">{tabTitles[activeTab]}</h1>
              <p className="topbar-sub">{tabSubs[activeTab]}</p>
            </div>
            <div className="topbar-status">
              <span className={`status-pill${isError?" status-pill-error":" status-pill-ok"}`}>
                {isLoading ? <span className="status-spinner" /> : isError ? "⚠ " : "● "}
                {status}
              </span>
              <button className="btn-sm" onClick={signOut} style={{ color: "var(--ink-400)" }}>Sign out</button>
            </div>
          </header>

          <div className="studio-content">

            {/* ══ SCRIPT TAB ══ */}
            {activeTab === "script" && (
              <div className="workflow">
                <div className="workflow-card">
                  <div className="wcard-head">
                    <div className="wcard-num">01</div>
                    <div><div className="wcard-title">Write your script</div><div className="wcard-sub">Choose topic, duration, and language</div></div>
                  </div>
                  <div className="wcard-body">
                    <div className="field-row">
                      <div className="field flex-1">
                        <label className="field-label">Vlog caption</label>
                        <input className="field-input" placeholder="e.g. My 24-hour Tokyo routine…"
                          value={caption} onChange={(e) => setCaption(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && caption.trim() && generateScript()} />
                      </div>
                      <div className="field field-narrow">
                        <label className="field-label">Duration (min)</label>
                        <input type="number" min="1" max="15" className="field-input"
                          value={duration} onChange={(e) => setDuration(Math.max(1, parseInt(e.target.value||"1",10)))} />
                      </div>
                    </div>
                    <div className="field">
                      <label className="field-label">Script language</label>
                      <div className="lang-pills">
                        {LANGUAGES.map((l) => (
                          <button key={l.code} className={`lang-pill${language===l.code?" active":""}`}
                            onClick={() => setLanguage(l.code)}>
                            {l.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <RippleBtn className="btn-primary" onClick={generateScript} disabled={!caption.trim()||isLoading}>
                      {isLoading ? <><span className="btn-spinner"/>Generating…</> : "Generate script →"}
                    </RippleBtn>
                  </div>
                </div>

                {script && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head">
                      <div className="wcard-num">02</div>
                      <div><div className="wcard-title">Your script</div>
                        <div className="wcard-sub">{editingScript ? "Editing mode — changes will be sent to TTS" : "Review or edit before generating voiceover"}</div>
                      </div>
                      <div className="wcard-badges">
                        <span className="badge badge-peach">{LANGUAGES.find(l=>l.code===language)?.label}</span>
                        <span className="badge">{(editedScript||script).split(" ").length} words</span>
                        {!editingScript && (
                          <button className="btn-sm" onClick={() => { setEditedScript(script); setEditingScript(true); }}>✏ Edit</button>
                        )}
                      </div>
                    </div>
                    <div className="wcard-body">
                      {editingScript ? (
                        <>
                          <textarea className="field-textarea script-editor-textarea"
                            value={editedScript}
                            onChange={(e) => setEditedScript(e.target.value)}
                            rows={12} />
                          <div className="script-editor-meta">
                            {editedScript.split(" ").length} words · {editedScript.length} characters
                          </div>
                          <div className="action-row">
                            <RippleBtn className="btn-primary" onClick={saveScript}>✓ Save changes</RippleBtn>
                            <RippleBtn className="btn-secondary" onClick={() => { setEditedScript(script); setEditingScript(false); }}>✕ Discard</RippleBtn>
                          </div>
                        </>
                      ) : (
                        <div className="script-output">{editedScript || script}</div>
                      )}
                      {!editingScript && (
                        <RippleBtn className="btn-secondary" onClick={generateTTS} disabled={isLoading}>
                          🔊 Generate voiceover
                        </RippleBtn>
                      )}
                    </div>
                  </div>
                )}

                {audio && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head">
                      <div className="wcard-num">03</div>
                      <div><div className="wcard-title">Voiceover ready</div><div className="wcard-sub">Preview and download</div></div>
                      <span className="badge badge-mint">WAV · Ready</span>
                    </div>
                    <div className="wcard-body">
                      <audio controls src={audio} className="audio-player" />
                      <div className="action-row">
                        <a href={audio} download="vlog_audio.wav" className="btn-download">⬇ Download audio</a>
                        <RippleBtn className="btn-primary" onClick={buildVlogVideo} disabled={isLoading}>
                          {isLoading ? <><span className="btn-spinner"/>Building…</> : "🎬 Build vlog video →"}
                        </RippleBtn>
                      </div>
                    </div>
                  </div>
                )}

                {video && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head">
                      <div className="wcard-num">04</div>
                      <div><div className="wcard-title">Vlog complete</div><div className="wcard-sub">Ready to export or publish</div></div>
                      <span className="badge badge-mint">Export ready ✓</span>
                    </div>
                    <div className="wcard-body">
                      <video src={video} controls className="video-player" />
                      <div className="action-row">
                        <a href={video} download className="btn-download">⬇ Download vlog</a>
                        <RippleBtn className="btn-secondary" onClick={() => { setEditorAudio(audioFile); setActiveTab("editor"); }}>✎ Edit scenes →</RippleBtn>
                        <RippleBtn className="btn-secondary" onClick={() => setActiveTab("publish")}>⬆ Publish →</RippleBtn>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ══ MULTIMODAL TAB ══ */}
            {activeTab === "multimodal" && (
              <div className="workflow">
                <div className="workflow-card">
                  <div className="wcard-head">
                    <div className="wcard-num">01</div>
                    <div><div className="wcard-title">Upload your media</div><div className="wcard-sub">Pick one — image, audio, or video</div></div>
                    <div className="wcard-badges">
                      {videoFile   && <span className="badge badge-peach">🎥 Video</span>}
                      {mmAudioFile && <span className="badge badge-mint">🎧 Audio</span>}
                      {imageFile   && <span className="badge">🖼 Image</span>}
                    </div>
                  </div>
                  <div className="wcard-body">
                    <div className="upload-grid">
                      <UploadZone label="Image" icon="🖼" hint="JPG · PNG · WEBP" accept="image/*"
                        file={imageFile} onFile={(f) => { setImageFile(f); setVideoFile(null); setMmAudioFile(null); }} onClear={() => setImageFile(null)} />
                      <UploadZone label="Video" icon="🎥" hint="MP4 · MOV · WEBM" accept="video/mp4,video/quicktime,video/webm"
                        file={videoFile} onFile={(f) => { setVideoFile(f); setImageFile(null); setMmAudioFile(null); }} onClear={() => setVideoFile(null)} />
                      <UploadZone label="Audio" icon="🎧" hint="MP3 · WAV · M4A" accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a"
                        file={mmAudioFile} onFile={(f) => { setMmAudioFile(f); setImageFile(null); setVideoFile(null); }} onClear={() => setMmAudioFile(null)} />
                    </div>
                    {pipeline && (
                      <div className="pipeline-hint">
                        <span className="pipeline-hint-dot" />
                        {pipeline==="image" && "Image pipeline — Gemini analyzes your image, writes a script, then builds your vlog"}
                        {pipeline==="audio" && "Audio pipeline — Gemini transcribes & scripts your audio, then builds your vlog"}
                        {pipeline==="video" && "Video pipeline — Gemini analyzes frames, writes a script, then builds your vlog"}
                      </div>
                    )}
                    <div className="field">
                      <label className="field-label">Context / brief <span className="label-opt">optional</span></label>
                      <textarea className="field-textarea" rows={3} placeholder="Describe vlog mood, platform, target audience…"
                        value={guideText} onChange={(e) => setGuideText(e.target.value)} />
                    </div>
                    <div className="field field-narrow">
                      <label className="field-label">Duration (min)</label>
                      <input type="number" min={1} max={10} className="field-input"
                        value={mmDuration} onChange={(e) => setMmDuration(Number(e.target.value))} />
                    </div>
                  </div>
                </div>

                {pipeline && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head"><div className="wcard-num">02</div>
                      <div><div className="wcard-title">Output options</div><div className="wcard-sub">Choose what gets generated</div></div>
                    </div>
                    <div className="wcard-body">
                      <div className="option-info-row">
                        <span className="option-info-icon">📝</span>
                        <div><div className="option-info-title">Script always generated</div>
                          <div className="option-info-sub">Gemini writes a vlog script from your {pipeline} every time</div></div>
                        <span className="badge badge-mint">Auto</span>
                      </div>
                      <div className="options-divider" />
                      {pipeline==="image" && <>
                        <ToggleRow label="Use AI-generated visuals" sub={imgUseAiVisuals?"Imagen creates scene images":"Your uploaded image is used throughout"} value={imgUseAiVisuals} onChange={setImgUseAiVisuals} />
                        <ToggleRow label="Use AI voiceover (TTS)" sub={imgUseAiVoice?"Google TTS narrates the script":"Vlog will have no voiceover"} value={imgUseAiVoice} onChange={setImgUseAiVoice} />
                      </>}
                      {pipeline==="audio" && <>
                        <ToggleRow label="Use AI-generated visuals" sub={audUseAiVisuals?"Imagen creates scene images":"Plain dark background"} value={audUseAiVisuals} onChange={setAudUseAiVisuals} />
                        <ToggleRow label="Use original audio as voiceover" sub={audUseOrigAudio?"Your audio is the voiceover":"Google TTS re-narrates"} value={audUseOrigAudio} onChange={setAudUseOrigAudio} />
                      </>}
                      {pipeline==="video" && (
                        <div className="visual-mode-group">
                          <div className="field-label" style={{ marginBottom: 10 }}>Visuals to use in vlog</div>
                          <div className="visual-mode-cards">
                            {[{ id:"original",icon:"🎞",title:"Original frames",sub:"Frames extracted from your video" },
                              { id:"ai",icon:"✨",title:"AI-generated visuals",sub:"Imagen creates fresh scene images" }].map((opt)=>(
                              <div key={opt.id} className={`visual-mode-card${vidVisualMode===opt.id?" active":""}`} onClick={()=>setVidVisualMode(opt.id)}>
                                <div className="vmc-icon">{opt.icon}</div>
                                <div className="vmc-title">{opt.title}</div>
                                <div className="vmc-sub">{opt.sub}</div>
                                {vidVisualMode===opt.id && <div className="vmc-check">✓</div>}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {pipeline && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head"><div className="wcard-num">03</div>
                      <div><div className="wcard-title">Generate vlog</div><div className="wcard-sub">Run the full pipeline end-to-end</div></div>
                    </div>
                    <div className="wcard-body">
                      <div className="pipeline-summary">
                        {[
                          { label:`Analyze ${pipeline}`,color:"ps-peach" },
                          { label:"Generate script",color:"ps-peach" },
                          pipeline==="audio"&&audUseOrigAudio?{label:"Original audio",color:"ps-mint"}:{label:"TTS voiceover",color:"ps-peach"},
                          { label:pipeline==="image"?(imgUseAiVisuals?"AI visuals":"Original image"):pipeline==="audio"?(audUseAiVisuals?"AI visuals":"Plain bg"):(vidVisualMode==="ai"?"AI visuals":"Video frames"),color:"ps-mint" },
                          { label:"Export vlog",color:"ps-mint" },
                        ].filter(Boolean).map((step,i,arr)=>(
                          <React.Fragment key={i}>
                            <div className="ps-step"><span className={`ps-dot ${step.color}`}/>{step.label}</div>
                            {i<arr.length-1&&<div className="ps-arrow">→</div>}
                          </React.Fragment>
                        ))}
                      </div>
                      <RippleBtn className="btn-primary" disabled={isLoading} onClick={generateMultimodalVlog}>
                        {isLoading?<><span className="btn-spinner"/>Processing…</>
                          :{image:"🖼 Build image vlog →",audio:"🎧 Build audio vlog →",video:"🎥 Build video vlog →"}[pipeline]}
                      </RippleBtn>
                    </div>
                  </div>
                )}

                {mmScript && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head"><div className="wcard-num">04</div>
                      <div><div className="wcard-title">Generated script</div><div className="wcard-sub">Written by Gemini</div></div>
                      <span className="badge badge-peach">{mmScript.split(" ").length} words</span>
                    </div>
                    <div className="wcard-body"><div className="script-output">{mmScript}</div></div>
                  </div>
                )}

                {mmTranscript && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head"><div className="wcard-num">05</div>
                      <div><div className="wcard-title">Transcript</div><div className="wcard-sub">Gemini transcription</div></div>
                      <span className="badge badge-peach">Auto-transcribed</span>
                    </div>
                    <div className="wcard-body"><div className="script-output">{mmTranscript}</div></div>
                  </div>
                )}

                {mmScenes.length > 0 && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head"><div className="wcard-num">06</div>
                      <div><div className="wcard-title">Scene plan</div><div className="wcard-sub">{mmScenes.length} scenes</div></div>
                      <span className="badge badge-peach">{mmScenes.length} scenes</span>
                    </div>
                    <div className="wcard-body">
                      <div className="scenes-list">{mmScenes.map((sc,i)=><SceneCard key={i} sc={sc} i={i}/>)}</div>
                    </div>
                  </div>
                )}

                {mmVideo && (
                  <div className="workflow-card animate-in">
                    <div className="wcard-head"><div className="wcard-num">07</div>
                      <div><div className="wcard-title">Vlog complete</div><div className="wcard-sub">Your multimodal vlog is ready</div></div>
                      <span className="badge badge-mint">Export ready ✓</span>
                    </div>
                    <div className="wcard-body">
                      <video src={mmVideo} controls className="video-player" />
                      <div className="action-row">
                        <a href={mmVideo} download="vlog.mp4" className="btn-download">⬇ Download vlog</a>
                        <RippleBtn className="btn-secondary" onClick={()=>setActiveTab("editor")}>✎ Edit scenes →</RippleBtn>
                        <RippleBtn className="btn-secondary" onClick={()=>setActiveTab("publish")}>⬆ Publish →</RippleBtn>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ══ EDITOR TAB ══ */}
            {activeTab === "editor" && (
              <div className="workflow">
                <div className="workflow-card">
                  <div className="wcard-head">
                    <div className="wcard-num">01</div>
                    <div><div className="wcard-title">Scene Editor</div><div className="wcard-sub">Drag to reorder · click to replace · delete unwanted scenes</div></div>
                    <div className="wcard-badges">
                      <span className="badge">{editorScenes.length} scenes</span>
                      <RippleBtn className="btn-sm" onClick={loadEditorScenes}>↻ Refresh</RippleBtn>
                    </div>
                  </div>
                  <div className="wcard-body">
                    {editorScenes.length === 0 ? (
                      <div className="editor-empty">
                        <div className="editor-empty-icon">🖼</div>
                        <div className="editor-empty-text">No scene images found</div>
                        <div className="editor-empty-sub">Generate a vlog first, or add scenes below.</div>
                      </div>
                    ) : (
                      <div className="editor-grid">
                        {editorScenes.map((sc, i) => (
                          <EditorTile key={sc.filename+i} scene={sc} index={i}
                            selected={editorSelected===i} onSelect={setEditorSelected}
                            onReplace={handleReplaceScene} onDelete={handleDeleteScene}
                            onDragStart={setEditorDragSrc} onDragOver={setEditorDragOver}
                            onDrop={handleDrop} cacheBust={editorCacheBust} />
                        ))}
                        <div className="editor-tile editor-tile-add" onClick={()=>addSceneRef.current?.click()}>
                          <div className="editor-add-icon">＋</div>
                          <div className="editor-add-label">Add scene</div>
                          <input ref={addSceneRef} type="file" accept="image/*" style={{ display:"none" }}
                            onChange={(e)=>{ const f=e.target.files[0]; if(f) handleAddScene(f); e.target.value=""; }} />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="workflow-card animate-in">
                  <div className="wcard-head"><div className="wcard-num">02</div>
                    <div><div className="wcard-title">Rebuild video</div><div className="wcard-sub">Re-render with your edited scenes</div></div>
                  </div>
                  <div className="wcard-body">
                    <div className="field">
                      <label className="field-label">Audio file <span className="label-opt">filename from outputs/</span></label>
                      <input className="field-input" placeholder="e.g. vlog_audio.wav"
                        value={editorAudio} onChange={(e)=>setEditorAudio(e.target.value)} />
                    </div>
                    <RippleBtn className="btn-primary" onClick={handleRebuild} disabled={isLoading||!editorAudio}>
                      {isLoading?<><span className="btn-spinner"/>Building…</>:"🎬 Rebuild video →"}
                    </RippleBtn>
                    {editorRebuilt && (
                      <div style={{ marginTop: 8 }}>
                        <video src={editorRebuilt} controls className="video-player" />
                        <div className="action-row" style={{ marginTop: 12 }}>
                          <a href={editorRebuilt} download="vlog_edited.mp4" className="btn-download">⬇ Download edited vlog</a>
                          <RippleBtn className="btn-secondary" onClick={()=>setActiveTab("publish")}>⬆ Publish →</RippleBtn>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ══ ANALYTICS TAB ══ */}
            {activeTab === "analytics" && <AnalyticsTab />}

            {/* ══ PUBLISH TAB ══ */}
            {activeTab === "publish" && (
              <div className="workflow">
                <div className="workflow-card">
                  <div className="wcard-head"><div className="wcard-num">01</div>
                    <div><div className="wcard-title">Choose platform</div><div className="wcard-sub">Where do you want to publish?</div></div>
                  </div>
                  <div className="wcard-body">
                    <div className="platform-cards">
                      {[{id:"youtube",icon:"▶",label:"YouTube",color:"#ff0000"},
                        {id:"tiktok",icon:"♪",label:"TikTok",color:"#010101"},
                        {id:"instagram",icon:"◉",label:"Instagram",color:"#e1306c"}].map((p)=>(
                        <div key={p.id} className={`platform-card${pubPlatform===p.id?" active":""}`}
                          onClick={()=>{ setPubPlatform(p.id); setPubResult(null); setShowSeoPanel(false); }}>
                          <div className="platform-icon" style={{ background:p.color }}>{p.icon}</div>
                          <div className="platform-label">{p.label}</div>
                          {pubPlatform===p.id&&<div className="platform-check">✓</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="workflow-card animate-in">
                  <div className="wcard-head"><div className="wcard-num">02</div>
                    <div>
                      <div className="wcard-title">{pubPlatform==="youtube"?"YouTube details":pubPlatform==="tiktok"?"TikTok details":"Instagram details"}</div>
                      <div className="wcard-sub">Enter your OAuth token and post details</div>
                    </div>
                  </div>
                  <div className="wcard-body">
                    <div className="publish-info-box">
                      <div className="publish-info-icon">ℹ</div>
                      <span>
                        {pubPlatform==="youtube"&&"Obtain an OAuth 2.0 access token with youtube.upload scope from Google."}
                        {pubPlatform==="tiktok"&&"Obtain an access token via TikTok Login Kit with video.publish scope."}
                        {pubPlatform==="instagram"&&"Use a valid Instagram Graph API access token and your IG User ID."}
                      </span>
                    </div>

                    <div className="field">
                      <label className="field-label">Access Token</label>
                      <input className="field-input" type="password" placeholder="Paste your OAuth access token…"
                        value={pubToken} onChange={(e)=>setPubToken(e.target.value)} />
                    </div>
                    <div className="field">
                      <label className="field-label">Title</label>
                      <input className="field-input" placeholder="Post title"
                        value={pubTitle} onChange={(e)=>setPubTitle(e.target.value)} />
                    </div>

                    {(pubPlatform==="youtube"||pubPlatform==="instagram") && (
                      <div className="field">
                        <label className="field-label">{pubPlatform==="youtube"?"Description":"Caption"}</label>
                        <textarea className="field-textarea" rows={3}
                          placeholder={pubPlatform==="youtube"?"Video description…":"Instagram caption…"}
                          value={pubDesc} onChange={(e)=>setPubDesc(e.target.value)} />
                      </div>
                    )}

                    {pubPlatform==="youtube" && (
                      <>
                        <div className="field">
                          <div className="field-label-row">
                            <label className="field-label">Tags <span className="label-opt">comma-separated</span></label>
                            <button className="btn-sm" onClick={()=>setShowSeoPanel((v)=>!v)}>
                              {showSeoPanel?"Hide":"✨ AI Suggest tags"}
                            </button>
                          </div>
                          <input className="field-input" placeholder="vlog, travel, lifestyle"
                            value={pubTags} onChange={(e)=>setPubTags(e.target.value)} />
                          <div className="tags-char-hint">
                            {pubTags.length}/500 characters
                            <span style={{ background: pubTags.length>450?"var(--peach)":"var(--mint)", color:"#fff", padding:"1px 6px", borderRadius:4, marginLeft:6, fontSize:10 }}>
                              {pubTags.split(",").filter(t=>t.trim()).length} tags
                            </span>
                          </div>
                        </div>

                        {showSeoPanel && (
                          <SeoTagPanel
                            script={script || editedScript}
                            title={pubTitle}
                            description={pubDesc}
                            onApplyTags={(t) => { setPubTags(t); setShowSeoPanel(false); }}
                          />
                        )}

                        <div className="field">
                          <label className="field-label">Privacy</label>
                          <select className="field-input" value={pubPrivacy} onChange={(e)=>setPubPrivacy(e.target.value)}>
                            <option value="private">Private</option>
                            <option value="unlisted">Unlisted</option>
                            <option value="public">Public</option>
                          </select>
                        </div>
                      </>
                    )}

                    {pubPlatform==="tiktok" && (
                      <div className="field">
                        <label className="field-label">Privacy</label>
                        <select className="field-input" value={pubTtPrivacy} onChange={(e)=>setPubTtPrivacy(e.target.value)}>
                          <option value="SELF_ONLY">Only me</option>
                          <option value="MUTUAL_FOLLOW_FRIENDS">Friends</option>
                          <option value="FOLLOWER_OF_CREATOR">Followers</option>
                          <option value="PUBLIC_TO_EVERYONE">Everyone</option>
                        </select>
                      </div>
                    )}

                    {pubPlatform==="instagram" && (
                      <>
                        <div className="field">
                          <label className="field-label">Instagram User ID</label>
                          <input className="field-input" placeholder="Your IG User ID (numeric)"
                            value={pubIgUserId} onChange={(e)=>setPubIgUserId(e.target.value)} />
                        </div>
                        <div className="field">
                          <label className="field-label">Public Base URL <span className="label-opt">where server is reachable</span></label>
                          <input className="field-input" placeholder="https://your-server.com"
                            value={pubBaseUrl} onChange={(e)=>setPubBaseUrl(e.target.value)} />
                        </div>
                      </>
                    )}

                    <RippleBtn className="btn-primary" onClick={handlePublish}
                      disabled={isLoading||!pubToken||(pubPlatform==="instagram"&&(!pubIgUserId||!pubBaseUrl))}>
                      {isLoading?<><span className="btn-spinner"/>Publishing…</>:`⬆ Publish to ${pubPlatform.charAt(0).toUpperCase()+pubPlatform.slice(1)}`}
                    </RippleBtn>

                    {pubResult && (
                      <div className={`publish-result${pubResult.error?" publish-result-error":" publish-result-ok"}`}>
                        {pubResult.error ? (
                          <><span className="pub-icon">⚠</span>{pubResult.error}</>
                        ) : (
                          <><span className="pub-icon">✓</span>
                          <div>Published successfully!
                            {pubResult.url&&<> · <a href={pubResult.url} target="_blank" rel="noreferrer">{pubResult.url}</a></>}
                            {pubResult.publishId&&<> · ID: {pubResult.publishId}</>}
                            {pubResult.mediaId&&<> · Media: {pubResult.mediaId}</>}
                            {pubResult.note&&<div className="pub-note">{pubResult.note}</div>}
                          </div></>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>

        {progress > 0 && (
          <div className="progress-banner">
            <div className="progress-banner-inner">
              <div className="progress-banner-icon">⟳</div>
              <div className="progress-banner-text">
                <div className="progress-banner-msg">{progressMsg||"Working…"}</div>
                <div className="progress-banner-bar">
                  <div className="progress-banner-fill" style={{ width:`${progress}%` }} />
                </div>
              </div>
              <span className="progress-banner-pct">{Math.round(progress)}%</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}