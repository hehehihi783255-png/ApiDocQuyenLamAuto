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
const ALGORITHM_VERSION = 17;
const MAX_SESSIONS = 200;
// Độ tin cậy < 60% thì KHÔNG dự đoán; đúng 73% cũng KHÔNG dự đoán; còn lại dự đoán bình thường.
const SKIP_BELOW_CONFIDENCE = 60;
const SKIP_EXACT_CONFIDENCE = 73;
// Quy tắc đảo: sai 2 tay liên tiếp (dự đoán bình thường) -> từ tay thứ 3 đảo ngược dự đoán,
// giữ đảo cho tới khi một tay ĐẢO bị sai, rồi quay lại dự đoán bình thường.
const REVERSE_AFTER_LOSSES = 2;

let dirty = false;

// =========================================================================
// VẬT LÝ XÚC XẮC (SOVEREIGN v9.0, SKILL 4: 3-Dice Physics & Mean-Reversion).
// ema / evalDicePhysics / clamp / toLabel / công thức conf chép NGUYÊN VĂN từ file HTML.
// Mọi thuật toán khác (Kho Cầu, Bẻ Cầu, Markov, Tiền Cầu, APEX...) đã bỏ hoàn toàn.
// =========================================================================
    const PHYSICS_CORE = (() => {
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const toLabel = (c) => (c === 'T' ? 'Tài' : 'Xỉu');

      function ema(arr, span) {
        if (!arr.length) return 10.5;
        const k = 2 / (span + 1);
        let val = arr[0];
        for (let i = 1; i < arr.length; i++) val = arr[i] * k + val * (1 - k);
        return val;
      }

      // SKILL 4: 3-Dice Physics & Mean-Reversion
      function evalDicePhysics(sessions) {
        const n = sessions.length;
        if (n < 4) return { score: 0, note: 'Thiếu dữ liệu xúc xắc' };
        const last = sessions[n - 1];
        const sums = sessions.map(s => s.sum);
        const ema3 = ema(sums.slice(-10), 3);
        const ema10 = ema(sums.slice(-20), 10);

        if (Array.isArray(last.dice) && last.dice.length === 3 && last.dice[0] === last.dice[1] && last.dice[1] === last.dice[2]) {
          return { score: last.result === 'Tài' ? -0.82 : 0.82, note: `Nổ bão ${last.dice.join('-')} → Hồi ngược` };
        }
        const t10 = sessions.slice(-10).filter(s => s.result === 'Tài').length;
        const skew = (5 - t10) / 5;
        const emaBias = clamp((10.5 - ema3) / 4.0 + (ema10 - ema3) * 0.14, -0.75, 0.75);
        const score = clamp(emaBias * 0.58 + skew * 0.42, -0.88, 0.88);
        return { score, note: `EMA3 ${ema3.toFixed(1)}đ • Lệch 10P: ${t10}T-${10 - t10}X` };
      }

      // corePredict của HTML — chỉ còn kỹ năng Vật Lý Xúc Xắc (net = điểm vật lý, trọng số 1.0).
      // Công thức predChar / agree / conf chép nguyên văn từ HTML.
      function corePredict(sessions) {
        const phy = evalDicePhysics(sessions);
        const net = phy.score;

        const predChar = net >= 0 ? 'T' : 'X';
        const predLabel = toLabel(predChar);
        const skills = [
          { name: 'Vật Lý Xúc Xắc', score: phy.score, note: phy.note }
        ];
        const agree = skills.filter(s => Math.abs(s.score) >= 0.14 && ((s.score >= 0) === (net >= 0))).length;
        const conf = Math.round(clamp(54 + Math.abs(net) * 44 + (agree >= 3 ? 5 : 0), 54, 92));

        return { predLabel, conf, net, agree, skills };
      }

      // Bỏ qua phiên (isSkip) khi conf < skipBelow hoặc conf đúng bằng skipExact.
      function analyze(sessions, skipBelow, skipExact) {
        const cur = corePredict(sessions);
        const isSkip = cur.conf < skipBelow || cur.conf === skipExact;
        const probTaiPct = cur.predLabel === 'Tài' ? cur.conf : 100 - cur.conf;
        const probXiuPct = 100 - probTaiPct;

        let gate = { label: `ĐỒNG THUẬN ${cur.agree}/1 KỸ NĂNG`, skip: false };
        if (isSkip) gate = { label: 'CHỜ CẦU ĐẸP (BỎ QUA)', skip: true };
        else if (cur.conf >= 78) gate = { label: 'TAY CHUẨN VIP', skip: false };
        else if (cur.conf < 68) gate = { label: 'THAM KHẢO', skip: false };

        const topNote = cur.skills[0].note;
        const bridgeLabel = isSkip ? 'CHỜ CẦU ĐẸP' : topNote.toUpperCase();
        const reason = isSkip
          ? `Độ tin cậy ${cur.conf}% ${cur.conf < skipBelow ? `dưới ${skipBelow}%` : `đúng ${skipExact}%`} → không dự đoán. Tạm đứng ngoài — ${topNote}.`
          : `${topNote} → Chốt ${cur.predLabel} (${cur.conf}%).`;

        const skillCards = cur.skills.map(s => ({
          title: s.name,
          status: Math.abs(s.score) < 0.1 ? 'Chờ' : (s.score >= 0 ? 'Tài' : 'Xỉu'),
          conf: Math.round(50 + Math.abs(s.score) * 44),
          note: s.note,
          active: Math.abs(s.score) >= 0.22
        }));

        return {
          prediction: cur.predLabel,
          confidence: cur.conf,
          probTaiPct,
          probXiuPct,
          tierName: `${cur.agree}/1 Kỹ năng`,
          bridgeLabel,
          gate,
          isSkip,
          reason,
          skillCards
        };
      }

      // runWalkForward của HTML — chép nguyên cấu trúc, chỉ đổi điều kiện bỏ qua theo %.
      function runWalkForward(sessions, skipBelow, skipExact) {
        if (sessions.length < 10) return { total: 0, wins: 0, rate: 0, maxLoss: 0, skipped: 0 };
        let wins = 0, total = 0, skipped = 0, curLoss = 0, maxLoss = 0;
        const startIdx = Math.min(6, Math.floor(sessions.length / 2));
        for (let i = startIdx; i < sessions.length; i++) {
          const pred = analyze(sessions.slice(0, i), skipBelow, skipExact);
          if (pred.isSkip) { skipped++; continue; }
          total++;
          if (pred.prediction === sessions[i].result) {
            wins++;
            curLoss = 0;
          } else {
            curLoss++;
            if (curLoss > maxLoss) maxLoss = curLoss;
          }
        }
        return { total, wins, rate: total > 0 ? (wins / total) * 100 : 0, maxLoss, skipped };
      }

      return { analyze, runWalkForward };
    })();

    function normalizeDataset(raw) {
      let arr = [];
      if (Array.isArray(raw)) arr = raw;
      else if (raw && typeof raw === 'object') {
        if (Array.isArray(raw.list)) arr = raw.list;
        else if (Array.isArray(raw.data)) arr = raw.data;
        else if (Array.isArray(raw.sessions)) arr = raw.sessions;
        else if (Array.isArray(raw.items)) arr = raw.items;
        else if (raw.phien || raw.id || raw.sessionId) arr = [raw];
      }

      const parsed = [];
      for (let i = 0; i < arr.length; i++) {
        const item = arr[i];
        if (!item || typeof item !== 'object') continue;
        const id = Number(item.phien ?? item.id ?? item.sessionId ?? item.SessionId ?? item.issue ?? (i + 1));
        let dice = item.dices || item.xucXac || item.dice || null;
        if (!Array.isArray(dice) && (item.d1 || item.Dice1 || item.firstDice)) {
          dice = [
            Number(item.d1 ?? item.Dice1 ?? item.firstDice),
            Number(item.d2 ?? item.Dice2 ?? item.secondDice),
            Number(item.d3 ?? item.Dice3 ?? item.thirdDice)
          ];
        }
        if (Array.isArray(dice)) dice = dice.slice(0, 3).map(Number);
        let sum = Number(item.point ?? item.sum ?? item.total ?? item.DiceSum ?? (Array.isArray(dice) ? dice.reduce((a, b) => a + b, 0) : 0));
        let resRaw = String(item.resultTruyenThong ?? item.result ?? item.ketQua ?? item.KetQua ?? item.tx ?? '');
        let result = '';
        if (/tài|tai|^t$/i.test(resRaw)) result = 'Tài';
        else if (/xỉu|xiu|^x$/i.test(resRaw)) result = 'Xỉu';
        else if (sum >= 11) result = 'Tài';
        else if (sum >= 3 && sum <= 10) result = 'Xỉu';
        if (!result) continue;
        if (!sum || sum < 3) sum = result === 'Tài' ? 12 : 9;
        parsed.push({
          id: Number.isFinite(id) ? id : i + 1,
          dice: Array.isArray(dice) && dice.length === 3 ? dice : null,
          sum,
          result
        });
      }
      if (parsed.length >= 2 && parsed[0].id > parsed[parsed.length - 1].id) parsed.reverse();
      return parsed;
    }

// =========================================================================
// ĐỌC LỊCH SỬ — giống fetchLiveData của HTML: gọi link gốc (5 giây), cần >= 3 phiên sau normalizeDataset.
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
    const normalized = normalizeDataset(await res.json());
    if (normalized.length < 3) throw new Error('Invalid');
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
    lastBacktest: null,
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
    lastBacktest: value.lastBacktest && typeof value.lastBacktest === 'object'
      ? value.lastBacktest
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

// Đảo ngược dự đoán (giữ nguyên độ tin cậy của tín hiệu gốc).
function applyReverse(analysis) {
  const reversedPrediction = analysis.prediction === 'Tài' ? 'Xỉu' : 'Tài';

  return {
    ...analysis,
    prediction: reversedPrediction,
    probTaiPct: analysis.probXiuPct,
    probXiuPct: analysis.probTaiPct,
    reversed: true,
    bridgeLabel: `ĐẢO · ${analysis.bridgeLabel}`,
    reason: `[ĐẢO NGƯỢC] Sai ${REVERSE_AFTER_LOSSES} tay liên tiếp → đảo ${analysis.prediction} thành ${reversedPrediction}. (${analysis.reason})`
  };
}

// =========================================================================
// processNewSessions của HTML — cùng thứ tự: chốt phiên chờ (ghi lịch sử đối soát),
// phân tích bằng Vật Lý Xúc Xắc, rồi tạo dự đoán cho phiên kế tiếp.
// =========================================================================
function processNewSessions(sessionsIn) {
  if (!sessionsIn || !sessionsIn.length) return null;

  const hyp = store.hyp;
  const sessions = sessionsIn.slice(-120);
  const latest = sessions[sessions.length - 1];
  const pending = hyp.pending;

  // Settle pending prediction if latest session matches or is newer
  if (pending && latest.id >= pending.targetId) {
    const settled = sessions.find(s => s.id === pending.targetId) || latest;
    const win = settled.result === pending.prediction;
    const hist = hyp.history;

    // Phiên bỏ qua (dưới 60% hoặc đúng 73%): không tính thắng/thua.
    if (!pending.skipped && !hist.some(h => h.phien === pending.targetId)) {
      hist.unshift({
        phien: pending.targetId,
        prediction: pending.prediction,
        confidence: pending.confidence,
        bridge: pending.bridge,
        actual: settled.result,
        win,
        reversed: Boolean(pending.reversed)
      });
      if (hist.length > 100) hist.length = 100;

      if (pending.reversed) {
        // Tay đảo bị sai -> quay lại dự đoán bình thường. Tay đảo đúng -> tiếp tục đảo.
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
    hyp.pending = null;
    dirty = true;
  }

  const nextId = latest.id + 1;
  let analysis = null;

  if (!hyp.pending || hyp.pending.targetId !== nextId) {
    analysis = PHYSICS_CORE.analyze(sessions, SKIP_BELOW_CONFIDENCE, SKIP_EXACT_CONFIDENCE);
    hyp.lastBacktest = PHYSICS_CORE.runWalkForward(sessions, SKIP_BELOW_CONFIDENCE, SKIP_EXACT_CONFIDENCE);

    if (analysis.isSkip) {
      // Dưới 60% hoặc đúng 73% -> không dự đoán, không tính thắng/thua.
      hyp.pending = {
        targetId: nextId,
        prediction: null,
        confidence: null,
        skipped: true,
        bridge: 'CHỜ CẦU ĐẸP'
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        skipped: true,
        prediction: null,
        confidence: null,
        reason: `${analysis.reason} Tín hiệu gốc: ${analysis.prediction}.`
      };
      addObservation(hyp.pending, hyp.lastAnalysis);
    } else {
      if (hyp.reverseMode) {
        analysis = applyReverse(analysis);
      }

      hyp.pending = {
        targetId: nextId,
        prediction: analysis.prediction,
        confidence: analysis.confidence,
        bridge: analysis.bridgeLabel,
        reversed: Boolean(analysis.reversed)
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        prediction: analysis.prediction,
        confidence: analysis.confidence,
        probTaiPct: analysis.probTaiPct,
        probXiuPct: analysis.probXiuPct,
        tierName: analysis.tierName,
        bridge: analysis.bridgeLabel,
        gate: analysis.gate.label,
        reversed: Boolean(analysis.reversed),
        reason: analysis.reason,
        skills: analysis.skillCards.map(t => ({
          title: t.title,
          status: t.status,
          conf: t.conf,
          note: t.note,
          active: t.active
        }))
      };
      addObservation(hyp.pending, analysis);
    }
    dirty = true;
  }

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

  // Vật Lý Xúc Xắc bắt đầu lại từ đầu: cất lịch sử cũ sang `legacy` (không hiển thị), xóa dữ liệu của máy cũ.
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
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: Vật Lý Xúc Xắc (SOVEREIGN v9.0). Dữ liệu cũ cất ở mục legacy.`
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
      thuat_toan: 'Vật Lý Xúc Xắc (SOVEREIGN v9.0)',
      vung_du_doan: `Không dự đoán khi độ tin cậy dưới ${SKIP_BELOW_CONFIDENCE}% hoặc đúng ${SKIP_EXACT_CONFIDENCE}%; còn lại dự đoán bình thường`,
      tong: hist.length,
      dung: wins,
      sai: losses,
      ty_le: hist.length ? `${((wins / hist.length) * 100).toFixed(1)}%` : '0.0%',
      chuoi_thua_hien_tai: getLossStreak(),
      che_do_hien_tai: store.hyp.reverseMode ? 'ĐẢO NGƯỢC' : 'BÌNH THƯỜNG',
      quy_tac_dao: `Sai ${REVERSE_AFTER_LOSSES} tay liên tiếp → từ tay kế tiếp đảo ngược cho tới khi một tay đảo bị sai, rồi dự đoán bình thường lại`,
      backtest_walk_forward: store.hyp.lastBacktest
        ? {
            tong: store.hyp.lastBacktest.total,
            dung: store.hyp.lastBacktest.wins,
            ty_le: `${Number(store.hyp.lastBacktest.rate).toFixed(1)}%`,
            chuoi_thua_max: store.hyp.lastBacktest.maxLoss,
            bo_qua: store.hyp.lastBacktest.skipped
          }
        : null,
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
    `Source polling interval: ${POLL_INTERVAL_MS}ms; Vật Lý Xúc Xắc v9.0; nguồn: history.list (dự phòng data.nextSession)`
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
