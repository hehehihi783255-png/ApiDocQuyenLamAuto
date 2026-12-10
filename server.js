
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const SOURCE_API = process.env.SOURCE_API || 'https://get-md5-lc79.onrender.com/';
const POLL_INTERVAL_MS = Math.max(2000, Number(process.env.POLL_INTERVAL_MS || 2000));
const MAX_HISTORY = Math.max(100, Number(process.env.MAX_HISTORY || 5000));
const ADMIN = '@DENIUS09';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');

// Bốn thuật toán được chép đúng theo file HTML người dùng cung cấp.
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31];
const WEIGHTS = [1.3, 1.2, 1.0, 1.0]; // Giữ để đối chiếu đúng thông số HTML.

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function popcount32(n) {
  let x = n >>> 0;
  let count = 0;

  while (x) {
    x &= x - 1;
    count++;
  }

  return count;
}

function sigXorPopcount(hex) {
  const b0 = parseInt(hex.slice(0, 8), 16) >>> 0;
  const b1 = parseInt(hex.slice(8, 16), 16) >>> 0;
  const b2 = parseInt(hex.slice(16, 24), 16) >>> 0;
  const b3 = parseInt(hex.slice(24, 32), 16) >>> 0;

  const xorAll = (b0 ^ b1 ^ b2 ^ b3) >>> 0;
  const ones = popcount32(xorAll);
  const score = clamp((ones - 16) / 6, -1, 1);

  return {
    score,
    pick: score >= 0 ? 'T' : 'X',
    sub: `XOR=0x${xorAll.toString(16).padStart(8, '0')} · bit 1=${ones}/32`
  };
}

function sigHalfDiff(hex) {
  const vals = [...hex].map(ch => parseInt(ch, 16));
  const sumFirst = vals.slice(0, 16).reduce((a, b) => a + b, 0);
  const sumSecond = vals.slice(16).reduce((a, b) => a + b, 0);
  const diff = sumSecond - sumFirst;
  const score = clamp(diff / 45, -1, 1);

  return {
    score,
    pick: score >= 0 ? 'T' : 'X',
    sub: `Đầu=${sumFirst} · Cuối=${sumSecond} · Hiệu=${diff >= 0 ? '+' : ''}${diff}`
  };
}

function sigStepVolatility(hex) {
  const vals = [...hex].map(ch => parseInt(ch, 16));
  let signedDelta = 0;
  let absSwing = 0;

  for (let i = 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    signedDelta += d;
    absSwing += Math.abs(d);
  }

  const raw = (signedDelta * 0.65 + (absSwing - 170) * 0.35) / 55;
  const score = clamp(raw, -1, 1);

  return {
    score,
    pick: score >= 0 ? 'T' : 'X',
    sub: `Δ tổng=${signedDelta >= 0 ? '+' : ''}${signedDelta} · Dao động=${absSwing}`
  };
}

function sigPrimes(hex) {
  const vals = PRIMES.map(index => parseInt(hex[index], 16));
  const sum = vals.reduce((a, b) => a + b, 0);
  const diff = sum - 82.5;
  const score = clamp(diff / 24, -1, 1);

  return {
    score,
    pick: score >= 0 ? 'T' : 'X',
    sub: `Tổng 11 vị trí nguyên tố=${sum} (mốc chuẩn 82.5)`
  };
}

function runEngines(hex) {
  if (!/^[a-f0-9]{32}$/i.test(String(hex))) {
    throw new Error('MD5 phải có đúng 32 ký tự hex');
  }

  const list = [
    sigXorPopcount(hex),
    sigHalfDiff(hex),
    sigStepVolatility(hex),
    sigPrimes(hex)
  ];

  const picks = list.map(signal => signal.pick);
  const unanimous = picks.every(pick => pick === picks[0]);

  // Bình thường lấy E2; chỉ khi cả 4 đồng thuận mới lấy kết quả chung.
  const prediction = unanimous ? picks[0] : picks[1];
  const agree = picks.filter(pick => pick === prediction).length;

  // Chỉ số hiển thị dựa trên độ mạnh tín hiệu, không phải xác suất thắng đã kiểm chứng.
  const confidenceSource = unanimous
    ? list.reduce((sum, signal) => sum + Math.abs(signal.score), 0) / list.length
    : Math.abs(list[1].score);

  const confidence = 80 + Math.round(clamp(confidenceSource, 0, 1) * 11);

  return {
    list,
    picks,
    prediction,
    unanimous,
    agree,
    confidence,
    confidenceSource,
    rawPick: prediction,
    probT: prediction === 'T' ? confidence : 100 - confidence,
    probX: prediction === 'X' ? confidence : 100 - confidence,
    passedGate: true
  };
}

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
    result: total >= 11 ? 'T' : 'X'
  };
}

function emptyStore() {
  return {
    observations: [],
    predictions: [],
    state: {
      skipStreak: 0,
      consecutiveLosses: 0,
      counterMode: false
    },
    algorithmVersion: 5,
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

  return {
    ...base,
    ...incoming,
    observations: Array.isArray(incoming.observations)
      ? incoming.observations
      : [],
    predictions,
    state: {
      skipStreak: Number(incoming.state?.skipStreak || 0),
      consecutiveLosses: Math.max(
        0,
        Number(incoming.state?.consecutiveLosses || 0)
      ),
      counterMode: Boolean(incoming.state?.counterMode)
    },
    algorithmVersion: Number(incoming.algorithmVersion || 0),
    lastSourceSession: incoming.lastSourceSession ?? incoming.lastSession ?? null
  };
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

function addObservation(session) {
  const id = Number(session?.id);
  const md5 = String(session?.md5Game || '').trim().toLowerCase();

  if (!Number.isSafeInteger(id) || !/^[a-f0-9]{32}$/.test(md5)) {
    throw new Error('data.nextSession thiếu id hoặc md5Game không hợp lệ');
  }

  const existing = store.observations.find(
    item => Number(item.sessionId) === id
  );

  if (existing) {
    if (String(existing.md5).toLowerCase() !== md5) {
      throw new Error(
        `SESSION_MD5_CONFLICT: phiên ${id} đã lưu MD5 khác với API gốc`
      );
    }

    return false;
  }

  const result = runEngines(md5);
  const rawPick = result.prediction;

  // Chỉ dùng chế độ nội bộ đã được bật sau 3 lần thua liên tiếp.
  const counterModeAtPrediction = Boolean(store.state.counterMode);

  const prediction = counterModeAtPrediction
    ? (rawPick === 'T' ? 'X' : 'T')
    : rawPick;

  const confidence = result.confidence;

  const note = result.unanimous
    ? `Đồng thuận 4/4: ${rawPick}`
    : `Lấy E2: ${rawPick}; đồng thuận ${result.agree}/4`;

  const observation = {
    sessionId: id,
    md5,
    rawPick,
    engineRawPick: rawPick,
    skipped: false,
    prediction,
    counterModeAtPrediction,
    counterApplied: counterModeAtPrediction,
    confidence,
    confidenceSource: Number(result.confidenceSource.toFixed(6)),
    unanimous: result.unanimous,
    agree: result.agree,
    net: Number(result.list[1].score.toFixed(6)),
    probT: Number(result.probT.toFixed(4)),
    probX: Number(result.probX.toFixed(4)),
    status: 'pending',
    outcome: null,
    createdAt: new Date().toISOString(),
    note,
    enginePicks: result.picks,
    enginePercentages: result.list.map(
      engine => Math.round(Math.abs(engine.score) * 100)
    ),
    engines: result.list.map((engine, index) => ({
      engine: `E${index + 1}`,
      score: Number(engine.score.toFixed(6)),
      pick: engine.pick,
      detail: engine.sub
    }))
  };

  store.observations.push(observation);

  store.predictions.push({
    sessionId: id,
    prediction,
    confidence,
    confidenceSource: observation.confidenceSource,
    unanimous: result.unanimous,
    skipped: false,
    counterModeAtPrediction,
    counterApplied: counterModeAtPrediction,
    status: 'pending',
    note,
    createdAt: observation.createdAt,
    net: observation.net,
    agree: observation.agree,
    md5
  });

  trimHistory();
  return true;
}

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

  // Bộ đếm nội bộ, không đưa trạng thái này ra JSON công khai.
  // Bình thường: đủ 3 lần sai liên tiếp thì bật chế độ đối diện.
  // Trong chế độ đối diện: tiếp tục cho đến khi có một dự đoán sai,
  // sau đó tắt chế độ và quay lại lựa chọn gốc.
  if (
    !observation.skipped &&
    (observation.prediction === 'T' || observation.prediction === 'X')
  ) {
    const isCorrect = observation.prediction === outcome.result;
    const usedCounterMode = Boolean(observation.counterModeAtPrediction);

    if (usedCounterMode) {
      if (!isCorrect) {
        store.state.counterMode = false;
        store.state.consecutiveLosses = 0;
      }
      // Nếu đúng trong chế độ này, tiếp tục duy trì chế độ.
    } else if (isCorrect) {
      store.state.consecutiveLosses = 0;
    } else {
      store.state.consecutiveLosses = Math.max(
        0,
        Number(store.state.consecutiveLosses || 0)
      ) + 1;

      if (store.state.consecutiveLosses >= 3) {
        store.state.counterMode = true;
      }
    }
  }

  return true;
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
    const data = await fetchSource();

    // previousSession/currentSession chỉ dùng để chốt kết quả đã phân tích.
    settleSession(data.previousSession);
    settleSession(data.currentSession);

    // MD5 mục tiêu mới luôn lấy từ data.nextSession.
    const target = data.nextSession;
    const targetId = Number(target.id);

    const priorId = store.lastSourceSession == null
      ? null
      : Number(store.lastSourceSession);

    if (Number.isSafeInteger(priorId) && targetId < priorId) {
      throw new Error(
        `SOURCE_STALE: API gốc trả phiên ${targetId} nhỏ hơn phiên đã xử lý ${priorId}`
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
      md5Game: String(target.md5Game).toLowerCase(),
      sourceField: 'data.nextSession'
    };

    store.lastSyncAt = new Date().toISOString();

    store.lastSyncWarning = gap
      ? `Phát hiện bỏ lỡ ${gap.count} phiên (${gap.from}-${gap.to}); API gốc hiện không còn cung cấp MD5 mục tiêu của các phiên đó để phân tích hồi tố an toàn.`
      : null;

    await persistStore();
    lastSyncError = null;

    return {
      ok: true,
      analyzedSession: targetId,
      sourceField: 'data.nextSession',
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

async function migrateAlgorithmV5() {
  if (Number(store.algorithmVersion || 0) >= 5) {
    return;
  }

  const observations = [...store.observations]
    .sort((a, b) => Number(a.sessionId) - Number(b.sessionId));

  const byId = new Map(
    store.predictions.map(item => [Number(item.sessionId), item])
  );

  for (const observation of observations) {
    if (!/^[a-f0-9]{32}$/i.test(String(observation.md5 || ''))) {
      continue;
    }

    const result = runEngines(String(observation.md5).toLowerCase());
    const prediction = result.prediction;
    const confidence = result.confidence;

    observation.rawPick = prediction;
    observation.engineRawPick = prediction;
    observation.skipped = false;
    observation.prediction = prediction;
    observation.flipApplied = false;
    observation.confidence = confidence;
    observation.confidenceSource = Number(
      result.confidenceSource.toFixed(6)
    );
    observation.unanimous = result.unanimous;
    observation.net = Number(result.list[1].score.toFixed(6));
    observation.probT = Number(result.probT.toFixed(4));
    observation.probX = Number(result.probX.toFixed(4));
    observation.agree = result.agree;
    observation.enginePicks = result.picks;

    observation.enginePercentages = result.list.map(
      engine => Math.round(Math.abs(engine.score) * 100)
    );

    observation.engines = result.list.map((engine, index) => ({
      engine: `E${index + 1}`,
      score: Number(engine.score.toFixed(6)),
      pick: engine.pick,
      detail: engine.sub
    }));

    observation.note = result.unanimous
      ? `Đồng thuận 4/4: ${prediction}`
      : `Lấy E2: ${prediction}; đồng thuận ${result.agree}/4`;

    let record = byId.get(Number(observation.sessionId));

    if (!record) {
      record = {
        sessionId: Number(observation.sessionId),
        createdAt: observation.createdAt
      };

      store.predictions.push(record);
      byId.set(Number(observation.sessionId), record);
    }

    record.prediction = prediction;
    record.confidence = confidence;
    record.confidenceSource = observation.confidenceSource;
    record.unanimous = result.unanimous;
    record.skipped = false;
    record.flipApplied = false;
    record.status = observation.status === 'settled'
      ? 'settled'
      : 'pending';
    record.outcome = observation.outcome || record.outcome || null;
    record.note = observation.note;
    record.net = observation.net;
    record.agree = observation.agree;

    delete record.correct;
    delete record.virtualCorrect;
    delete record.actual;
    delete record.result;
  }

  store.state = {
    skipStreak: 0,
    consecutiveLosses: 0,
    counterMode: false
  };

  store.algorithmVersion = 5;

  trimHistory();
  await persistStore();

  console.log(
    'Đã cập nhật thuật toán v5: mặc định E2, đồng thuận 4/4 dùng kết quả chung.'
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
      '/api/detail?phien=ID',
      '/api/sync'
    ]
  });
});

async function main() {
  await initStorage();
  await migrateAlgorithmV5();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Denius MD5 API listening on 0.0.0.0:${PORT}`);
  });

  await syncOnce();

  console.log(
    `Source polling interval: ${POLL_INTERVAL_MS}ms; target field: data.nextSession`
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
