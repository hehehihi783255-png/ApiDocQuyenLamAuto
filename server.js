
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const SOURCE_API = process.env.SOURCE_API || 'https://get-md5-lc79.onrender.com/';
const POLL_INTERVAL_MS = Math.max(2000, Number(process.env.POLL_INTERVAL_MS || 2000));
const MAX_HISTORY = Math.max(100, Number(process.env.MAX_HISTORY || 5000));
// HTML đọc ~100 phiên gần nhất từ API; server dùng đúng cửa sổ đó cho AI.
// Cùng API lịch sử mà file HTML dùng cho bảng LC79 MD5 (trả về { list: [...] }).
const HISTORY_API = process.env.HISTORY_API || 'https://wtxmd52.tele68.com/v1/txmd5/sessions';
const HISTORY_WINDOW = Math.max(30, Number(process.env.HISTORY_WINDOW || 100));
const ADMIN = '@DENIUS09';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const ALGORITHM_VERSION = 6;

// =========================================================================
// THUẬT TOÁN: 14 BỘ NÃO + HỘI ĐỒNG AI — chép nguyên văn từ file HTML
// (expertHouseMind, computeEntropy, eval14Brains, deliberateAiCouncil)
// Đầu vào: mảng phiên { id, dices, point, label } sắp xếp tăng dần theo id.
// =========================================================================

function expertHouseMind(sessions) {
  const n = sessions.length;
  if (n < 4) return { score: 0, note: 'Cân bằng' };
  const last = sessions[n - 1];
  const dir = last.label === 'T' ? 1 : -1;

  let streak = 1;
  for (let i = n - 2; i >= 0 && sessions[i].label === last.label; i--) streak++;

  let breaks = 0, rides = 0, run = 1;
  for (let i = 1; i < n; i++) {
    if (sessions[i].label === sessions[i - 1].label) { run++; if (run >= 3) rides++; }
    else { if (run >= 2) breaks++; run = 1; }
  }
  const breakRatio = (breaks + 1) / (breaks + rides + 2);

  let squeeze = 0;
  for (let i = Math.max(0, n - 6); i < n; i++) {
    if (sessions[i].point === 10 || sessions[i].point === 11) squeeze++;
  }

  if (streak >= 4) return { score: -dir * (0.65 + breakRatio * 0.32), note: 'Nhà Cái Bẻ Bệt' };
  if (streak === 3) return { score: breakRatio > 0.52 ? -dir * 0.72 : dir * 0.60, note: breakRatio > 0.52 ? 'Nhà Cái Bẻ Cầu' : 'Nhà Cái Thả Bệt' };
  if (squeeze >= 3) return { score: -dir * 0.62, note: 'Nhà Cái Ép 10–11' };

  const pingPong = n >= 4 &&
    sessions[n - 1].label !== sessions[n - 2].label &&
    sessions[n - 2].label !== sessions[n - 3].label &&
    sessions[n - 3].label !== sessions[n - 4].label;
  if (pingPong) return { score: dir * 0.66, note: 'Nhà Cái Gãy 1-1' };

  return { score: last.point >= 15 ? 0.42 : (last.point <= 6 ? -0.42 : dir * 0.28), note: last.point >= 15 || last.point <= 6 ? 'Nhà Cái Đẩy Sóng' : 'Nhà Cái Điều Tiết' };
}

function computeEntropy(labels) {
  const recent = labels.slice(-12);
  const tCount = recent.filter((x) => x === 'T').length;
  const pT = tCount / recent.length;
  const pX = 1 - pT;
  if (pT === 0 || pX === 0) return 0;
  return -(pT * Math.log2(pT) + pX * Math.log2(pX));
}

function eval14Brains(sessions) {
  const n = sessions.length;
  const labels = sessions.map((s) => s.label);
  const points = sessions.map((s) => s.point);
  const last = sessions[n - 1];
  const last1 = labels[n - 1];
  const dir = last1 === 'T' ? 1 : -1;

  // 1. House Mind
  const house = expertHouseMind(sessions);

  // 2. FOMO Contrarian (crowd over-betting after 2-5 streak)
  let streak = 1;
  for (let i = n - 2; i >= 0 && labels[i] === last1; i--) streak++;
  const fomoContrarian = streak >= 3 ? -dir * Math.min(0.85, 0.35 + (streak - 2) * 0.16) : dir * 0.18;

  // 3. Point Squeeze 9-12 Resistance
  const inSqueeze = last.point >= 9 && last.point <= 12;
  const prevDir = n >= 2 ? (labels[n - 2] === 'T' ? 1 : -1) : dir;
  const squeezeBrain = inSqueeze ? -prevDir * 0.48 : (last.point >= 15 ? 0.45 : (last.point <= 6 ? -0.45 : 0));

  // 4. Quantum Sequence (2..6 window)
  let qT = 0, qX = 0;
  for (let w = 2; w <= Math.min(6, n - 2); w++) {
    const pat = labels.slice(n - w).join('');
    for (let i = 0; i < n - w; i++) {
      if (labels.slice(i, i + w).join('') === pat) {
        const weight = w * w * (1 + (i / n) * 2.5);
        if (labels[i + w] === 'T') qT += weight; else qX += weight;
      }
    }
  }
  const quantum = (qT + qX) ? (qT - qX) / (qT + qX) : 0;

  // 5. Markov Multi-Order (O1..O4)
  const orderScores = [];
  for (let ord = 1; ord <= Math.min(4, n - 2); ord++) {
    const key = labels.slice(n - ord).join('');
    let tC = 0.5, xC = 0.5;
    for (let i = 0; i < n - ord; i++) {
      if (labels.slice(i, i + ord).join('') === key) {
        if (labels[i + ord] === 'T') tC++; else xC++;
      }
    }
    orderScores.push((tC - xC) / (tC + xC));
  }
  const markov = orderScores.reduce((a, b) => a + b, 0) / orderScores.length;

  // 6. Harmonic Rhythm (1-1, 2-2, 1-2, 3-1)
  let rhythm = 0;
  if (n >= 4) {
    const a = labels[n - 4], b = labels[n - 3], c = labels[n - 2], e = labels[n - 1];
    if (a !== b && b !== c && c !== e) rhythm = e === 'T' ? -0.84 : 0.84;
    else if (a === b && b !== c && c === e) rhythm = e === 'T' ? -0.78 : 0.78;
    else if (b !== c && c === e) rhythm = e === 'T' ? 0.45 : -0.45;
    else if (a === b && b === c && c !== e) rhythm = e === 'T' ? 0.52 : -0.52;
  }

  // 7. Survival Hazard (Empirical Run-Length Break Rate)
  let reachK = 0, breakK = 0, rLen = 1;
  for (let i = 1; i < n - 1; i++) {
    if (labels[i] === labels[i - 1]) rLen++;
    else { if (rLen >= streak) { reachK++; if (rLen === streak) breakK++; } rLen = 1; }
  }
  const hazard = reachK >= 3 ? (breakK / reachK) : (streak >= 4 ? 0.65 : 0.44);
  const survival = Math.max(-0.95, Math.min(0.95, (0.5 - hazard) * 2.1)) * dir;

  // 8. KNN 3D Point Analog
  let knnScore = 0;
  if (n >= 8) {
    const c0 = points[n - 1], c1 = points[n - 2], c2 = points[n - 3];
    const cands = [];
    for (let i = 3; i < n - 1; i++) {
      const dist = Math.hypot(points[i] - c0, points[i - 1] - c1, points[i - 2] - c2);
      cands.push({ dist, next: labels[i + 1] === 'T' ? 1 : -1 });
    }
    cands.sort((a, b) => a.dist - b.dist);
    let num = 0, den = 0;
    for (const nb of cands.slice(0, 5)) {
      const w = 1 / (nb.dist + 0.5);
      num += w * nb.next;
      den += w;
    }
    knnScore = den ? num / den : 0;
  }

  // 9. Dice Variance & Extreme Momentum
  const avg6 = points.slice(-6).reduce((a, b) => a + b, 0) / Math.min(6, n);
  const pointPress = Math.max(-1, Math.min(1, (avg6 - 10.5) / 2.6));
  const d = last.dices || [3, 3, 4];
  const isPair = d[0] === d[1] || d[1] === d[2] || d[0] === d[2];
  const diceVar = pointPress * 0.65 + (isPair ? -dir * 0.48 : (last.point % 2 === 0 ? 0.18 : -0.18)) * 0.35;

  // 10. EMA3/EMA12 & RSI-7 Wave
  const vals = labels.map((l) => l === 'T' ? 1 : -1);
  let e3 = vals[0], e12 = vals[0];
  for (let i = 1; i < n; i++) { e3 = vals[i] * 0.5 + e3 * 0.5; e12 = vals[i] * 0.15 + e12 * 0.85; }
  let gains = 0, losses = 0;
  for (let i = Math.max(1, n - 7); i < n; i++) {
    const df = points[i] - points[i - 1];
    if (df > 0) gains += df; else losses -= df;
  }
  const rsi7 = (gains + losses === 0) ? 50 : 100 - (100 / (1 + gains / Math.max(0.001, losses)));
  const emaRsi = Math.max(-1, Math.min(1, (e3 - e12) * 0.8 + ((50 - rsi7) / 35) * 0.4));

  // 11. Autocorrelation Regime (Lag-1)
  let same1 = 0, tot1 = 0;
  for (let i = Math.max(1, n - 16); i < n; i++) {
    tot1++;
    if (labels[i] === labels[i - 1]) same1++;
  }
  const autoRegime = Math.max(-1, Math.min(1, ((tot1 ? same1 / tot1 : 0.5) - 0.5) * 3.2)) * dir;

  // 12. Shannon Entropy Equilibrium
  const entropy = computeEntropy(labels);
  const t24 = labels.slice(-24).filter((x) => x === 'T').length / Math.min(24, n);
  const entropyBrain = entropy > 0.96 ? (0.5 - t24) * 1.45 : (t24 - 0.5) * 0.75;

  // 13. Deterministic Quasi-Monte Carlo Conditional Probability
  const pTransition = 0.5 + 0.35 * markov + 0.25 * quantum + 0.20 * survival;
  const monteCarlo = Math.max(-1, Math.min(1, (pTransition - 0.5) * 2.2));

  // 14. Devil's Advocate / False-Breakout Auditor
  const recentFlips = labels.slice(-6).reduce((acc, cur, idx, arr) => idx > 0 && cur !== arr[idx - 1] ? acc + 1 : acc, 0);
  const prov = (house.score * 0.25 + quantum * 0.2 + markov * 0.2 + knnScore * 0.15 + autoRegime * 0.2);
  const devilScore = recentFlips >= 4 ? -(prov >= 0 ? 1 : -1) * 0.38 : prov * 0.65;

  return {
    houseNote: house.note,
    list: [
      { name: '1. Não Nhà Cái (Tâm Lý)', score: house.score, baseW: 0.14 },
      { name: '2. Ngược Đám Đông FOMO', score: fomoContrarian, baseW: 0.08 },
      { name: '3. Kháng Cự Điểm 9–12', score: squeezeBrain, baseW: 0.07 },
      { name: '4. Quantum Chuỗi 2–6', score: quantum, baseW: 0.10 },
      { name: '5. Markov Đa Bậc O1–O4', score: markov, baseW: 0.09 },
      { name: '6. Nhịp Cầu Harmonic', score: rhythm, baseW: 0.07 },
      { name: '7. Tử Suất Dây Bệt', score: survival, baseW: 0.08 },
      { name: '8. KNN Không Gian Điểm 3D', score: knnScore, baseW: 0.08 },
      { name: '9. Động Lượng Xúc Xắc', score: diceVar, baseW: 0.06 },
      { name: '10. Sóng EMA & RSI-7', score: emaRsi, baseW: 0.05 },
      { name: '11. Tự Tương Quan Regime', score: autoRegime, baseW: 0.06 },
      { name: '12. Lọc Nhiễu Entropy', score: entropyBrain, baseW: 0.04 },
      { name: '13. Monte Carlo Điều Kiện', score: monteCarlo, baseW: 0.04 },
      { name: '14. Phản Biện Rủi Ro AI', score: devilScore, baseW: 0.04 }
    ]
  };
}

function deliberateAiCouncil(sessions) {
  const n = sessions.length;
  if (n < 3) return null;

  // Walk-Forward Calibration over last 24 live sessions of this table
  const evalStart = Math.max(4, n - 24);
  const hitSums = new Array(14).fill(0.5);
  const weightTotals = new Array(14).fill(1);
  for (let t = evalStart; t < n; t++) {
    const recency = Math.exp(-0.10 * (n - 1 - t));
    const sub = eval14Brains(sessions.slice(0, t));
    const actualTai = sessions[t].label === 'T';
    sub.list.forEach((m, idx) => {
      const predTai = m.score >= 0;
      hitSums[idx] += recency * (predTai === actualTai ? 1 : 0);
      weightTotals[idx] += recency;
    });
  }

  const current = eval14Brains(sessions);
  let logOdds = 0, trustSum = 0;
  const enriched = current.list.map((m, idx) => {
    const hitRate = hitSums[idx] / weightTotals[idx];
    const regimeTrust = m.baseW * (0.3 + 2.1 * hitRate * hitRate);
    const p = Math.min(0.92, Math.max(0.08, 0.5 + m.score * 0.38));
    logOdds += regimeTrust * Math.log(p / (1 - p));
    trustSum += regimeTrust;
    return { name: m.name, score: m.score, hitRate: Math.round(hitRate * 100) };
  });

  const fusedScore = Math.tanh((logOdds / Math.max(0.001, trustSum)) * 1.2);
  const isTai = fusedScore >= 0;
  let agree = 0;
  for (const m of enriched) {
    if ((m.score >= 0) === isTai) agree++;
  }

  let finalScore = fusedScore;
  let statusTag = `Đồng thuận ${agree}/14`;
  if (agree < 8) {
    finalScore = fusedScore * 0.60 + current.list[0].score * 0.40;
    statusTag = `Hội chẩn sâu • ${current.houseNote}`;
  } else if (agree >= 11) {
    statusTag = `Chốt chắc ${agree}/14 • ${current.houseNote}`;
  }

  const finalTai = finalScore >= 0;
  const strength = Math.min(1, Math.abs(finalScore) * 1.75);
  const confidence = Math.min(97, Math.max(69, Math.round(66 + strength * 21 + (agree / 14) * 10)));

  return {
    outcome: finalTai ? 'TÀI' : 'XỈU',
    isTai: finalTai,
    confidence,
    councilTag: statusTag,
    models: enriched
  };
}

// =========================================================================
// ĐỌC LỊCH SỬ — chép nguyên văn normalizeLc79 + luồng pollTable của HTML
// =========================================================================

function normalizeLc79(json) {
  const list = Array.isArray(json) ? json : (json && (json.list || json.data || json.sessions)) || [];
  const parsed = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = Number(item.id ?? item.sessionId ?? item.phien);
    const dices = Array.isArray(item.dices) ? item.dices.map(Number) : (Array.isArray(item.dice) ? item.dice.map(Number) : [0, 0, 0]);
    const point = Number(item.point ?? item.total ?? (dices[0] + dices[1] + dices[2]));
    const rawRes = String(item.resultTruyenThong ?? item.result ?? '').toUpperCase();
    const label = (rawRes.includes('TAI') || point >= 11) ? 'T' : 'X';
    if (!Number.isNaN(id)) parsed.push({ id, dices, point, label });
  }
  parsed.sort((a, b) => a.id - b.id);
  return parsed;
}

async function fetchWithTimeout(u, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const resp = await fetch(u, {
      signal: ctrl.signal,
      cache: 'no-store',
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' }
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    return await resp.json();
  } catch (_) {
    clearTimeout(timer);
    return null;
  }
}

// Giống pollTable của HTML: thử link gốc, rồi 2 proxy dự phòng.
async function fetchHistoryList() {
  const url = HISTORY_API;
  const candidates = [
    url,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    `https://corsproxy.io/?${encodeURIComponent(url)}`
  ];

  for (const cand of candidates) {
    const data = await fetchWithTimeout(cand, 3200);
    if (data) {
      const norm = normalizeLc79(data);
      if (norm.length) {
        return norm;
      }
    }
  }

  return null;
}

let liveHistory = null;

// =========================================================================
// CHẤM KẾT QUẢ TỪ API GỐC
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

function emptyStore() {
  return {
    observations: [],
    predictions: [],
    sessionHistory: [],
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

function isValidHistoryItem(item) {
  return (
    item &&
    Number.isSafeInteger(Number(item.id)) &&
    Array.isArray(item.dices) &&
    item.dices.length === 3 &&
    Number.isFinite(Number(item.point)) &&
    (item.label === 'T' || item.label === 'X')
  );
}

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
    sessionHistory: Array.isArray(incoming.sessionHistory)
      ? incoming.sessionHistory.filter(isValidHistoryItem)
      : [],
    algorithmVersion: Number(incoming.algorithmVersion || 0),
    lastSourceSession: incoming.lastSourceSession ?? incoming.lastSession ?? null
  };

  // Trạng thái đếm thua / đảo cầu của thuật toán cũ không còn dùng.
  delete normalized.state;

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

  if (pgPool) {
    await pgPool.query(
      'INSERT INTO denius_md5_store (id, payload, updated_at) VALUES (1, $1::jsonb, now()) ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()',
      [JSON.stringify(store)]
    );
  } else {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

    const tempFile = `${DATA_FILE}.tmp`;

    fs.writeFileSync(tempFile, JSON.stringify(store, null, 2));
    fs.renameSync(tempFile, DATA_FILE);
  }
}

function trimHistory() {
  store.observations = store.observations.slice(-MAX_HISTORY);
  store.predictions = store.predictions.slice(-MAX_HISTORY);
  store.sessionHistory = store.sessionHistory.slice(-MAX_HISTORY);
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
        : `${item.confidence}%`,
    KetQua: actual,
    ADMIN
  };
}

// =========================================================================
// LỊCH SỬ PHIÊN (đầu vào của AI) — định dạng giống normalizeLc79 của HTML
// =========================================================================

function recordSessionHistory(outcome) {
  const exists = store.sessionHistory.some(
    item => Number(item.id) === outcome.sessionId
  );

  if (exists) {
    return false;
  }

  store.sessionHistory.push({
    id: outcome.sessionId,
    dices: outcome.dice,
    point: outcome.total,
    label: outcome.result
  });

  store.sessionHistory.sort((a, b) => Number(a.id) - Number(b.id));
  return true;
}

function getAnalysisSessions(targetId) {
  // Ưu tiên danh sách đầy đủ từ API lịch sử (giống HTML); không có thì dùng lịch sử đã gom.
  const source = liveHistory && liveHistory.length
    ? liveHistory
    : store.sessionHistory.slice(-HISTORY_WINDOW);

  return source.filter(item => Number(item.id) < targetId);
}

function addObservation(session) {
  const id = Number(session?.id);
  const rawMd5 = String(session?.md5Game || '').trim().toLowerCase();
  const md5 = /^[a-f0-9]{32}$/.test(rawMd5) ? rawMd5 : null;

  if (!Number.isSafeInteger(id)) {
    throw new Error('Phiên mục tiêu thiếu id hợp lệ');
  }

  const existing = store.observations.find(
    item => Number(item.sessionId) === id
  );

  if (existing) {
    if (
      md5 &&
      existing.md5 &&
      String(existing.md5).toLowerCase() !== md5
    ) {
      throw new Error(
        `SESSION_MD5_CONFLICT: phiên ${id} đã lưu MD5 khác với API gốc`
      );
    }

    return false;
  }

  const sessions = getAnalysisSessions(id);
  const council = deliberateAiCouncil(sessions);
  const createdAt = new Date().toISOString();

  // Hội đồng AI cần tối thiểu 3 phiên đã có kết quả (giống HTML: n < 3 → không dự đoán).
  if (!council) {
    const note = `Chưa đủ dữ liệu: ${sessions.length}/3 phiên`;

    store.observations.push({
      sessionId: id,
      md5,
      skipped: true,
      prediction: null,
      confidence: null,
      historySize: sessions.length,
      status: 'pending',
      outcome: null,
      createdAt,
      note
    });

    store.predictions.push({
      sessionId: id,
      prediction: null,
      confidence: null,
      skipped: true,
      status: 'pending',
      note,
      createdAt,
      md5
    });

    trimHistory();
    return true;
  }

  const prediction = council.isTai ? 'T' : 'X';

  store.observations.push({
    sessionId: id,
    md5,
    skipped: false,
    prediction,
    confidence: council.confidence,
    councilTag: council.councilTag,
    historySize: sessions.length,
    models: council.models,
    status: 'pending',
    outcome: null,
    createdAt,
    note: council.councilTag
  });

  store.predictions.push({
    sessionId: id,
    prediction,
    confidence: council.confidence,
    skipped: false,
    status: 'pending',
    note: council.councilTag,
    createdAt,
    md5
  });

  trimHistory();
  return true;
}

function settleOutcome(outcome) {
  const id = outcome.sessionId;

  const observation = store.observations.find(
    item => Number(item.sessionId) === id
  );

  if (!observation || observation.status !== 'pending') {
    return false;
  }

  observation.status = 'settled';
  observation.outcome = outcome.result;
  observation.dice = outcome.dice;
  observation.total = outcome.total;
  observation.settledAt = new Date().toISOString();

  const record = store.predictions.find(
    item => Number(item.sessionId) === id
  );

  if (record) {
    record.status = 'settled';
    record.outcome = outcome.result;
    record.dice = outcome.dice;
    record.total = outcome.total;
    record.settledAt = observation.settledAt;
  }

  return true;
}

// Đường dự phòng: chốt kết quả từ previousSession/currentSession của API gốc.
function settleSession(session) {
  const id = Number(session?.id);
  const outcome = parseOutcome(session);

  if (
    !Number.isSafeInteger(id) ||
    !outcome ||
    outcome.sessionId !== id
  ) {
    return false;
  }

  recordSessionHistory(outcome);
  return settleOutcome(outcome);
}

// Đường chính: chốt kết quả từ danh sách lịch sử (giống HTML).
function settleFromHistoryList(list) {
  const byId = new Map(list.map(item => [Number(item.id), item]));

  for (const observation of store.observations) {
    if (observation.status !== 'pending') {
      continue;
    }

    const item = byId.get(Number(observation.sessionId));

    if (item) {
      settleOutcome({
        sessionId: Number(item.id),
        dice: item.dices,
        total: item.point,
        result: item.label
      });
    }
  }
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
    let target;
    let sourceField;

    // Đường chính — y hệt HTML: lấy danh sách phiên, phiên cần dự đoán = phiên cuối + 1.
    const list = await fetchHistoryList();

    if (list) {
      const byId = new Map(
        store.sessionHistory.map(item => [Number(item.id), item])
      );

      for (const item of list) {
        byId.set(Number(item.id), item);
      }

      liveHistory = [...byId.values()].sort(
        (a, b) => Number(a.id) - Number(b.id)
      );

      store.sessionHistory = liveHistory.slice(-MAX_HISTORY);
      settleFromHistoryList(liveHistory);

      const lastSession = list[list.length - 1];
      target = { id: Number(lastSession.id) + 1, md5Game: null };
      sourceField = 'history.list';
    } else {
      // Dự phòng: API gốc (nextSession = currentSession + 1).
      liveHistory = null;

      const data = await fetchSource();

      settleSession(data.previousSession);
      settleSession(data.currentSession);

      target = data.nextSession;
      sourceField = 'data.nextSession';
    }

    const targetId = Number(target.id);

    const priorId = store.lastSourceSession == null
      ? null
      : Number(store.lastSourceSession);

    if (Number.isSafeInteger(priorId) && targetId < priorId) {
      throw new Error(
        `SOURCE_STALE: nguồn trả phiên ${targetId} nhỏ hơn phiên đã xử lý ${priorId}`
      );
    }

    const inserted = addObservation(target);

    const gap =
      Number.isSafeInteger(priorId) && targetId > priorId + 1
        ? {
            from: priorId + 1,
            to: targetId - 1,
            count: targetId - priorId - 1
          }
        : null;

    store.lastSourceSession = targetId;

    store.lastTargetSession = {
      id: targetId,
      md5Game: target.md5Game
        ? String(target.md5Game).toLowerCase()
        : null,
      sourceField
    };

    store.lastSyncAt = new Date().toISOString();

    store.lastSyncWarning = gap
      ? `Phát hiện bỏ lỡ ${gap.count} phiên (${gap.from}-${gap.to}); các phiên đó không được dự đoán trước nên không có để đối chiếu.`
      : null;

    await persistStore();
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

// Chuyển từ thuật toán cũ: nạp lịch sử từ các phiên đã chốt, giữ nguyên các dự đoán đã công bố.
async function migrateAlgorithmV6() {
  if (Number(store.algorithmVersion || 0) >= ALGORITHM_VERSION) {
    return;
  }

  for (const observation of store.observations) {
    if (
      observation.status === 'settled' &&
      Array.isArray(observation.dice) &&
      observation.dice.length === 3 &&
      (observation.outcome === 'T' || observation.outcome === 'X') &&
      Number.isSafeInteger(Number(observation.sessionId))
    ) {
      recordSessionHistory({
        sessionId: Number(observation.sessionId),
        dice: observation.dice.map(Number),
        total: Number(observation.total),
        result: observation.outcome
      });
    }
  }

  delete store.state;
  store.algorithmVersion = ALGORITHM_VERSION;

  trimHistory();
  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: 14 bộ não + hội đồng AI (từ file HTML). Lịch sử nạp: ${store.sessionHistory.length} phiên.`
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

  if (url.pathname === '/api/detail') {
    const id = Number(url.searchParams.get('phien'));

    const item = store.observations.find(
      entry => Number(entry.sessionId) === id
    );

    if (!item) {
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
      '/api/detail?phien=ID'
    ]
  });
});

async function main() {
  await initStorage();
  await migrateAlgorithmV6();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Denius MD5 API listening on 0.0.0.0:${PORT}`);
  });

  await syncOnce();

  console.log(
    `Source polling interval: ${POLL_INTERVAL_MS}ms; target: history.list (dự phòng data.nextSession)`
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
