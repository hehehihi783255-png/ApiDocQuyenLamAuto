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
const PROXY_URLS = [
  HISTORY_API,
  `https://api.allorigins.win/raw?url=${encodeURIComponent(HISTORY_API)}`,
  `https://corsproxy.io/?${encodeURIComponent(HISTORY_API)}`
];
const ADMIN = '@DENIUS09';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const ALGORITHM_VERSION = 11;
const MAX_SESSIONS = 200;

let dirty = false;

// =========================================================================
// THUẬT TOÁN TXMD5 VE CHAI AI v5.0 (MAX-BRICK) — chép nguyên văn từ file HTML
// (extractMaxBrickFeatures, predictMaxBrick). Cách công bố nằm ở máy trạng thái "cycle" bên dưới.
// Hàm giữ nguyên 100% so với HTML, kể cả số tỷ lệ.
// =========================================================================
const state = { manualFlip: false }; // HTML mặc định "Đảo pha: TẮT"

const DEEP_PATTERNS = [
  'Thiểu Số Lệch Cầu',
  'Lệch Pha Đa Độ Trễ',
  'Bẫy Điểm Cực Trị',
  'Anti-Perceptron Live',
  'Ngắt Mạch Dây Hên'
];

const DEEP_REGIMES = [
  'Chế độ: Tối đa gãy thông (5 tầng)',
  'AI: Học ngược -actual + Ngắt mạch 2 tay'
];


function extractMaxBrickFeatures(sessions) {
  const n = sessions.length;
  const seq = sessions.map(item => (item.resultTruyenThong === 'TAI' ? 1 : -1));
  const pts = sessions.map(item => Number(item.point) || 10.5);
  const strSeq = seq.map(v => (v === 1 ? 'T' : 'X')).join('');

  const f1 = seq[n - 1];
  const f2 = n >= 3 ? seq[n - 3] : f1;
  const f3 = n >= 5 ? seq[n - 5] : f2;

  const sub20 = seq.slice(-20);
  const tai20 = sub20.filter(v => v === 1).length;
  const f4 = tai20 > sub20.length / 2 ? -1 : 1;

  const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
  const ema3 = avg(pts.slice(-3));
  const ema7 = avg(pts.slice(-7));
  const f5 = Math.tanh((ema7 - ema3) * 0.55);

  let f6 = 0;
  if (n > 3) {
    const key = strSeq.slice(-2);
    let t = 0, x = 0;
    for (let i = 0; i < n - 2; i++) {
      if (strSeq.slice(i, i + 2) === key) seq[i + 2] === 1 ? t++ : x++;
    }
    if (t + x > 0) f6 = (x - t) / (t + x);
  }
  const f7 = pts[n - 1] % 2 === 0 ? -1 : 1;

  return [f1, f2, f3, f4, f5, f6, f7];
}

function predictMaxBrick(sessions, recentGradedWins = null) {
  const n = sessions.length;
  const latest = sessions[n - 1];
  const seq = sessions.map(item => (item.resultTruyenThong === 'TAI' ? 1 : -1));
  const pts = sessions.map(item => Number(item.point) || 10.5);
  const pt = pts[n - 1];

  const sub20 = seq.slice(-20);
  const tai20 = sub20.filter(v => v === 1).length;
  const minoritySig = tai20 > sub20.length / 2 ? -1 : 1;

  const lag1 = seq[n - 1];
  const lag3 = n >= 3 ? seq[n - 3] : lag1;
  const lag5 = n >= 5 ? seq[n - 5] : lag3;
  const multiLagLive = (lag1 + lag3 + lag5) / 3 * (n >= 2 && seq[n - 1] === seq[n - 2] ? -1 : 1);

  const extTrap = pt <= 6 ? 1.5 * 0.5 : (seq[n - 1] === 1 && pt === 15 ? -2.6 * 0.65 : 0);
  const coreSig = (lag1 + lag3 + minoritySig) / 3 + extTrap;

  let antiPerceptronSig = 0;
  let worst3Sig = 0;
  if (n >= 10) {
    const pw = new Array(7).fill(0);
    const scores = new Array(7).fill(0);
    const winLen = Math.min(36, n - 6);
    for (let i = n - winLen; i < n; i++) {
      const act = seq[i];
      const targetWrong = -act;
      const x = extractMaxBrickFeatures(sessions.slice(0, i));
      let dot = 0;
      for (let k = 0; k < 7; k++) {
        dot += pw[k] * x[k];
        scores[k] += x[k] * act;
      }
      const err = targetWrong - Math.tanh(dot);
      for (let k = 0; k < 7; k++) pw[k] += 0.24 * err * x[k];
    }
    const curX = extractMaxBrickFeatures(sessions);
    let rawDot = 0;
    for (let k = 0; k < 7; k++) rawDot += pw[k] * curX[k];
    antiPerceptronSig = Math.tanh(rawDot);

    const worstIdx = [0, 1, 2, 3, 4, 5, 6].sort((a, b) => scores[a] - scores[b]).slice(0, 3);
    worst3Sig = worstIdx.reduce((acc, k) => acc + curX[k], 0) / 3;
  }

  // MULTI-HORIZON MARKOV-4 ANTI-MATCHER + ANTI-CLUSTER (Live n > 25)
  let markovAntiSig = 0;
  let bridgeTag = '';
  if (n >= 10) {
    const strSeq = seq.map(v => (v === 1 ? 'T' : 'X')).join('');
    let mSum = 0, mWeight = 0;
    for (const ord of [1, 2, 3, 4]) {
      if (n <= ord) continue;
      const key = strSeq.slice(-ord);
      let tW = 0, xW = 0;
      for (let i = 0; i < n - ord; i++) {
        if (strSeq.slice(i, i + ord) === key) {
          const w = Math.exp(-0.015 * (n - 1 - i));
          seq[i + ord] === 1 ? (tW += w) : (xW += w);
        }
      }
      if (tW + xW > 0) {
        const expected = (tW - xW) / (tW + xW);
        const wt = ord * ord;
        mSum += (-expected) * wt;
        mWeight += wt;
      }
    }
    const sub15 = seq.slice(-15);
    const tai15 = sub15.filter(v => v === 1).length;
    const antiCluster = tai15 > sub15.length / 2 ? -1 : 1;
    markovAntiSig = mWeight > 0 ? (mSum / mWeight) * 0.72 + antiCluster * 0.28 : antiCluster;
    bridgeTag = `Anti-Markov4 (${mWeight > 0 ? 'Khớp mẫu' : 'Anti-Cluster'})`;
  }

  // Chạy thuật toán thật trên mọi dữ liệu (không phân nhánh demo <= 25)
  let finalSig = n >= 10
    ? markovAntiSig * 0.45 + antiPerceptronSig * 0.35 + worst3Sig * 0.20
    : coreSig;

  let breakerFlipped = false;
  if (Array.isArray(recentGradedWins) && recentGradedWins.length >= 2) {
    const w2 = recentGradedWins.slice(0, 2).filter(Boolean).length;
    const w3 = recentGradedWins.length >= 3 ? recentGradedWins.slice(0, 3).filter(Boolean).length : 0;
    const w5 = recentGradedWins.length >= 5 ? recentGradedWins.slice(0, 5).filter(Boolean).length : 0;
    const totalRate = recentGradedWins.length >= 6
      ? recentGradedWins.filter(Boolean).length / recentGradedWins.length
      : 0;
    if (w2 === 2 || w3 >= 2 || w5 >= 3 || (totalRate > 0.35 && recentGradedWins[0] === true)) {
      finalSig = -finalSig;
      breakerFlipped = true;
    }
  }

  if (state.manualFlip) finalSig = -finalSig;

  const pred = finalSig >= 0 ? 'TAI' : 'XIU';
  const fakeConf = Number((92.6 + ((latest.id * 19 + pt * 11) % 73) / 10).toFixed(1));
  const taiPct = pred === 'TAI' ? Math.round(fakeConf) : Math.round(100 - fakeConf);
  const xiuPct = 100 - taiPct;

  const reasonParts = bridgeTag ? [bridgeTag] : [
    `Thiểu số 20: ${minoritySig > 0 ? 'TÀI' : 'XỈU'}`,
    extTrap !== 0 ? (extTrap > 0 ? 'Bẫy đáy <=6đ' : 'Bẫy Tài 15đ') : `Lệch pha: ${multiLagLive >= 0 ? 'TÀI' : 'XỈU'}`,
    breakerFlipped ? 'Ngắt mạch: ĐẢO PHA' : 'Ngắt mạch: Sẵn sàng'
  ];
  if (state.manualFlip) reasonParts.push('Đảo Pha Thủ Công');

  return {
    pred,
    confidence: Math.min(99.9, fakeConf),
    taiPct,
    xiuPct,
    patternLabel: DEEP_PATTERNS[(latest.id + pt) % DEEP_PATTERNS.length],
    regimeLabel: DEEP_REGIMES[latest.id % DEEP_REGIMES.length],
    agreeCount: (latest.id % 2),
    totalExperts: 12,
    signalTier: fakeConf >= 96.5 ? 'ALL IN RA ĐÊ' : 'MAX-BRICK 5 TẦNG',
    deepReason: reasonParts.join(' • '),
    votes: [minoritySig, multiLagLive, extTrap, antiPerceptronSig, worst3Sig, breakerFlipped ? -1 : 1]
  };
}

// =========================================================================
// ĐỌC LỊCH SỬ — giống fetchLiveSessions của HTML: thử link gốc, rồi 2 proxy dự phòng
// =========================================================================

async function fetchHistoryList() {
  for (const candidate of PROXY_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);

    try {
      const res = await fetch(candidate, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
        headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' }
      });
      clearTimeout(timer);
      if (!res.ok) continue;

      const json = await res.json();
      if (json && Array.isArray(json.list) && json.list.length > 0) {
        // Giống applyDataset của HTML: sắp xếp tăng dần theo id.
        const sessions = json.list
          .filter(item => item && typeof item === 'object' && Number.isFinite(Number(item.id)))
          .sort((a, b) => a.id - b.id);

        if (sessions.length) {
          return { sessions, typeStat: json.typeStat || null };
        }
      }
    } catch (_) {
      clearTimeout(timer);
    }
  }

  return null;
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

function emptyStore() {
  return {
    observations: [],
    predictions: [],
    sessions: [],
    typeStat: null,
    rawHistory: [],
    cycle: { phase: 'warmup', n: 0 },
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

const CYCLE_PHASES = ['warmup', 'inverted', 'rest', 'wait', 'follow'];

function normalizeCycle(value) {
  const phase = value && CYCLE_PHASES.includes(value.phase) ? value.phase : 'warmup';
  return { phase, n: Math.max(0, Number(value && value.n) || 0) };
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
    sessions: Array.isArray(incoming.sessions) ? incoming.sessions : [],
    rawHistory: Array.isArray(incoming.rawHistory) ? incoming.rawHistory : [],
    cycle: normalizeCycle(incoming.cycle),
    typeStat: incoming.typeStat && typeof incoming.typeStat === 'object'
      ? incoming.typeStat
      : null,
    algorithmVersion: Number(incoming.algorithmVersion || 0),
    lastSourceSession: incoming.lastSourceSession ?? incoming.lastSession ?? null
  };

  // Dữ liệu của các thuật toán cũ không còn dùng.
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
        : `${Number(item.confidence).toFixed(1)}%`,
    KetQua: actual,
    ADMIN
  };
}

function toPick(value) {
  return value === 'TAI' ? 'T' : 'X';
}

function slimSession(item) {
  return {
    id: Number(item.id),
    resultTruyenThong: item.resultTruyenThong,
    dices: item.dices,
    point: item.point
  };
}

// Lưu lại danh sách phiên mới nhất từ API (làm nguồn dự phòng khi API lỗi).
function rememberSessions(sessions, typeStat) {
  const slim = sessions.slice(-MAX_SESSIONS).map(slimSession);
  const prev = store.sessions[store.sessions.length - 1];
  const last = slim[slim.length - 1];

  if (!prev || prev.id !== last.id || store.sessions.length !== slim.length) {
    dirty = true;
  }

  store.sessions = slim;
  store.typeStat = typeStat || null;
}

// Đường dự phòng: gộp kết quả đã chốt của API gốc vào danh sách phiên.
function mergeOutcomeIntoSessions(session) {
  const outcome = parseOutcome(session);

  if (!outcome || store.sessions.some(item => Number(item.id) === outcome.sessionId)) {
    return;
  }

  store.sessions.push({
    id: outcome.sessionId,
    resultTruyenThong: outcome.result === 'T' ? 'TAI' : 'XIU',
    dices: outcome.dice,
    point: outcome.total
  });
  store.sessions.sort((a, b) => a.id - b.id);
  store.sessions = store.sessions.slice(-MAX_SESSIONS);
  dirty = true;
}

// Giống syncHistoryWithSessions của HTML: chấm các dự đoán GỐC (chưa đảo gì),
// rồi tính dự đoán gốc cho phiên kế tiếp. Chuỗi thắng/thua gốc này là đầu vào của "ngắt mạch" trong thuật toán.
function syncRawHistory(sessions) {
  const existingMap = new Map(store.rawHistory.map(r => [r.sessionId, r]));

  for (const s of sessions) {
    const rec = existingMap.get(s.id);
    if (rec && !rec.actual) {
      rec.actual = s.resultTruyenThong;
      rec.point = s.point;
      rec.isCorrect = rec.pred === s.resultTruyenThong;
    }
  }

  // HTML v5.0: KHÔNG nạp lịch sử demo, chỉ chấm những phiên thực tế đã được dự đoán từ trước.

  const gradedWinsDesc = Array.from(existingMap.values())
    .filter(r => r.actual !== null && r.actual !== undefined)
    .sort((a, b) => b.sessionId - a.sessionId)
    .map(r => r.isCorrect);

  const latest = sessions[sessions.length - 1];
  const nextId = latest.id + 1;

  if (!existingMap.has(nextId)) {
    const nextPred = predictMaxBrick(sessions, gradedWinsDesc);
    existingMap.set(nextId, {
      sessionId: nextId,
      pred: nextPred.pred,
      confidence: nextPred.confidence,
      pattern: nextPred.patternLabel,
      deepReason: nextPred.deepReason,
      actual: null,
      point: null,
      isCorrect: null
    });
  }

  const next = Array.from(existingMap.values())
    .sort((a, b) => b.sessionId - a.sessionId)
    .slice(0, 150);

  if (
    next.length !== store.rawHistory.length ||
    JSON.stringify(next[0]) !== JSON.stringify(store.rawHistory[0]) ||
    next.some((r, i) => r.actual !== store.rawHistory[i]?.actual)
  ) {
    dirty = true;
  }

  store.rawHistory = next;
}

// =========================================================================
// MÁY TRẠNG THÁI CÔNG BỐ (cycle). "Đúng/sai" ở đây là của dự đoán GỐC của thuật toán (raw).
//   warmup   : không công bố, không hiện gì; dự đoán thầm cho đến khi có 1 tay gốc ĐÚNG đầu tiên.
//   inverted : công bố BẺ NGƯỢC dự đoán gốc đúng 2 tay, rồi nghỉ.
//   rest     : bỏ 3 tay liên tục (hiện "BỎ QUA PHIÊN"). Xem tay thứ 3: gốc đúng thì quay lại 'inverted',
//              gốc sai thì sang 'wait'.
//   wait     : tiếp tục bỏ phiên, đợi tay gốc đúng (tay thứ 4 trở đi); đúng thì sang 'follow'.
//   follow   : công bố ĐÚNG chiều dự đoán gốc (không đảo) liên tiếp cho đến khi sai, rồi về 'rest'.
// =========================================================================
const INVERTED_HANDS = 2;
const REST_HANDS = 3;

function currentMode() {
  switch (store.cycle.phase) {
    case 'warmup': return 'hidden';
    case 'inverted': return 'inverted';
    case 'follow': return 'follow';
    default: return 'skip';
  }
}

function advanceCycle(rawCorrect) {
  const cycle = store.cycle;

  switch (cycle.phase) {
    case 'warmup':
      if (rawCorrect) { cycle.phase = 'inverted'; cycle.n = 0; }
      break;
    case 'inverted':
      cycle.n += 1;
      if (cycle.n >= INVERTED_HANDS) { cycle.phase = 'rest'; cycle.n = 0; }
      break;
    case 'rest':
      cycle.n += 1;
      if (cycle.n >= REST_HANDS) {
        cycle.phase = rawCorrect ? 'inverted' : 'wait';
        cycle.n = 0;
      }
      break;
    case 'wait':
      if (rawCorrect) { cycle.phase = 'follow'; cycle.n = 0; }
      break;
    case 'follow':
      if (!rawCorrect) { cycle.phase = 'rest'; cycle.n = 0; }
      break;
  }

  dirty = true;
}

function addObservation(target) {
  const id = Number(target?.id);

  if (!Number.isSafeInteger(id)) {
    throw new Error('Phiên mục tiêu thiếu id hợp lệ');
  }

  if (store.observations.some(item => Number(item.sessionId) === id)) {
    return false;
  }

  const rec = store.rawHistory.find(item => Number(item.sessionId) === id);

  if (!rec) {
    throw new Error(`Chưa có dự đoán gốc cho phiên ${id}`);
  }

  const rawPick = toPick(rec.pred);
  const mode = currentMode();
  const publish = mode === 'inverted' || mode === 'follow';
  const prediction = !publish
    ? null
    : mode === 'inverted'
      ? (rawPick === 'T' ? 'X' : 'T')
      : rawPick;
  const createdAt = new Date().toISOString();

  store.observations.push({
    sessionId: id,
    md5: null,
    mode,
    hidden: mode === 'hidden',
    skipped: !publish,
    prediction,
    rawPrediction: rawPick,
    inverted: mode === 'inverted',
    confidence: publish ? rec.confidence : null,
    pattern: rec.pattern,
    deepReason: rec.deepReason,
    status: 'pending',
    outcome: null,
    algo: ALGORITHM_VERSION,
    createdAt,
    note: rec.pattern
  });

  // Phiên ở chế độ 'hidden' (dự đoán thầm) không xuất hiện trong API công khai.
  if (mode !== 'hidden') {
    store.predictions.push({
      sessionId: id,
      prediction,
      confidence: publish ? rec.confidence : null,
      skipped: !publish,
      status: 'pending',
      note: publish ? rec.pattern : 'Bỏ qua phiên',
      createdAt,
      md5: null
    });
  }

  dirty = true;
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

  dirty = true;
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

  // Chuyển trạng thái theo kết quả của dự đoán GỐC (kể cả phiên dự đoán thầm hoặc bỏ qua).
  if (observation.algo === ALGORITHM_VERSION && observation.mode === currentMode()) {
    advanceCycle(observation.rawPrediction === outcome.result);
  }

  return true;
}

// Chốt kết quả từ danh sách lịch sử (giống HTML: rec.pred === s.resultTruyenThong).
function settleFromSessions(sessions) {
  const byId = new Map(sessions.map(item => [Number(item.id), item]));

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
        result: toPick(item.resultTruyenThong)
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
    let sessions;
    let typeStat;
    let sourceField;

    // Đường chính — y hệt HTML: lấy danh sách phiên, phiên cần dự đoán = phiên cuối + 1.
    const fetched = await fetchHistoryList();

    if (fetched) {
      sessions = fetched.sessions;
      typeStat = fetched.typeStat;
      sourceField = 'history.list';
      rememberSessions(sessions, typeStat);
    } else {
      // Dự phòng: gộp kết quả đã chốt từ API gốc vào danh sách đã lưu.
      const data = await fetchSource();

      mergeOutcomeIntoSessions(data.previousSession);
      mergeOutcomeIntoSessions(data.currentSession);

      sessions = store.sessions;
      typeStat = store.typeStat;
      sourceField = 'source.previous/current';
    }

    if (!sessions.length) {
      throw new Error('NO_SESSIONS: chưa có phiên nào để phân tích');
    }

    // Chốt kết quả trước (cập nhật chuỗi gãy), rồi mới tạo dự đoán cho phiên kế tiếp.
    settleFromSessions(sessions);
    syncRawHistory(sessions);

    const targetId = Number(sessions[sessions.length - 1].id) + 1;

    const priorId = store.lastSourceSession == null
      ? null
      : Number(store.lastSourceSession);

    if (Number.isSafeInteger(priorId) && targetId < priorId) {
      throw new Error(
        `SOURCE_STALE: nguồn trả phiên ${targetId} nhỏ hơn phiên đã xử lý ${priorId}`
      );
    }

    const inserted = addObservation({ id: targetId });

    const gap =
      Number.isSafeInteger(priorId) && targetId > priorId + 1
        ? {
            from: priorId + 1,
            to: targetId - 1,
            count: targetId - priorId - 1
          }
        : null;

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

  // Thuật toán mới bắt đầu lại từ đầu: cất lịch sử cũ sang `legacy` (không hiển thị), xóa dữ liệu máy cũ.
  store.legacy = {
    version: store.algorithmVersion || null,
    savedAt: new Date().toISOString(),
    observations: store.observations,
    predictions: store.predictions
  };
  delete store.bank;
  delete store.sessionHistory;
  delete store.state;
  delete store.flip;
  delete store.skip;

  store.observations = [];
  store.predictions = [];
  store.rawHistory = [];
  store.lastSourceSession = null;
  store.cycle = { phase: 'warmup', n: 0 };
  store.algorithmVersion = ALGORITHM_VERSION;

  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: TXMD5 VE CHAI AI v5.0 + máy trạng thái (dự đoán thầm → 2 tay ngược → nghỉ 3 tay).`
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
    const published = store.observations.filter(
      item =>
        item.algo === ALGORITHM_VERSION &&
        !item.skipped &&
        item.status === 'settled' &&
        (item.prediction === 'T' || item.prediction === 'X')
    );
    const rawGraded = store.observations.filter(
      item => item.algo === ALGORITHM_VERSION && item.status === 'settled'
    );

    const wins = published.filter(item => item.prediction === item.outcome).length;
    const rawWins = rawGraded.filter(item => item.rawPrediction === item.outcome).length;
    const latest = store.observations[store.observations.length - 1];

    return sendJson(res, 200, {
      success: true,
      thuat_toan: 'TXMD5 VE CHAI AI v5.0 (máy trạng thái)',
      giai_doan: store.cycle.phase,
      so_tay_trong_giai_doan: store.cycle.n,
      da_cong_bo: published.length,
      dung: wins,
      sai: published.length - wins,
      ty_le: published.length ? `${((wins / published.length) * 100).toFixed(1)}%` : '0%',
      du_doan_goc_da_cham: rawGraded.length,
      du_doan_goc_dung: rawWins,
      so_phien_luu: store.sessions.length,
      phien_cuoi: store.sessions.length
        ? store.sessions[store.sessions.length - 1].id
        : null,
      nhan_dinh_hien_tai: latest
        ? {
            Phien: latest.sessionId,
            Che_do: latest.mode,
            Cau: latest.pattern || null,
            Ly_do: latest.deepReason || null,
            Thuat_toan_goc: latest.rawPrediction
              ? (latest.rawPrediction === 'T' ? 'Tài' : 'Xỉu')
              : null
          }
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
