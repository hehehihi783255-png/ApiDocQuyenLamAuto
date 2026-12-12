'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const SOURCE_API = process.env.SOURCE_API || 'https://get-md5-lc79.onrender.com/';
const POLL_INTERVAL_MS = Math.max(2000, Number(process.env.POLL_INTERVAL_MS || 2000));
const MAX_HISTORY = Math.max(100, Number(process.env.MAX_HISTORY || 5000));
// Cùng API lịch sử mà file HTML TXMD5 VIP AI PRO MAX dùng (trả về { list: [...], typeStat }).
const HISTORY_API = process.env.HISTORY_API || 'https://wtxmd52.tele68.com/v1/txmd5/sessions';
const PROXY_URLS = [
  HISTORY_API,
  `https://api.allorigins.win/raw?url=${encodeURIComponent(HISTORY_API)}`,
  `https://corsproxy.io/?${encodeURIComponent(HISTORY_API)}`
];
const ADMIN = '@DENIUS09';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const ALGORITHM_VERSION = 8;
const MAX_SESSIONS = 200;
// Luật bẻ cầu: gãy 2 tay liên tiếp thì bỏ qua 2 phiên kế tiếp, xong dự đoán lại từ đầu.
const SKIP_AFTER_LOSSES = 2;
const SKIP_SESSIONS = 2;

let dirty = false;

// =========================================================================
// THUẬT TOÁN TXMD5 VIP AI PRO MAX — chép nguyên văn từ file HTML
// (computeExpertSignals, predictAdaptive). Kết quả được BẺ NGƯỢC ở addObservation.
// =========================================================================
// =========================================================================
// 8-MODEL ADAPTIVE WALK-FORWARD META-LEARNER + ANTI-TRAP MATRIX
// =========================================================================
function computeExpertSignals(sessions, typeStat) {
  const n = sessions.length;
  const seq = sessions.map(s => (s.resultTruyenThong === 'TAI' ? 1 : -1)); // +1 TAI, -1 XIU
  const pts = sessions.map(s => Number(s.point) || 10.5);
  const latest = sessions[n - 1];
  const strSeq = seq.map(v => (v === 1 ? 'T' : 'X')).join('');

  // Streak length
  let streakLen = 1;
  for (let i = n - 2; i >= 0; i--) {
    if (seq[i] === seq[n - 1]) streakLen++;
    else break;
  }

  // 1. Empirical Streak Survival Model
  let sameCount = 0, flipCount = 0;
  for (let i = streakLen; i < n; i++) {
    let match = true;
    for (let k = 1; k <= streakLen; k++) {
      if (seq[i - k] !== seq[n - 1]) { match = false; break; }
    }
    if (match) {
      if (seq[i] === seq[n - 1]) sameCount++;
      else flipCount++;
    }
  }
  let m1 = 0;
  if (sameCount + flipCount >= 2) {
    m1 = seq[n - 1] * ((sameCount - flipCount) / (sameCount + flipCount));
  } else {
    m1 = streakLen >= 4 ? -seq[n - 1] * 0.65 : seq[n - 1] * 0.45;
  }

  // 2. Rhythm & Cycle Detector (1-1, 2-2, 1-2, 2-1, 1-3, 3-1)
  let m2 = 0;
  let patternLabel = 'Cầu Phức Hợp';
  const s4 = strSeq.slice(-4);
  const s6 = strSeq.slice(-6);
  if (streakLen >= 3) {
    patternLabel = `Cầu Bệt ${seq[n - 1] === 1 ? 'Tài' : 'Xỉu'} (${streakLen})`;
    m2 = m1 >= 0 ? seq[n - 1] * 0.78 : -seq[n - 1] * 0.72;
  } else if (s4 === 'TXTX' || s4 === 'XTXT') {
    patternLabel = 'Cầu 1-1 Đảo';
    m2 = -seq[n - 1] * 0.85;
  } else if (s6 === 'TTXXTT' || s6 === 'XXTTXX') {
    patternLabel = 'Cầu 2-2 Chuẩn';
    m2 = -seq[n - 1] * 0.82;
  } else if (s4 === 'TTXX' || s4 === 'XXTT') {
    patternLabel = 'Cầu Đôi 2-2';
    m2 = seq[n - 1] * 0.68;
  } else if (s6 === 'TXXTXX' || s6 === 'XTTXTT') {
    patternLabel = 'Cầu 1-2';
    m2 = -seq[n - 1] * 0.76;
  } else if (s6 === 'TTXTTX' || s6 === 'XXTXXT') {
    patternLabel = 'Cầu 2-1';
    m2 = seq[n - 1] * 0.74;
  } else if (s4 === 'TTTX' || s4 === 'XXXT') {
    patternLabel = 'Cầu 3-1';
    m2 = -seq[n - 1] * 0.55;
  }

  // 3. Multi-Order Markov Chain (Orders 1..4)
  let m3Sum = 0, m3W = 0;
  for (const ord of [1, 2, 3, 4]) {
    if (n <= ord) continue;
    const key = strSeq.slice(-ord);
    let tW = 0, xW = 0;
    for (let i = 0; i < n - ord; i++) {
      if (strSeq.slice(i, i + ord) === key) {
        const w = Math.exp(-0.02 * (n - 1 - i));
        if (seq[i + ord] === 1) tW += w;
        else xW += w;
      }
    }
    if (tW + xW > 0) {
      m3Sum += ((tW - xW) / (tW + xW)) * ord;
      m3W += ord;
    }
  }
  const m3 = m3W > 0 ? m3Sum / m3W : 0;

  // 4. KNN Pattern + Point Trajectory Matcher (Window = 4)
  let m4 = 0;
  if (n >= 10) {
    const wLen = 4;
    const targetSeq = seq.slice(-wLen);
    const targetPts = pts.slice(-wLen);
    const matches = [];
    for (let i = wLen; i < n; i++) {
      let dist = 0;
      for (let k = 0; k < wLen; k++) {
        if (seq[i - wLen + k] !== targetSeq[k]) dist += 2.5;
        dist += Math.abs(pts[i - wLen + k] - targetPts[k]) * 0.22;
      }
      matches.push({ dist, next: seq[i] });
    }
    matches.sort((a, b) => a.dist - b.dist);
    const topK = matches.slice(0, 5);
    let wSum = 0, valSum = 0;
    for (const item of topK) {
      const w = 1 / (0.2 + item.dist);
      valSum += w * item.next;
      wSum += w;
    }
    if (wSum > 0) m4 = valSum / wSum;
  }

  // 5. Point EMA Momentum (EMA-3 vs EMA-8 vs EMA-15)
  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const ema3 = avg(pts.slice(-3));
  const ema8 = avg(pts.slice(-8));
  const ema15 = avg(pts.slice(-15));
  let m5 = Math.tanh((ema3 - ema8) * 0.45 + (ema8 - ema15) * 0.35);

  // 6. Dice Parity & Extreme Bounce (Soi Hột)
  let m6 = 0;
  const dices = Array.isArray(latest.dices) ? latest.dices : [3, 3, 3];
  const isTriple = dices.length === 3 && dices[0] === dices[1] && dices[1] === dices[2];
  const isDouble = dices.length === 3 && (dices[0] === dices[1] || dices[1] === dices[2] || dices[0] === dices[2]);
  if (latest.point >= 16) m6 = -0.65;
  else if (latest.point <= 5) m6 = 0.65;
  else if (isDouble) m6 = -seq[n - 1] * 0.35;
  else m6 = (10.5 - latest.point) * 0.08;

  // 7. Rolling Balance / Mean Reversion
  let m7 = 0;
  if (typeStat && (typeStat.TAI + typeStat.XIU) > 0) {
    const ratio = typeStat.TAI / (typeStat.TAI + typeStat.XIU);
    m7 = Math.tanh((0.5 - ratio) * 4.0);
  } else {
    const taiRate = seq.filter(v => v === 1).length / n;
    m7 = Math.tanh((0.5 - taiRate) * 4.0);
  }

  // 8. Anti-Trap Smart Filter (Lọc bẫy nhà cái)
  let trapRisk = 0;
  let antiTrapNote = 'Chống bẫy: An toàn';
  let antiTrapLevel = 'safe'; // safe | warn | danger
  const isBorderline = latest.point === 10 || latest.point === 11;

  if (isTriple) {
    trapRisk = 0.45;
    antiTrapLevel = 'danger';
    antiTrapNote = 'Bẫy Bão: Vừa nổ bộ 3, cảnh giác đảo chiều';
  } else if (isBorderline && streakLen >= 3) {
    trapRisk = 0.30;
    antiTrapLevel = 'warn';
    antiTrapNote = 'Chống bẫy: Điểm sát nút 10-11, lọc nhiễu';
  } else if (streakLen >= 5) {
    trapRisk = 0.25;
    antiTrapLevel = 'warn';
    antiTrapNote = 'Chống bẫy: Bệt dài, giảm rủi ro theo đám đông';
  }

  return {
    experts: [m1, m2, m3, m4, m5, m6, m7],
    patternLabel,
    antiTrapNote,
    antiTrapLevel,
    trapRisk
  };
}

function predictAdaptive(sessions, typeStat) {
  const n = sessions.length;
  if (n < 6) {
    return {
      pred: 'XIU',
      confidence: 55.0,
      patternLabel: 'Chờ thêm dữ liệu',
      antiTrapNote: 'Chống bẫy: An toàn',
      antiTrapLevel: 'safe'
    };
  }

  // Meta-learner: evaluate each expert's accuracy over the last 14 sessions
  const expertWeights = [1, 1, 1, 1, 1, 1, 1];
  const evalWindow = Math.min(14, n - 6);
  for (let i = n - evalWindow; i < n; i++) {
    const sub = sessions.slice(0, i);
    const actualSign = sessions[i].resultTruyenThong === 'TAI' ? 1 : -1;
    const { experts } = computeExpertSignals(sub, typeStat);
    const recency = 0.6 + 0.8 * ((i - (n - evalWindow)) / evalWindow);
    for (let e = 0; e < experts.length; e++) {
      if (Math.abs(experts[e]) > 0.08) {
        const correct = (experts[e] >= 0 ? 1 : -1) === actualSign;
        expertWeights[e] += correct ? 0.35 * recency : -0.18 * recency;
        expertWeights[e] = Math.max(0.25, Math.min(3.0, expertWeights[e]));
      }
    }
  }

  const current = computeExpertSignals(sessions, typeStat);
  let weightedSum = 0;
  let totalW = 0;
  for (let e = 0; e < current.experts.length; e++) {
    weightedSum += current.experts[e] * expertWeights[e];
    totalW += expertWeights[e];
  }

  const netSignal = totalW > 0 ? weightedSum / totalW : 0;
  const probTai = 1 / (1 + Math.exp(-netSignal * 3.1));
  const pred = probTai >= 0.5 ? 'TAI' : 'XIU';
  const rawConf = (pred === 'TAI' ? probTai : 1 - probTai) * 100;
  const finalConf = Math.min(94.8, Math.max(56.4, rawConf - current.trapRisk * 7));

  return {
    pred,
    confidence: Number(finalConf.toFixed(1)),
    patternLabel: current.patternLabel,
    antiTrapNote: current.antiTrapNote,
    antiTrapLevel: current.antiTrapLevel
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
    skip: { lossStreak: 0, skipRemaining: 0 },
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
    typeStat: incoming.typeStat && typeof incoming.typeStat === 'object'
      ? incoming.typeStat
      : null,
    skip: {
      lossStreak: Math.max(0, Number(incoming.skip?.lossStreak) || 0),
      skipRemaining: Math.max(0, Number(incoming.skip?.skipRemaining) || 0)
    },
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
        : `${item.confidence}%`,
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

function setSkipped(observation, note) {
  observation.skipped = true;
  observation.prediction = null;
  observation.confidence = null;
  observation.note = note;

  const record = store.predictions.find(
    item => Number(item.sessionId) === Number(observation.sessionId)
  );

  if (record) {
    record.skipped = true;
    record.prediction = null;
    record.confidence = null;
    record.note = note;
  }
}

const SKIP_NOTE = `Bỏ qua phiên: gãy ${SKIP_AFTER_LOSSES} tay liên tiếp`;

// Đã có lệnh bỏ qua mà còn phiên chờ chưa chốt (đường dự phòng) thì chuyển nó thành bỏ qua.
function applySkipToPending(afterId) {
  const skip = store.skip;

  for (const observation of store.observations) {
    if (skip.skipRemaining <= 0) break;

    if (
      Number(observation.sessionId) > afterId &&
      observation.status === 'pending' &&
      !observation.skipped &&
      observation.algo === ALGORITHM_VERSION
    ) {
      setSkipped(observation, SKIP_NOTE);
      skip.skipRemaining -= 1;
      dirty = true;
    }
  }
}

// Cập nhật chuỗi gãy sau mỗi phiên đã chốt (chỉ tính phiên có dự đoán thật, không tính phiên bỏ qua).
function registerResult(win, sessionId) {
  const skip = store.skip;

  if (win) {
    skip.lossStreak = 0;
  } else {
    skip.lossStreak += 1;

    if (skip.lossStreak >= SKIP_AFTER_LOSSES) {
      skip.lossStreak = 0;
      skip.skipRemaining = SKIP_SESSIONS;
    }
  }

  dirty = true;
  applySkipToPending(sessionId);
}

function addObservation(target, sessions, typeStat) {
  const id = Number(target?.id);

  if (!Number.isSafeInteger(id)) {
    throw new Error('Phiên mục tiêu thiếu id hợp lệ');
  }

  if (store.observations.some(item => Number(item.sessionId) === id)) {
    return false;
  }

  const createdAt = new Date().toISOString();
  const skip = store.skip;
  let skipped = false;
  let note = null;
  let analysis = null;

  if (skip.skipRemaining > 0) {
    skipped = true;
    note = SKIP_NOTE;
    skip.skipRemaining -= 1;
  } else if (sessions.length < 6) {
    // predictAdaptive của HTML chỉ trả giá trị tạm khi dưới 6 phiên; chưa đủ dữ liệu thì bỏ qua.
    skipped = true;
    note = `Chưa đủ dữ liệu: ${sessions.length}/6 phiên`;
  } else {
    analysis = predictAdaptive(sessions, typeStat);
  }

  if (skipped) {
    store.observations.push({
      sessionId: id,
      md5: null,
      skipped: true,
      prediction: null,
      confidence: null,
      status: 'pending',
      outcome: null,
      algo: ALGORITHM_VERSION,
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
      md5: null
    });
  } else {
    const rawPick = toPick(analysis.pred);
    // BẺ NGƯỢC kết quả của thuật toán.
    const prediction = rawPick === 'T' ? 'X' : 'T';
    const confidence = Math.round(analysis.confidence);

    store.observations.push({
      sessionId: id,
      md5: null,
      skipped: false,
      prediction,
      rawPrediction: rawPick,
      inverted: true,
      confidence,
      pattern: analysis.patternLabel,
      antiTrap: analysis.antiTrapNote,
      antiTrapLevel: analysis.antiTrapLevel,
      status: 'pending',
      outcome: null,
      algo: ALGORITHM_VERSION,
      createdAt,
      note: analysis.patternLabel
    });

    store.predictions.push({
      sessionId: id,
      prediction,
      confidence,
      skipped: false,
      status: 'pending',
      note: analysis.patternLabel,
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

  if (
    observation.algo === ALGORITHM_VERSION &&
    !observation.skipped &&
    (observation.prediction === 'T' || observation.prediction === 'X')
  ) {
    registerResult(observation.prediction === outcome.result, id);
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

    const targetId = Number(sessions[sessions.length - 1].id) + 1;

    const priorId = store.lastSourceSession == null
      ? null
      : Number(store.lastSourceSession);

    if (Number.isSafeInteger(priorId) && targetId < priorId) {
      throw new Error(
        `SOURCE_STALE: nguồn trả phiên ${targetId} nhỏ hơn phiên đã xử lý ${priorId}`
      );
    }

    const inserted = addObservation({ id: targetId }, sessions, typeStat);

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
async function migrateAlgorithmV8() {
  if (Number(store.algorithmVersion || 0) >= ALGORITHM_VERSION) {
    return;
  }

  delete store.bank;
  delete store.sessionHistory;
  delete store.state;

  store.observations = store.observations.filter(item => item.status !== 'pending');
  store.predictions = store.predictions.filter(item => item.status !== 'pending');
  store.lastSourceSession = null;
  store.skip = { lossStreak: 0, skipRemaining: 0 };
  store.algorithmVersion = ALGORITHM_VERSION;

  trimHistory();
  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: TXMD5 VIP AI PRO MAX, bẻ ngược dự đoán, gãy ${SKIP_AFTER_LOSSES} tay thì bỏ ${SKIP_SESSIONS} phiên.`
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
    const graded = store.observations.filter(
      item =>
        item.algo === ALGORITHM_VERSION &&
        !item.skipped &&
        item.status === 'settled' &&
        (item.prediction === 'T' || item.prediction === 'X')
    );

    const wins = graded.filter(item => item.prediction === item.outcome).length;
    const losses = graded.length - wins;
    const latest = store.observations[store.observations.length - 1];

    return sendJson(res, 200, {
      success: true,
      thuat_toan: 'TXMD5 VIP AI PRO MAX (bẻ ngược)',
      tong_da_chot: graded.length,
      dung: wins,
      sai: losses,
      ty_le: graded.length ? `${((wins / graded.length) * 100).toFixed(1)}%` : '0%',
      chuoi_gay_hien_tai: store.skip.lossStreak,
      phien_bo_qua_con_lai: store.skip.skipRemaining,
      so_phien_luu: store.sessions.length,
      phien_cuoi: store.sessions.length
        ? store.sessions[store.sessions.length - 1].id
        : null,
      nhan_dinh_hien_tai: latest
        ? {
            Phien: latest.sessionId,
            Bo_qua: Boolean(latest.skipped),
            Cau: latest.pattern || null,
            Chong_bay: latest.antiTrap || null,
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
      '/api/detail?phien=ID',
      '/api/stats'
    ]
  });
});

async function main() {
  await initStorage();
  await migrateAlgorithmV8();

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
