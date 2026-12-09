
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

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31];
const WEIGHTS = [1.6, 1.4, 1.2, 1.0];

function rotl32(x, n) {
  const s = n & 31;
  return ((x << s) | (x >>> (32 - s))) >>> 0;
}

function pop32(x) {
  let v = x >>> 0;
  let count = 0;
  while (v) {
    v &= v - 1;
    count++;
  }
  return count;
}

function engineArx(hex) {
  let state = 0xa5a5a5a5;

  for (let i = 0; i < 4; i++) {
    const block = parseInt(hex.slice(i * 8, i * 8 + 8), 16) >>> 0;
    state = (state + block + i * 0x9e3779b9) >>> 0;
    state = rotl32(state, 7 + i * 3);
    state = (state ^ rotl32(block, 13 - i * 2)) >>> 0;
  }

  const ones = pop32(state);

  return {
    force: Math.tanh((ones - 16) / 4.5),
    sub: `State=0x${state.toString(16).padStart(8, '0')} · bit 1=${ones}/32`
  };
}

function engineWindowImpulse(hex) {
  const digits = [...hex].map(c => parseInt(c, 16));
  let impulseSum = 0;
  let peak = 0;

  for (let i = 0; i <= digits.length - 4; i++) {
    const sum4 = digits[i] + digits[i + 1] + digits[i + 2] + digits[i + 3];
    const delta = sum4 - 30;
    impulseSum += delta;

    if (Math.abs(delta) > Math.abs(peak)) {
      peak = delta;
    }
  }

  const combined = (impulseSum / 28) + (peak / 14);

  return {
    force: Math.tanh(combined),
    sub: `Tổng lệch cửa sổ=${impulseSum >= 0 ? '+' : ''}${impulseSum} · đỉnh=${peak >= 0 ? '+' : ''}${peak}`
  };
}

function engineJumpAndSplit(hex) {
  const digits = [...hex].map(c => parseInt(c, 16));
  let jumps = 0;

  for (let i = 1; i < digits.length; i++) {
    jumps += digits[i] - digits[i - 1];
  }

  const lowFirst = digits.slice(0, 16).filter(v => v < 8).length;
  const highSecond = digits.slice(16).filter(v => v >= 8).length;
  const balance = (highSecond - lowFirst) + (jumps / 18);

  return {
    force: Math.tanh(balance / 4.2),
    sub: `Δ bước nhảy=${jumps >= 0 ? '+' : ''}${jumps} · Cao(sau)-Thấp(đầu)=${highSecond - lowFirst}`
  };
}

function enginePrimeSymmetry(hex) {
  const reversed = [...hex].reverse().join('');
  let score = 0;

  for (const index of PRIMES) {
    const a = parseInt(hex[index], 16);
    const b = parseInt(reversed[index], 16);
    score += (a + b) - 15;
  }

  const zeroBoost = ((hex.match(/0/g) || []).length - 2) * 1.4;

  return {
    force: Math.tanh((score + zeroBoost) / 14),
    sub: `Điểm đối xứng nguyên tố=${score >= 0 ? '+' : ''}${score} · bù số 0=${zeroBoost.toFixed(1)}`
  };
}

function runEngines(hex) {
  const list = [
    engineArx(hex),
    engineWindowImpulse(hex),
    engineJumpAndSplit(hex),
    enginePrimeSymmetry(hex)
  ];

  let weightedSum = 0;
  let maxWeight = 0;
  let votesT = 0;
  let votesX = 0;

  list.forEach((item, index) => {
    const weight = WEIGHTS[index];
    weightedSum += item.force * weight;
    maxWeight += weight;

    if (item.force >= 0) votesT++;
    else votesX++;
  });

  const net = weightedSum / maxWeight;
  const probT = ((net + 1) / 2) * 100;
  const probX = 100 - probT;
  const rawPick = net >= 0 ? 'T' : 'X';
  const agree = rawPick === 'T' ? votesT : votesX;

  // NO EDGE: |net| >= 0.14 và ít nhất 3/4 động cơ đồng thuận.
  const passedGate = Math.abs(net) >= 0.14 && agree >= 3;

  return {
    list,
    net,
    probT,
    probX,
    rawPick,
    agree,
    votesT,
    votesX,
    passedGate
  };
}

function calcFlipDurability(hex, targetPick) {
  const locations = [1, 5, 9, 13, 17, 21, 25, 29];
  let keep = 0;

  for (const position of locations) {
    const flipped = ((parseInt(hex[position], 16) + 8) % 16).toString(16);
    const nextHex = hex.slice(0, position) + flipped + hex.slice(position + 1);

    if (runEngines(nextHex).rawPick === targetPick) {
      keep++;
    }
  }

  return Math.round((keep / locations.length) * 100);
}

function parseOutcome(session) {
  if (!session || !Number.isSafeInteger(Number(session.id))) return null;

  const id = Number(session.id);
  const raw = String(session.md5Raw || '').trim();

  const prefix = raw.match(/^(\d+):/);
  if (!prefix || Number(prefix[1]) !== id) return null;

  if (session.status && String(session.status).toUpperCase() !== 'VALID') {
    return null;
  }

  const match = raw.match(/\{([1-6])-([1-6])-([1-6])\}/);
  if (!match) return null;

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
      skipStreak: 0
    },
    algorithmVersion: 4,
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
      skipStreak: Number(incoming.state?.skipStreak || 0)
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
      `INSERT INTO denius_md5_store (id, payload, updated_at)
       VALUES (1, $1::jsonb, now())
       ON CONFLICT (id)
       DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
      [JSON.stringify(store)]
    );
  } else {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

    const tempFile = `${DATA_FILE}.tmp`;

    fs.writeFileSync(
      tempFile,
      JSON.stringify(store, null, 2)
    );

    fs.renameSync(tempFile, DATA_FILE);
  }
}

function trimHistory() {
  store.observations = store.observations.slice(-MAX_HISTORY);
  store.predictions = store.predictions.slice(-MAX_HISTORY);
}

function publicPrediction(item) {
  const skipped = Boolean(item.skipped);

  const actual =
    item.status === 'settled' &&
    (item.outcome === 'T' || item.outcome === 'X')
      ? (item.outcome === 'T' ? 'Tài' : 'Xỉu')
      : 'ĐANG CHỜ';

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
  const skipped = !result.passedGate;
  const rawPick = result.rawPick;

  // Không đảo dự đoán, kể cả khi có 3 hoặc nhiều phiên sai liên tiếp.
  const prediction = skipped ? null : rawPick;

  const confidence = skipped
    ? null
    : Math.round(prediction === 'T' ? result.probT : result.probX);

  const latestObservation =
    store.observations[store.observations.length - 1];

  const skipRunLength = skipped
    ? (latestObservation?.skipped
        ? Number(latestObservation.skipRunLength || 0) + 1
        : 1)
    : 0;

  const note = skipped
    ? 'NO EDGE'
    : `Tín hiệu=${prediction}; |net|=${Math.abs(result.net).toFixed(3)}; đồng thuận ${result.agree}/4`;

  const observation = {
    sessionId: id,
    md5,
    rawPick,
    engineRawPick: rawPick,
    skipped,
    skipRunLength,
    prediction,
    confidence,
    net: Number(result.net.toFixed(6)),
    probT: Number(result.probT.toFixed(4)),
    probX: Number(result.probX.toFixed(4)),
    agree: result.agree,
    durability: calcFlipDurability(md5, rawPick),
    status: 'pending',
    outcome: null,
    createdAt: new Date().toISOString(),
    note,
    enginePicks: result.list.map(
      engine => engine.force >= 0 ? 'T' : 'X'
    ),
    enginePercentages: result.list.map(
      engine => Math.round(Math.abs(engine.force) * 100)
    ),
    engines: result.list.map((engine, index) => ({
      engine: `E${index + 1}`,
      force: Number(engine.force.toFixed(6)),
      detail: engine.sub
    }))
  };

  store.observations.push(observation);

  store.predictions.push({
    sessionId: id,
    prediction,
    confidence,
    skipped,
    status: skipped ? 'skipped' : 'pending',
    note,
    createdAt: observation.createdAt,
    net: observation.net,
    agree: observation.agree,
    durability: observation.durability,
    md5
  });

  trimHistory();
  return true;
}

function settleSession(session) {
  const id = Number(session?.id);
  const outcome = parseOutcome(session);

  if (!Number.isSafeInteger(id) || !outcome || outcome.sessionId !== id) {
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

  // Chỉ lưu kết quả thật từ API nguồn.
  // Không tự đảo dự đoán sau chuỗi thua.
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

    // Chỉ dùng previousSession/currentSession để chốt kết quả đã có.
    settleSession(data.previousSession);
    settleSession(data.currentSession);

    // Phân tích phiên mục tiêu từ data.nextSession.
    const target = data.nextSession;
    const targetId = Number(target.id);

    const priorId = store.lastSourceSession == null
      ? null
      : Number(store.lastSourceSession);

    if (
      Number.isSafeInteger(priorId) &&
      targetId < priorId
    ) {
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

async function migrateAlgorithmV4() {
  if (Number(store.algorithmVersion || 0) >= 4) {
    return;
  }

  const observations = [...store.observations]
    .sort((a, b) => Number(a.sessionId) - Number(b.sessionId));

  const byId = new Map(
    store.predictions.map(item => [
      Number(item.sessionId),
      item
    ])
  );

  // Tính lại lịch sử theo công thức E1-E4 nguyên bản.
  // Không áp dụng đảo dự đoán sau chuỗi thua.
  for (const observation of observations) {
    if (!/^[a-f0-9]{32}$/i.test(String(observation.md5 || ''))) {
      continue;
    }

    const result = runEngines(
      String(observation.md5).toLowerCase()
    );

    const skipped = !result.passedGate;
    const prediction = skipped ? null : result.rawPick;

    const confidence = skipped
      ? null
      : Math.round(
          prediction === 'T'
            ? result.probT
            : result.probX
        );

    observation.rawPick = result.rawPick;
    observation.engineRawPick = result.rawPick;
    observation.skipped = skipped;
    observation.prediction = prediction;
    observation.confidence = confidence;
    observation.net = Number(result.net.toFixed(6));
    observation.probT = Number(result.probT.toFixed(4));
    observation.probX = Number(result.probX.toFixed(4));
    observation.agree = result.agree;

    observation.engines = result.list.map((engine, index) => ({
      engine: `E${index + 1}`,
      force: Number(engine.force.toFixed(6)),
      detail: engine.sub
    }));

    observation.note = skipped
      ? 'NO EDGE'
      : `Tín hiệu=${prediction}`;

    const record = byId.get(Number(observation.sessionId));

    if (record) {
      record.prediction = prediction;
      record.confidence = confidence;
      record.skipped = skipped;

      record.status = observation.status === 'settled'
        ? 'settled'
        : (skipped ? 'skipped' : 'pending');

      record.outcome = observation.outcome || record.outcome || null;

      delete record.correct;
      delete record.virtualCorrect;
      delete record.actual;
      delete record.result;
      delete record.note;
    }
  }

  // Xóa trạng thái thích nghi cũ.
  store.state = {
    skipStreak: 0
  };

  store.algorithmVersion = 4;

  await persistStore();

  console.log(
    'Đã cập nhật thuật toán v4: không tự đảo sau chuỗi thua.'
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

  if (
    url.pathname === '/health' ||
    url.pathname === '/ping'
  ) {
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
      data: store.predictions
        .slice(-limit)
        .reverse()
        .map(publicPrediction)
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
    const latest = store.predictions[
      store.predictions.length - 1
    ];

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
  await migrateAlgorithmV4();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Denius MD5 API listening on 0.0.0.0:${PORT}`
    );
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
