'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const SOURCE_API = process.env.SOURCE_API || 'https://get-md5-lc79.onrender.com/';
const POLL_INTERVAL_MS = Math.max(2000, Number(process.env.POLL_INTERVAL_MS || 2000));
const MAX_HISTORY = Math.max(100, Number(process.env.MAX_HISTORY || 5000));
// Cùng API lịch sử mà file HTML dùng (trả về { list: [...], typeStat }).
const HISTORY_API = process.env.HISTORY_API || 'https://wtxmd52.tele68.com/v1/txmd5/sessions';
// Relay dự phòng (chỉ dùng khi link gốc lỗi).
const RELAY_URLS = [
  `https://corsproxy.io/?url=${encodeURIComponent(HISTORY_API)}`,
  `https://api.allorigins.win/raw?url=${encodeURIComponent(HISTORY_API)}`,
  `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(HISTORY_API)}`
];
const ADMIN = '@DENIUS09';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const ALGORITHM_VERSION = 21;
const MAX_SESSIONS = 200;
// Loại bàn của HTML (table.type): 'tx' = Tài Xỉu.
const TABLE_TYPE = 'tx';
// QUY TẮC DUY NHẤT: gãy 4 tay liên tiếp -> từ tay thứ 5 đảo ngược dự đoán, giữ đảo cho tới khi
// một tay ĐẢO bị sai thì quay lại dự đoán bình thường.
const REVERSE_AFTER_LOSSES = 4;

let dirty = false;

// =========================================================================
// CHAIN ANALYSIS ENGINE (TOOLN_TDAT2026.html) — getSides, oppSide, parseBlocks, detectPattern,
// analyzeChain (hazard / pattern / trend → breakProb → dự đoán), predictExtra (tổng + xúc xắc),
// parseOne + normalize. Chép NGUYÊN VĂN từ file HTML; không có quy tắc đảo / bẻ / bỏ qua nào khác.
// =========================================================================
  function getSides(type) {
    if (type === 'chanle') return { a: 'Chẵn', b: 'Lẻ', aChar: 'C', bChar: 'L' };
    return { a: 'Tài', b: 'Xỉu', aChar: 'T', bChar: 'X' };
  }

  function oppSide(char, sides) { return char === sides.aChar ? sides.bChar : sides.aChar; }

  // ============================================================
  // CHAIN ANALYSIS ENGINE — pure data-driven, no fixed rules
  // ============================================================
  function parseBlocks(sessions, sides) {
    const blocks = [];
    for (const s of sessions) {
      const ch = s.result === sides.a ? sides.aChar : sides.bChar;
      if (!blocks.length || blocks[blocks.length - 1].dir !== ch) blocks.push({ dir: ch, len: 1 });
      else blocks[blocks.length - 1].len++;
    }
    return blocks;
  }

  function detectPattern(blocks, current, completed) {
    // Uniform blocks: 2-2-2 / 3-3-3 / 4-4-4 ...
    if (completed.length >= 3) {
      const l3 = completed.slice(-3).map(b => b.len);
      if (l3[0] === l3[1] && l3[1] === l3[2] && l3[0] >= 2) {
        return { type: 'uniform', blockLen: l3[0], confidence: 0.7, label: `Đều ${l3[0]}-${l3[0]}-${l3[0]}` };
      }
    }
    // Ping-pong: many single blocks
    if (current.len === 1) {
      let tail = 0;
      for (let i = completed.length - 1; i >= 0; i--) {
        if (completed[i].len === 1) tail++;
        else break;
      }
      if (tail >= 3) return { type: 'pingpong', confidence: 0.6, label: `Ping-pong ${tail + 1} nhịp` };
    }
    // Growing: 1-2-3 / 2-3-4
    if (completed.length >= 3) {
      const l3 = completed.slice(-3).map(b => b.len);
      if (l3[0] + 1 === l3[1] && l3[1] + 1 === l3[2]) {
        return { type: 'growing', confidence: 0.55, label: `Tăng dần ${l3.join('-')}` };
      }
      if (l3[0] - 1 === l3[1] && l3[1] - 1 === l3[2] && l3[2] >= 1) {
        return { type: 'shrinking', confidence: 0.55, label: `Giảm dần ${l3.join('-')}` };
      }
    }
    return { type: 'none', confidence: 0, label: '' };
  }

  function analyzeChain(sessions, type) {
    const sides = getSides(type);
    if (!sessions || sessions.length < 4) {
      return { ready: false, sides, message: 'Cần ít nhất 4 phiên để phân tích' };
    }
    const blocks = parseBlocks(sessions, sides);
    if (blocks.length < 4) {
      return { ready: false, sides, blocks, message: 'Chưa đủ khối để phân tích (cần ≥4 khối)' };
    }

    const current = blocks[blocks.length - 1];
    const completed = blocks.slice(0, -1);

    // Stats
    const lens = completed.map(b => b.len);
    const sorted = [...lens].sort((a, b) => a - b);
    const m = sorted.length;
    const pct = p => sorted[Math.min(m - 1, Math.floor(m * p))];
    const stats = {
      p25: pct(0.25), p50: pct(0.50), p75: pct(0.75), p90: pct(0.90),
      maxLen: sorted[m - 1], minLen: sorted[0],
      avg: lens.reduce((a, b) => a + b, 0) / m
    };

    // Empirical hazard: P(chain ends at L | chain reached L)
    const maxL = stats.maxLen + 3;
    const hazard = {};
    const recentHazard = {};
    for (let L = 1; L <= maxL; L++) {
      let r1 = 0, e1 = 0, r2 = 0, e2 = 0;
      for (let i = 0; i < completed.length; i++) {
        const b = completed[i];
        const decay = Math.pow(0.9, completed.length - 1 - i);
        if (b.len >= L) { r1++; r2 += decay; }
        if (b.len === L) { e1++; e2 += decay; }
      }
      hazard[L] = (e1 + 0.5) / (r1 + 1);        // Laplace smoothed
      recentHazard[L] = (e2 + 0.5) / (r2 + 1);  // recent-weighted
    }

    const curL = current.len;
    const hCur = hazard[curL] || 0.5;
    const rhCur = recentHazard[curL] || 0.5;

    // Adaptive relative position (compare to recent chains, not fixed threshold)
    const recentLens = completed.slice(-8).map(b => b.len);
    const recentMax = Math.max(...recentLens);
    let relMod = 0;
    if (curL > recentMax) relMod = 0.15;
    else if (curL === recentMax) relMod = 0.08;
    else if (curL > stats.p50) relMod = 0.03;
    else if (curL < stats.p50) relMod = -0.05;

    // Pattern modifier (data-driven, not fixed)
    const pattern = detectPattern(blocks, current, completed);
    let patMod = 0;
    if (pattern.type === 'uniform') {
      if (curL === pattern.blockLen) patMod = 0.18;
      else if (curL < pattern.blockLen) patMod = -0.12;
      else patMod = 0.08;
    } else if (pattern.type === 'pingpong') patMod = 0.05;
    else if (pattern.type === 'growing') patMod = -0.04;
    else if (pattern.type === 'shrinking') patMod = 0.06;

    // Trend modifier (recent vs older, adaptive)
    let trendMod = 0, trendLabel = 'ổn định';
    if (completed.length >= 6) {
      const rec = completed.slice(-3).reduce((a, b) => a + b.len, 0) / 3;
      const old = completed.slice(-6, -3).reduce((a, b) => a + b.len, 0) / 3;
      if (rec < old * 0.75) { trendMod = 0.05; trendLabel = 'ngắn lại'; }
      else if (rec > old * 1.25) { trendMod = -0.04; trendLabel = 'dài ra'; }
    }

    // Combine — all data-driven, no fixed thresholds except 0.5 Bayes-optimal
    const breakProb = Math.max(0.05, Math.min(0.95,
      hCur * 0.6 + rhCur * 0.4 + relMod + patMod + trendMod
    ));

    // Decision
    const breakNow = breakProb > 0.5;
    const predDir = breakNow ? oppSide(current.dir, sides) : current.dir;
    const predLabel = predDir === sides.aChar ? sides.a : sides.b;

    // Confidence (non-linear mapping)
    const confidence = Math.round(50 + Math.pow(Math.abs(breakProb - 0.5) * 2, 0.7) * 45);

    // Signal label (based on probability, not arbitrary)
    let signal, signalLevel;
    if (breakProb >= 0.75) { signal = 'BẺ MẠNH'; signalLevel = 'strong-break'; }
    else if (breakProb >= 0.65) { signal = 'BẺ RÕ'; signalLevel = 'break'; }
    else if (breakProb > 0.5) { signal = 'NGHI BẺ'; signalLevel = 'weak-break'; }
    else if (breakProb > 0.35) { signal = 'THEO NHẸ'; signalLevel = 'weak-follow'; }
    else if (breakProb > 0.2) { signal = 'THEO RÕ'; signalLevel = 'follow'; }
    else { signal = 'THEO CHUẨN'; signalLevel = 'strong-follow'; }

    // Why string
    const endedAtCur = completed.filter(b => b.len === curL).length;
    const reachedAtCur = completed.filter(b => b.len >= curL).length;
    const posText = curL > stats.p75 ? `vượt P75 (${stats.p75})`
      : curL > stats.p50 ? `trên P50 (${stats.p50})`
      : `dưới P50 (${stats.p50})`;
    const patText = pattern.type !== 'none' ? ` • ${pattern.label}` : '';
    const trendText = trendLabel !== 'ổn định' ? ` • Xu hướng ${trendLabel}` : '';
    const why = `${endedAtCur}/${reachedAtCur} chuỗi kết thúc tại tay ${curL} (h=${Math.round(hCur * 100)}%) • ${posText}${patText}${trendText}`;

    return {
      ready: true,
      blocks, current, completed, stats, hazard, recentHazard,
      pattern, trendLabel,
      breakProb: Number(breakProb.toFixed(2)),
      breakNow, confidence,
      predLabel, predDir,
      signal, signalLevel,
      curDirLabel: current.dir === sides.aChar ? sides.a : sides.b,
      curDirChar: current.dir,
      curLen: curL,
      sides,
      why,
      remain: {
        p50: Math.max(0, stats.p50 - curL),
        p75: Math.max(0, stats.p75 - curL),
        p90: Math.max(0, stats.p90 - curL),
        max: Math.max(0, stats.maxLen - curL)
      },
      maxRange: Math.max(stats.maxLen + 2, curL + 2, 10),
      endedAtCur, reachedAtCur, hCur, rhCur
    };
  }

  // ============================================================
  // EXTRA PREDICTIONS (sum + dice) — frequency-based
  // ============================================================
  function predictExtra(sessions) {
    const W = Math.min(30, sessions.length);
    const recent = sessions.slice(-W);
    if (!recent.length) return null;

    // Sum frequency
    const sumCounts = {};
    for (const s of recent) {
      if (s.sum >= 3 && s.sum <= 18) sumCounts[s.sum] = (sumCounts[s.sum] || 0) + 1;
    }
    let topSum = 0, topSumCount = 0;
    for (const [sum, c] of Object.entries(sumCounts)) {
      if (c > topSumCount) { topSum = Number(sum); topSumCount = c; }
    }
    const topSumPct = W > 0 ? Math.round(topSumCount / W * 100) : 0;

    // Dice frequency per position
    const posCounts = [[0,0,0,0,0,0], [0,0,0,0,0,0], [0,0,0,0,0,0]];
    let diceData = 0;
    for (const s of recent) {
      if (s.dice && s.dice.length === 3) {
        diceData++;
        for (let i = 0; i < 3; i++) {
          const d = s.dice[i];
          if (d >= 1 && d <= 6) posCounts[i][d - 1]++;
        }
      }
    }
    const topDice = posCounts.map(counts => {
      const maxC = Math.max(...counts);
      const idx = counts.indexOf(maxC);
      const total = counts.reduce((a, b) => a + b, 0);
      return { value: idx + 1, pct: total > 0 ? Math.round(maxC / total * 100) : 0 };
    });

    // Sum distribution for mini chart
    const sumDist = [];
    for (let s = 3; s <= 18; s++) sumDist.push({ sum: s, count: sumCounts[s] || 0 });

    return {
      window: W,
      hasDiceData: diceData > 0,
      topSum, topSumPct,
      topDice, sumDist
    };
  }

  // ============================================================
  // NORMALIZE SESSIONS
  // ============================================================
  function parseOne(raw, type) {
    if (!raw || typeof raw !== 'object') return null;
    const id = Number(raw.phien ?? raw.id ?? raw.sessionId ?? raw.SessionId ?? raw.issue ?? 0);
    let dice = raw.dices || raw.xucXac || raw.dice || null;
    if (!Array.isArray(dice) && (raw.d1 || raw.Dice1)) {
      dice = [Number(raw.d1 ?? raw.Dice1), Number(raw.d2 ?? raw.Dice2), Number(raw.d3 ?? raw.Dice3)];
    }
    if (Array.isArray(dice)) dice = dice.slice(0, 3).map(Number);
    else dice = null;
    let sum = Number(raw.point ?? raw.sum ?? raw.total ?? raw.DiceSum ??
      (dice ? dice.reduce((a, b) => a + b, 0) : 0));
    const resRaw = String(raw.resultTruyenThong ?? raw.result ?? raw.ketQua ?? raw.KetQua ?? raw.tx ?? '');

    let result;
    if (type === 'chanle') {
      if (/chẵn|chan|^c$/i.test(resRaw)) result = 'Chẵn';
      else if (/lẻ|le|^l$/i.test(resRaw)) result = 'Lẻ';
      else if (sum >= 3 && sum <= 18) result = sum % 2 === 0 ? 'Chẵn' : 'Lẻ';
      else return null;
    } else {
      if (/tài|tai|^t$/i.test(resRaw)) result = 'Tài';
      else if (/xỉu|xiu|^x$/i.test(resRaw)) result = 'Xỉu';
      else if (sum >= 11) result = 'Tài';
      else if (sum >= 3 && sum <= 10) result = 'Xỉu';
      else return null;
    }
    if (!sum || sum < 3 || sum > 18) sum = result === 'Tài' ? 12 : 9;
    return { id: Number.isFinite(id) && id > 0 ? id : 0, dice, sum, result };
  }

  function normalize(raw, type) {
    let arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (raw && typeof raw === 'object') {
      if (Array.isArray(raw.list)) arr = raw.list;
      else if (Array.isArray(raw.data)) arr = raw.data;
      else if (Array.isArray(raw.sessions)) arr = raw.sessions;
      else if (Array.isArray(raw.items)) arr = raw.items;
      else if (raw.phien || raw.id || raw.sessionId) arr = [raw];
    }
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const p = parseOne(arr[i], type);
      if (p) {
        if (!p.id) p.id = i + 1;
        out.push(p);
      }
    }
    if (out.length >= 2 && out[0].id > out[out.length - 1].id) out.reverse();
    return out;
  }

// =========================================================================
// ĐỌC LỊCH SỬ — giống fetchLiveData của HTML: gọi link gốc (5 giây), cần >= 4 phiên sau normalize.
// Nếu link gốc lỗi mới thử các relay.
// =========================================================================
async function fetchOnce(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' }
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const normalized = normalize(await res.json(), TABLE_TYPE);
    if (normalized.length < 4) throw new Error('Invalid');
    return normalized;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchHistoryList() {
  try {
    return { sessions: await fetchOnce(HISTORY_API), source: 'history.list' };
  } catch (_) {
    // link gốc lỗi: thử relay
  }

  try {
    return { sessions: await Promise.any(RELAY_URLS.map(fetchOnce)), source: 'history.relay' };
  } catch (_) {
    return null;
  }
}

// =========================================================================
// CHẤM KẾT QUẢ TỪ API GỐC (đường dự phòng)
// =========================================================================
function parseOutcome(session) {
  if (!session || !Number.isSafeInteger(Number(session.id))) {
    return null;
  }

  const id = Number(session.id);
  const raw = String(session.md5Raw || '').trim();

  // ID trong md5Raw bắt buộc trùng ID object để tránh chấm nhầm phiên.
  const prefix = raw.match(/^(\d+):/);

  if (!prefix || Number(prefix[1]) !== id) {
    return null;
  }

  if (
    session.status &&
    String(session.status).toUpperCase() !== 'VALID'
  ) {
    return null;
  }

  const match = raw.match(/\{([1-6])-([1-6])-([1-6])\}/);

  if (!match) {
    return null;
  }

  const dice = match.slice(1).map(Number);
  const total = dice.reduce((a, b) => a + b, 0);

  return {
    sessionId: id,
    dice,
    total,
    // Cùng luật HTML: point >= 11 là Tài.
    result: total >= 11 ? 'T' : 'X'
  };
}

function freshHyp() {
  return {
    history: [],
    pending: null,
    lastAnalysis: null,
    reverseMode: false,
    normalLosses: 0
  };
}

function normalizeHyp(value) {
  const base = freshHyp();
  if (!value || typeof value !== 'object') return base;

  return {
    history: Array.isArray(value.history) ? value.history.slice(0, 100) : [],
    pending: value.pending && typeof value.pending === 'object' &&
      Number.isSafeInteger(Number(value.pending.targetId))
      ? value.pending
      : null,
    lastAnalysis: value.lastAnalysis && typeof value.lastAnalysis === 'object'
      ? value.lastAnalysis
      : null,
    reverseMode: Boolean(value.reverseMode),
    normalLosses: Number.isSafeInteger(Number(value.normalLosses))
      ? Math.max(0, Number(value.normalLosses))
      : 0
  };
}

function emptyStore() {
  return {
    observations: [],
    predictions: [],
    sessions: [],
    typeStat: null,
    hyp: freshHyp(),
    algorithmVersion: ALGORITHM_VERSION,
    lastSourceSession: null,
    lastTargetSession: null,
    lastSyncAt: null,
    lastSyncWarning: null,
    updatedAt: null
  };
}

let store = emptyStore();
let pgPool = null;
let syncing = false;
let lastSyncError = null;

function normalizeStore(value) {
  const base = emptyStore();
  const incoming = value && typeof value === 'object' ? value : {};

  let predictions = Array.isArray(incoming.predictions)
    ? incoming.predictions
    : [];

  // Tương thích data.json cũ từng dùng mảng history.
  if (!predictions.length && Array.isArray(incoming.history)) {
    predictions = incoming.history.map(item => {
      const label = String(item?.Du_doan || item?.prediction || '');
      const resultLabel = String(item?.KetQua || item?.status || '');

      const skipped =
        /bỏ qua/i.test(label) ||
        /bỏ qua/i.test(resultLabel);

      const prediction =
        /tài/i.test(label) || label === 'T'
          ? 'T'
          : /xỉu/i.test(label) || label === 'X'
            ? 'X'
            : null;

      const confidenceValue = Number(
        String(item?.Do_tin_cay || item?.confidence || '').replace('%', '')
      );

      return {
        sessionId: Number(item?.Phien ?? item?.sessionId),
        prediction,
        confidence: Number.isFinite(confidenceValue)
          ? confidenceValue
          : null,
        skipped,
        status: skipped
          ? 'skipped'
          : /đúng/i.test(resultLabel)
            ? 'correct'
            : /sai/i.test(resultLabel)
              ? 'wrong'
              : 'pending',
        note: item?.Ghi_chu || null,
        createdAt: item?.createdAt || new Date().toISOString()
      };
    }).filter(item => Number.isSafeInteger(item.sessionId));
  }

  const normalized = {
    ...base,
    ...incoming,
    observations: Array.isArray(incoming.observations)
      ? incoming.observations
      : [],
    predictions,
    sessions: Array.isArray(incoming.sessions) ? incoming.sessions : [],
    hyp: normalizeHyp(incoming.hyp),
    typeStat: incoming.typeStat && typeof incoming.typeStat === 'object'
      ? incoming.typeStat
      : null,
    algorithmVersion: Number(incoming.algorithmVersion || 0),
    lastSourceSession: incoming.lastSourceSession ?? incoming.lastSession ?? null
  };

  // Dữ liệu của các thuật toán cũ không còn dùng.
  delete normalized.rawHistory;
  delete normalized.cycle;
  delete normalized.state;
  delete normalized.bank;
  delete normalized.sessionHistory;

  return normalized;
}

async function initStorage() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');

    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === 'false'
        ? false
        : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 30000
    });

    await pgPool.query(
      'CREATE TABLE IF NOT EXISTS denius_md5_store (id integer PRIMARY KEY, payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())'
    );

    const result = await pgPool.query(
      'SELECT payload FROM denius_md5_store WHERE id = 1'
    );

    if (result.rows[0]?.payload) {
      store = normalizeStore(result.rows[0].payload);
    } else {
      await persistStore();
    }

    console.log('Storage: PostgreSQL');
  } else {
    try {
      if (fs.existsSync(DATA_FILE)) {
        store = normalizeStore(
          JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
        );
      } else {
        await persistStore();
      }
    } catch (error) {
      console.error('Không đọc được data.json:', error.message);
      store = emptyStore();
      await persistStore();
    }

    console.log(
      `Storage: JSON (${DATA_FILE}). Render cần Persistent Disk nếu không dùng DATABASE_URL.`
    );
  }
}

async function persistStore() {
  store.updatedAt = new Date().toISOString();
  dirty = false;

  if (pgPool) {
    await pgPool.query(
      'INSERT INTO denius_md5_store (id, payload, updated_at) VALUES (1, $1::jsonb, now()) ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()',
      [JSON.stringify(store)]
    );
  } else {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

    const tempFile = `${DATA_FILE}.tmp`;

    fs.writeFileSync(tempFile, JSON.stringify(store));
    fs.renameSync(tempFile, DATA_FILE);
  }
}

function trimHistory() {
  store.observations = store.observations.slice(-MAX_HISTORY);
  store.predictions = store.predictions.slice(-MAX_HISTORY);
}

function publicPrediction(item) {
  const skipped = Boolean(item.skipped);
  let actual = 'ĐANG CHỜ';

  if (
    item.status === 'settled' &&
    (item.outcome === 'T' || item.outcome === 'X')
  ) {
    const actualPick = item.outcome;
    const actualLabel = actualPick === 'T' ? 'Tài' : 'Xỉu';
    const hasPrediction =
      !skipped &&
      (item.prediction === 'T' || item.prediction === 'X');

    actual = hasPrediction
      ? `${actualLabel} ${item.prediction === actualPick ? '✅' : '❌'}`
      : actualLabel;
  }

  return {
    Phien: Number(item.sessionId),
    Du_doan: skipped
      ? 'BỎ QUA PHIÊN'
      : item.prediction === 'T'
        ? 'Tài'
        : 'Xỉu',
    Do_tin_cay: skipped
      ? null
      : item.confidence == null
        ? null
        : `${Math.round(Number(item.confidence))}%`,
    KetQua: actual,
    ADMIN
  };
}

function toPick(value) {
  return value === 'Tài' || value === 'TAI' ? 'T' : 'X';
}

// Lưu danh sách phiên đã chuẩn hóa (làm nguồn dự phòng khi API lỗi).
function rememberSessions(sessions) {
  const slim = sessions.slice(-MAX_SESSIONS);
  const prev = store.sessions[store.sessions.length - 1];
  const last = slim[slim.length - 1];

  if (!prev || prev.id !== last.id || store.sessions.length !== slim.length) {
    dirty = true;
  }

  store.sessions = slim;
}

// Đường dự phòng: gộp kết quả đã chốt của API gốc vào danh sách phiên (đã chuẩn hóa).
function mergeOutcomeIntoSessions(session) {
  const outcome = parseOutcome(session);

  if (!outcome || store.sessions.some(item => Number(item.id) === outcome.sessionId)) {
    return;
  }

  store.sessions.push({
    id: outcome.sessionId,
    dice: outcome.dice,
    sum: outcome.total,
    result: outcome.result === 'T' ? 'Tài' : 'Xỉu'
  });
  store.sessions.sort((a, b) => a.id - b.id);
  store.sessions = store.sessions.slice(-MAX_SESSIONS);
  dirty = true;
}

// Giống getLossStreak của HTML: đếm số phiên thua liên tiếp mới nhất trong lịch sử đối soát.
function getLossStreak() {
  const hist = store.hyp.history;
  let c = 0;
  for (let i = 0; i < hist.length; i++) {
    if (!hist[i].win) c++;
    else break;
  }
  return c;
}

function addObservation(pending, analysis) {
  const id = Number(pending.targetId);

  if (store.observations.some(item => Number(item.sessionId) === id)) {
    return false;
  }

  const createdAt = new Date().toISOString();
  const skipped = Boolean(pending.skipped);
  const prediction = skipped ? null : toPick(pending.prediction);

  store.observations.push({
    sessionId: id,
    md5: null,
    skipped,
    prediction,
    confidence: skipped ? null : pending.confidence,
    pattern: pending.bridge,
    deepReason: analysis ? analysis.reason : null,
    status: 'pending',
    outcome: null,
    algo: ALGORITHM_VERSION,
    createdAt,
    note: pending.bridge
  });

  store.predictions.push({
    sessionId: id,
    prediction,
    confidence: skipped ? null : pending.confidence,
    skipped,
    status: 'pending',
    note: pending.bridge,
    createdAt,
    md5: null
  });

  dirty = true;
  trimHistory();
  return true;
}

function settleObservation(sessionId, settled) {
  const id = Number(sessionId);
  const observation = store.observations.find(
    item => Number(item.sessionId) === id
  );

  if (!observation || observation.status !== 'pending') {
    return false;
  }

  const result = toPick(settled.result);
  const settledAt = new Date().toISOString();

  observation.status = 'settled';
  observation.outcome = result;
  observation.dice = settled.dice;
  observation.total = settled.sum;
  observation.settledAt = settledAt;

  const record = store.predictions.find(
    item => Number(item.sessionId) === id
  );

  if (record) {
    record.status = 'settled';
    record.outcome = result;
    record.dice = settled.dice;
    record.total = settled.sum;
    record.settledAt = settledAt;
  }

  dirty = true;
  return true;
}

// =========================================================================
// processSessions của HTML — cùng thứ tự: chốt phiên chờ (ghi lịch sử đối soát), phân tích chuỗi
// bằng analyzeChain, tạo dự đoán cho phiên kế tiếp (chỉ khi analysis.ready).
// =========================================================================
function processNewSessions(sessionsIn) {
  if (!sessionsIn || !sessionsIn.length) return null;

  const hyp = store.hyp;
  const sessions = sessionsIn.slice(-120);
  const latest = sessions[sessions.length - 1];
  const pending = hyp.pending;

  if (pending && latest.id >= pending.targetId) {
    const settled = sessions.find(s => s.id === pending.targetId);

    if (settled) {
      const hist = hyp.history;

      if (!pending.skipped && !hist.some(h => h.phien === pending.targetId)) {
        hist.unshift({
          phien: pending.targetId,
          prediction: pending.prediction,
          confidence: pending.confidence,
          bridge: pending.bridge,
          signal: pending.signal,
          signalLevel: pending.signalLevel,
          actual: settled.result,
          win: settled.result === pending.prediction,
          reversed: Boolean(pending.reversed)
        });
        if (hist.length > 200) hist.length = 200;

        const win = settled.result === pending.prediction;
        if (pending.reversed) {
          // Tay đảo bị sai -> quay lại bình thường. Tay đảo đúng -> tiếp tục đảo.
          if (!win) {
            hyp.reverseMode = false;
            hyp.normalLosses = 0;
          }
        } else if (win) {
          hyp.normalLosses = 0;
        } else {
          hyp.normalLosses += 1;
          if (hyp.normalLosses >= REVERSE_AFTER_LOSSES) {
            hyp.reverseMode = true;
            hyp.normalLosses = 0;
          }
        }
      }

      settleObservation(pending.targetId, settled);
    }

    hyp.pending = null;
    dirty = true;
  }

  const analysis = analyzeChain(sessions, TABLE_TYPE);
  const nextId = latest.id + 1;

  if (!hyp.pending || hyp.pending.targetId !== nextId) {
    if (analysis.ready) {
      const reversed = hyp.reverseMode;
      const finalPrediction = reversed
        ? (analysis.predLabel === analysis.sides.a ? analysis.sides.b : analysis.sides.a)
        : analysis.predLabel;

      hyp.pending = {
        targetId: nextId,
        prediction: finalPrediction,
        confidence: analysis.confidence,
        bridge: reversed ? `ĐẢO · ${analysis.signal}` : analysis.signal,
        signal: analysis.signal,
        signalLevel: analysis.signalLevel,
        breakPredicted: analysis.breakNow,
        reversed
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        ready: true,
        skipped: false,
        prediction: finalPrediction,
        confidence: analysis.confidence,
        reversed,
        originalPrediction: analysis.predLabel,
        signal: analysis.signal,
        signalLevel: analysis.signalLevel,
        breakProb: analysis.breakProb,
        breakNow: analysis.breakNow,
        curDir: analysis.curDirLabel,
        curLen: analysis.curLen,
        pattern: analysis.pattern.label || null,
        trend: analysis.trendLabel,
        stats: analysis.stats,
        remain: analysis.remain,
        why: analysis.why,
        reason: reversed
          ? `[ĐẢO NGƯỢC] Gãy ${REVERSE_AFTER_LOSSES} tay liên tiếp → đảo ${analysis.predLabel} thành ${finalPrediction}. (${analysis.why})`
          : analysis.why,
        extra: predictExtra(sessions)
      };
    } else {
      // HTML không tạo dự đoán khi chưa đủ dữ liệu (analysis.ready = false).
      hyp.pending = {
        targetId: nextId,
        prediction: null,
        confidence: null,
        skipped: true,
        bridge: 'CHƯA ĐỦ DỮ LIỆU'
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        ready: false,
        skipped: true,
        prediction: null,
        confidence: null,
        reason: analysis.message
      };
    }

    addObservation(hyp.pending, { reason: hyp.lastAnalysis.reason });
  }

  dirty = true;

  return analysis;
}

async function fetchSource() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(SOURCE_API, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'Denius-MD5-API/1.1'
      },
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`API gốc HTTP ${response.status}`);
    }

    const json = await response.json();
    const data = json?.data;
    const target = data?.nextSession;
    const targetId = Number(target?.id);
    const targetMd5 = String(target?.md5Game || '').trim().toLowerCase();
    const currentId = Number(data?.currentSession?.id);

    if (
      json?.success !== true ||
      !data ||
      !Number.isSafeInteger(targetId) ||
      !/^[a-f0-9]{32}$/.test(targetMd5)
    ) {
      throw new Error(
        'INVALID API RESPONSE: data.nextSession thiếu id hoặc md5Game hợp lệ'
      );
    }

    if (
      !Number.isSafeInteger(currentId) ||
      targetId !== currentId + 1
    ) {
      throw new Error(
        `SOURCE_SESSION_ORDER_ERROR: nextSession=${targetId}, currentSession=${currentId}; chỉ phân tích nextSession=currentSession+1`
      );
    }

    return data;
  } finally {
    clearTimeout(timeout);
  }
}

async function syncOnce() {
  if (syncing) {
    return { skipped: true, reason: 'sync đang chạy' };
  }

  syncing = true;

  try {
    let sessions;
    let sourceField;

    // Đường chính — y hệt HTML: lấy danh sách phiên, phiên cần dự đoán = phiên cuối + 1.
    const fetched = await fetchHistoryList();

    if (fetched) {
      sessions = fetched.sessions;
      sourceField = fetched.source;
      rememberSessions(sessions);
    } else {
      // Dự phòng: gộp kết quả đã chốt từ API gốc vào danh sách đã lưu.
      const data = await fetchSource();

      mergeOutcomeIntoSessions(data.previousSession);
      mergeOutcomeIntoSessions(data.currentSession);

      sessions = store.sessions;
      sourceField = 'source.previous/current';
    }

    if (sessions.length < 3) {
      throw new Error('NO_SESSIONS: cần ít nhất 3 phiên để phân tích');
    }

    const targetId = Number(sessions[sessions.length - 1].id) + 1;

    const priorId = store.lastSourceSession == null
      ? null
      : Number(store.lastSourceSession);

    if (Number.isSafeInteger(priorId) && targetId < priorId) {
      throw new Error(
        `SOURCE_STALE: nguồn trả phiên ${targetId} nhỏ hơn phiên đã xử lý ${priorId}`
      );
    }

    const hadPending = store.hyp.pending ? store.hyp.pending.targetId : null;
    processNewSessions(sessions);
    const inserted = hadPending !== store.hyp.pending.targetId;

    const gap =
      Number.isSafeInteger(priorId) && targetId > priorId + 1
        ? {
            from: priorId + 1,
            to: targetId - 1,
            count: targetId - priorId - 1
          }
        : null;

    store.lastSourceField = sourceField;
    store.lastWindowSize = Math.min(120, sessions.length);
    if (store.lastSourceSession !== targetId) dirty = true;
    store.lastSourceSession = targetId;

    store.lastTargetSession = {
      id: targetId,
      md5Game: null,
      sourceField
    };

    store.lastSyncAt = new Date().toISOString();

    store.lastSyncWarning = gap
      ? `Phát hiện bỏ lỡ ${gap.count} phiên (${gap.from}-${gap.to}); các phiên đó không được dự đoán trước nên không có để đối chiếu.`
      : null;

    if (dirty) await persistStore();
    lastSyncError = null;

    return {
      ok: true,
      analyzedSession: targetId,
      sourceField,
      inserted,
      gap
    };
  } catch (error) {
    lastSyncError = error.message || String(error);
    console.error('Sync lỗi:', lastSyncError);

    return {
      ok: false,
      error: lastSyncError
    };
  } finally {
    syncing = false;
  }
}

// Chuyển từ thuật toán cũ: bỏ dữ liệu máy cũ, bỏ các dự đoán cũ còn chờ để dự đoán lại bằng thuật toán mới.
async function migrateAlgorithm() {
  if (Number(store.algorithmVersion || 0) >= ALGORITHM_VERSION) {
    return;
  }

  // Bắt đầu lại từ đầu: xóa sạch toàn bộ dữ liệu và dự đoán của thuật toán cũ, không cất lại gì.
  delete store.legacy;
  delete store.bank;
  delete store.sessionHistory;
  delete store.state;
  delete store.flip;
  delete store.skip;
  delete store.rawHistory;
  delete store.cycle;
  delete store.listSize;

  store.observations = [];
  store.predictions = [];
  store.sessions = [];
  store.hyp = freshHyp();
  store.lastSourceSession = null;
  store.algorithmVersion = ALGORITHM_VERSION;

  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: Chain Analysis Engine (TOOLN). Đã xóa sạch dữ liệu cũ.`
  );
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': process.env.CORS_ORIGIN || '*',
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'Content-Type',
    'cache-control': 'no-store'
  });

  res.end(JSON.stringify(body, null, 2));
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { success: true });
  }

  const url = new URL(
    req.url,
    `http://${req.headers.host || 'localhost'}`
  );

  if (req.method !== 'GET') {
    return sendJson(res, 405, {
      success: false,
      error: 'METHOD_NOT_ALLOWED'
    });
  }

  if (url.pathname === '/health' || url.pathname === '/ping') {
    return sendJson(res, 200, {
      success: true,
      status: 'online',
      lastSyncAt: store.lastSyncAt
    });
  }

  if (url.pathname === '/api/history') {
    const limit = Math.min(
      1000,
      Math.max(1, Number(url.searchParams.get('limit') || 100))
    );

    return sendJson(res, 200, {
      success: true,
      total: store.predictions.length,
      data: store.predictions.slice(-limit).reverse().map(publicPrediction)
    });
  }

  if (url.pathname === '/api/stats') {
    const hist = store.hyp.history;
    const wins = hist.filter(h => h.win).length;
    const losses = hist.length - wins;
    const pending = store.hyp.pending;

    return sendJson(res, 200, {
      success: true,
      thuat_toan: 'Chain Analysis Engine (TOOLN_TDAT2026) — hazard + pattern + trend',
      tong: hist.length,
      dung: wins,
      sai: losses,
      ty_le: hist.length ? `${((wins / hist.length) * 100).toFixed(1)}%` : '0.0%',
      chuoi_thua_hien_tai: getLossStreak(),
      che_do_hien_tai: store.hyp.reverseMode ? 'ĐẢO NGƯỢC' : 'BÌNH THƯỜNG',
      quy_tac_dao: `Gãy ${REVERSE_AFTER_LOSSES} tay liên tiếp → từ tay kế tiếp đảo ngược cho tới khi một tay đảo bị sai, rồi dự đoán bình thường lại`,
      so_phien_luu: store.sessions.length,
      nguon_du_lieu: store.lastSourceField || null,
      nguon_giong_html: store.lastSourceField === 'history.list',
      so_phien_dua_vao_thuat_toan: store.lastWindowSize || 0,
      phien_cuoi: store.sessions.length
        ? store.sessions[store.sessions.length - 1].id
        : null,
      nhan_dinh_hien_tai: pending && store.hyp.lastAnalysis
        ? { Phien: pending.targetId, ...store.hyp.lastAnalysis }
        : null,
      ADMIN
    });
  }

  if (url.pathname === '/api/detail') {
    const id = Number(url.searchParams.get('phien'));

    const item = store.observations.find(
      entry => Number(entry.sessionId) === id
    );

    if (!item || item.hidden) {
      return sendJson(res, 404, {
        success: false,
        error: 'SESSION_NOT_FOUND'
      });
    }

    return sendJson(res, 200, {
      success: true,
      ...publicPrediction(item)
    });
  }

  if (url.pathname === '/') {
    const latest = store.predictions[store.predictions.length - 1];

    if (!latest) {
      return sendJson(res, 200, {
        success: true,
        Phien: null,
        Du_doan: null,
        Do_tin_cay: null,
        KetQua: 'ĐANG CHỜ',
        ADMIN
      });
    }

    return sendJson(res, 200, {
      success: true,
      ...publicPrediction(latest)
    });
  }

  return sendJson(res, 404, {
    success: false,
    error: 'NOT_FOUND',
    endpoints: [
      '/',
      '/health',
      '/ping',
      '/api/history',
      '/api/detail?phien=ID',
      '/api/stats'
    ]
  });
});

async function main() {
  await initStorage();
  await migrateAlgorithm();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Denius MD5 API listening on 0.0.0.0:${PORT}`);
  });

  await syncOnce();

  console.log(
    `Source polling interval: ${POLL_INTERVAL_MS}ms; Chain Analysis Engine; nguồn: history.list (dự phòng data.nextSession)`
  );

  setInterval(syncOnce, POLL_INTERVAL_MS).unref();
}

main().catch(error => {
  console.error('Không thể khởi động server:', error);
  process.exit(1);
});

process.on('SIGTERM', async () => {
  try {
    if (pgPool) await pgPool.end();
  } finally {
    process.exit(0);
  }
});

process.on('SIGINT', async () => {
  try {
    if (pgPool) await pgPool.end();
  } finally {
    process.exit(0);
  }
});
