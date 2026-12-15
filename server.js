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
const ALGORITHM_VERSION = 16;
const MAX_SESSIONS = 200;
// Cài đặt mặc định của HTML v4.0: playMode = 'auto' (tự chuyển Theo cầu / Bẻ cầu bằng stickyCounter).
const PLAY_MODE = 'auto';
// Thêm duy nhất chức năng Săn Cầu Đẹp (≥70%) của HTML v4.0, luôn BẬT: dưới 70 thì bỏ qua phiên đó.
const SNIPER_MODE = true;

let dirty = false;

// =========================================================================
// APEX CORE v4.0 (Table-Calibrated Sniper) — chép NGUYÊN VĂN từ file HTML v4.0
// (APEX_CORE gồm detectTier1Bridge / detectTier2NGram / detectTier3Momentum / analyze / runWalkForward
// và normalizeDataset). Không sửa chữ nào.
// =========================================================================
    const APEX_CORE = (() => {
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const opp = (c) => (c === 'T' ? 'X' : 'T');
      const toLabel = (c) => (c === 'T' ? 'Tài' : 'Xỉu');

      function ema(arr, span) {
        if (!arr.length) return 10.5;
        const k = 2 / (span + 1);
        let val = arr[0];
        for (let i = 1; i < arr.length; i++) val = arr[i] * k + val * (1 - k);
        return val;
      }

      // Empirical break vs continue count at current run length L on THIS table
      function getRunStats(seq, targetRun) {
        let cont = 0, brk = 0, r = 1;
        for (let i = 1; i < seq.length - 1; i++) {
          if (seq[i] === seq[i - 1]) r++;
          else r = 1;
          if (r === targetRun) {
            if (seq[i + 1] === seq[i]) cont++;
            else brk++;
          }
        }
        return { cont, brk };
      }

      // TIER 1: Table-Calibrated Bridge & Streak Lock
      function detectTier1Bridge(seq, sessions) {
        const n = seq.length;
        if (n < 4) return null;
        const last = seq[n - 1];
        const lastSum = sessions[sessions.length - 1].sum;

        let run = 1;
        for (let i = n - 2; i >= 0; i--) {
          if (seq[i] === last) run++;
          else break;
        }
        const { cont, brk } = getRunStats(seq, run);

        // 1. Adaptive Streak Rule calibrated to this exact table
        if (run >= 7 || (run >= 5 && ((last === 'T' && lastSum >= 15) || (last === 'X' && lastSum <= 6)))) {
          return {
            active: true,
            pred: opp(last),
            conf: clamp(78 + (run - 5) * 3, 78, 92),
            bridge: `BẺ BỆT ${run} PHIÊN`,
            detail: `Bệt ${toLabel(last)} ${run} tay + tổng ${lastSum}đ chạm đỉnh → Bẻ ${toLabel(opp(last))}`
          };
        }
        if (run >= 3 && brk >= 1 && cont === 0) {
          return {
            active: true,
            pred: opp(last),
            conf: 82,
            bridge: `BẺ BỆT ${run} (NGƯỠNG BÀN)`,
            detail: `Bệt ${run} tay trên bàn này chưa từng lên ${run + 1} (${brk}/${brk} lần gãy) → Bẻ ${toLabel(opp(last))}`
          };
        }
        if (run >= 4) {
          return {
            active: true,
            pred: last,
            conf: clamp(74 + run * 3, 76, 89),
            bridge: `CẦU BỆT ${run} TAY`,
            detail: `Đang chạy bệt ${toLabel(last)} ${run} phiên liên tiếp → Đu theo ${toLabel(last)}`
          };
        }

        // 2. Clean 1-1 Alternating (3+ consecutive flips)
        let altLen = 1;
        for (let i = n - 1; i > 0; i--) {
          if (seq[i] !== seq[i - 1]) altLen++;
          else break;
        }
        if (altLen >= 3) {
          return {
            active: true,
            pred: opp(last),
            conf: clamp(74 + Math.min(altLen, 7) * 2.5, 77, 91),
            bridge: `CẦU ĐẢO 1-1 (${altLen} nhịp)`,
            detail: `${altLen} phiên đảo liên tiếp → Đảo sang ${toLabel(opp(last))}`
          };
        }

        // 3. Structured Cycles: 2-2, 3-3, 1-2-1, 1-2 kép
        const s6 = seq.slice(-6);
        const s5 = seq.slice(-5);
        const s4 = seq.slice(-4);
        if (s6 === 'TTXXTT') return { active: true, pred: 'X', conf: 84, bridge: 'CẦU 2-2 (TTXXTT)', detail: 'Chu kỳ 2-2 hoàn chỉnh → Chốt Xỉu' };
        if (s6 === 'XXTTXX') return { active: true, pred: 'T', conf: 84, bridge: 'CẦU 2-2 (XXTTXX)', detail: 'Chu kỳ 2-2 hoàn chỉnh → Chốt Tài' };
        if (s5 === 'TTXXT') return { active: true, pred: 'T', conf: 79, bridge: 'CẦU 2-2 (Nối tay 2)', detail: 'Nhịp TTXXT → Nối nốt tay Tài' };
        if (s5 === 'XXTTX') return { active: true, pred: 'X', conf: 79, bridge: 'CẦU 2-2 (Nối tay 2)', detail: 'Nhịp XXTTX → Nối nốt tay Xỉu' };
        if (s6 === 'TTTXXX') return { active: true, pred: 'T', conf: 82, bridge: 'CẦU 3-3 (TTTXXX)', detail: 'Chu kỳ 3-3 → Quay đầu Tài' };
        if (s6 === 'XXXTTT') return { active: true, pred: 'X', conf: 82, bridge: 'CẦU 3-3 (XXXTTT)', detail: 'Chu kỳ 3-3 → Quay đầu Xỉu' };
        if (s5 === 'TXXTX') return { active: true, pred: 'X', conf: 76, bridge: 'CẦU 1-2-1', detail: 'Nhịp T-XX-T-X → Theo Xỉu' };
        if (s5 === 'XTTXT') return { active: true, pred: 'T', conf: 76, bridge: 'CẦU 1-2-1', detail: 'Nhịp X-TT-X-T → Theo Tài' };
        if (s6 === 'TXXTXX') return { active: true, pred: 'X', conf: 78, bridge: 'CẦU 1-2 KÉP', detail: 'Nhịp TXX-TXX → Nối Xỉu' };
        if (s6 === 'XTTXTT') return { active: true, pred: 'T', conf: 78, bridge: 'CẦU 1-2 KÉP', detail: 'Nhịp XTT-XTT → Nối Tài' };

        return null;
      }

      // TIER 2: Longest-Match Exact N-Gram Pattern Memory (k = 5 down to 2)
      function detectTier2NGram(seq) {
        const n = seq.length;
        for (let k = Math.min(5, n - 2); k >= 2; k--) {
          const suffix = seq.slice(n - k);
          let tCount = 0, xCount = 0;
          for (let i = 0; i < n - k; i++) {
            if (seq.slice(i, i + k) === suffix) {
              if (seq[i + k] === 'T') tCount++;
              else xCount++;
            }
          }
          const total = tCount + xCount;
          if (total >= 2 && tCount !== xCount) {
            const pred = tCount > xCount ? 'T' : 'X';
            const winRate = Math.max(tCount, xCount) / total;
            if (winRate >= 0.66) {
              return {
                active: true,
                pred,
                conf: clamp(Math.round(66 + winRate * 18 + Math.min(total, 4)), 68, 86),
                bridge: `LẶP CHUỖI ${k}-PHIÊN (${suffix})`,
                detail: `Mẫu "${suffix}" lặp ${total} lần (${tCount}T/${xCount}X) → ${toLabel(pred)}`
              };
            }
          }
        }
        return null;
      }

      // TIER 3: Table-Calibrated Pair Break & Extreme Sum Tiebreaker
      function detectTier3Momentum(seq, sessions) {
        const sums = sessions.map(s => s.sum);
        const ema3 = ema(sums.slice(-10), 3);
        const ema8 = ema(sums.slice(-16), 8);
        const lastSum = sums[sums.length - 1];
        const last = seq[seq.length - 1];
        const win10 = seq.slice(-10);
        const t10 = win10.split('').filter(c => c === 'T').length;

        if (seq.length >= 4 && seq[seq.length - 2] === last) {
          const { cont, brk } = getRunStats(seq, 2);
          if (brk > cont) {
            const rev = opp(last);
            return { active: true, pred: rev, conf: 72, bridge: `BẺ ĐÔI ${last}${last}`, detail: `Cầu đôi ${last}${last} trên bàn gãy ${brk}/${brk + cont} lần → Bẻ ${toLabel(rev)}` };
          }
        }
        if (lastSum >= 15) return { active: true, pred: 'X', conf: 65, bridge: 'CỰC ĐIỂM TỔNG CAO', detail: `Tổng vừa nổ ${lastSum}đ (>=15) → Hồi Xỉu` };
        if (lastSum <= 6) return { active: true, pred: 'T', conf: 65, bridge: 'CỰC ĐIỂM TỔNG THẤP', detail: `Tổng vừa nổ ${lastSum}đ (<=6) → Hồi Tài` };
        if (t10 >= 7) return { active: true, pred: 'X', conf: 64, bridge: 'LỆCH 10 PHIÊN', detail: `10 phiên gần nhất lệch ${t10}T-${10 - t10}X → Kéo Xỉu` };
        if (t10 <= 3) return { active: true, pred: 'T', conf: 64, bridge: 'LỆCH 10 PHIÊN', detail: `10 phiên gần nhất lệch ${t10}T-${10 - t10}X → Kéo Tài` };

        const diff = ema3 - ema8;
        const pred = diff >= 0 ? 'T' : 'X';
        return {
          active: true,
          pred,
          conf: clamp(Math.round(55 + Math.abs(diff) * 4), 55, 62),
          bridge: 'NHIỄU / CHỜ CẦU',
          detail: `Chưa có cầu rõ (EMA3 ${ema3.toFixed(1)} vs EMA8 ${ema8.toFixed(1)}) → Nghiêng nhẹ ${toLabel(pred)}`
        };
      }

      function analyze(sessions, playMode, stickyCounter, sniperMode) {
        const seq = sessions.map(s => (s.result === 'Tài' ? 'T' : 'X')).join('');
        const t1 = detectTier1Bridge(seq, sessions);
        const t2 = detectTier2NGram(seq);
        const t3 = detectTier3Momentum(seq, sessions);

        const chosen = t1 || t2 || t3;
        const tierName = t1 ? 'Tầng 1 (Khóa Cầu)' : (t2 ? 'Tầng 2 (Chuỗi Lặp)' : 'Tầng 3 (Lọc Nhiễu)');

        let isCounter = false;
        if (playMode === 'counter') isCounter = true;
        else if (playMode === 'auto' && stickyCounter) isCounter = true;

        const finalChar = isCounter ? opp(chosen.pred) : chosen.pred;
        const finalPred = toLabel(finalChar);
        const conf = chosen.conf;
        const probTaiPct = finalPred === 'Tài' ? conf : 100 - conf;
        const probXiuPct = 100 - probTaiPct;

        let gate = { label: 'THĂM DÒ / CHỜ', cls: 'bg-slate-800 text-slate-300 border-slate-700', skip: false };
        if (conf >= 76) gate = { label: 'VÀO MẠNH', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40', skip: false };
        else if (conf >= 70) gate = { label: 'VÀO CHUẨN', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35', skip: false };
        else if (sniperMode) gate = { label: 'BỎ QUA (CHỜ CẦU ĐẸP)', cls: 'bg-rose-500/15 text-rose-300 border-rose-400/35', skip: true };

        const reason = isCounter
          ? `[CHẾ ĐỘ BẺ CẦU] Đảo ngược tín hiệu ${chosen.bridge} → Chốt ${finalPred}. (${chosen.detail})`
          : `[THEO CẦU] ${chosen.detail}`;

        return {
          prediction: finalPred,
          confidence: conf,
          probTaiPct,
          probXiuPct,
          tierName,
          bridgeLabel: chosen.bridge,
          gate,
          isCounter,
          reason,
          tiers: [
            { title: 'Tầng 1: Khóa Cầu Chuẩn', status: t1 ? toLabel(t1.pred) : 'Không có', conf: t1 ? t1.conf : 0, note: t1 ? t1.detail : 'Chưa vào nhịp bệt/1-1/2-2/3-3 rõ', active: Boolean(t1) },
            { title: 'Tầng 2: Khớp Chuỗi Lặp', status: t2 ? toLabel(t2.pred) : 'Không có', conf: t2 ? t2.conf : 0, note: t2 ? t2.detail : 'Chưa có mẫu lặp k>=2 đủ mạnh', active: !t1 && Boolean(t2) },
            { title: 'Tầng 3: Bẻ Đôi & Tổng Điểm', status: toLabel(t3.pred), conf: t3.conf, note: t3.detail, active: !t1 && !t2 }
          ]
        };
      }

      function runWalkForward(sessions, playMode, sniperMode) {
        if (sessions.length < 8) return { total: 0, wins: 0, rate: 0, maxLoss: 0 };
        let wins = 0, total = 0, curLoss = 0, maxLoss = 0;
        const followRecent = [];
        const startIdx = Math.min(6, Math.floor(sessions.length / 2));
        for (let i = startIdx; i < sessions.length; i++) {
          const recentFollowWins = followRecent.slice(-4).filter(Boolean).length;
          const useCounter = playMode === 'auto' && followRecent.length >= 4 && recentFollowWins <= 1;
          const basePred = analyze(sessions.slice(0, i), 'follow', false, sniperMode);
          const pred = playMode === 'counter' || useCounter
            ? { ...basePred, prediction: basePred.prediction === 'Tài' ? 'Xỉu' : 'Tài' }
            : basePred;
          followRecent.push(basePred.prediction === sessions[i].result);
          if (sniperMode && pred.gate.skip) continue;
          total++;
          if (pred.prediction === sessions[i].result) {
            wins++;
            curLoss = 0;
          } else {
            curLoss++;
            if (curLoss > maxLoss) maxLoss = curLoss;
          }
        }
        return { total, wins, rate: total > 0 ? (wins / total) * 100 : 0, maxLoss };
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
    stickyCounter: false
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
    stickyCounter: Boolean(value.stickyCounter)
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
// processNewSessions của HTML — cùng thứ tự: chốt phiên chờ (ghi lịch sử đối soát),
// phân tích bằng APEX CORE (stickyCounter + Săn Cầu Đẹp), rồi tạo dự đoán cho phiên kế tiếp.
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

    // Phiên bỏ qua (độ tin cậy < 70): không tính thắng/thua.
    if (!pending.skipped && !hist.some(h => h.phien === pending.targetId)) {
      hist.unshift({
        phien: pending.targetId,
        prediction: pending.prediction,
        confidence: pending.confidence,
        bridge: pending.bridge,
        actual: settled.result,
        win
      });
      if (hist.length > 100) hist.length = 100;

      // Y hệt HTML: 4 tay gần nhất đúng <= 1 thì đổi qua lại Theo cầu <-> Bẻ cầu.
      const recent4 = hist.slice(0, 4);
      const recentWins = recent4.filter(h => h.win).length;
      if (PLAY_MODE === 'auto' && recent4.length >= 4 && recentWins <= 1) {
        hyp.stickyCounter = !hyp.stickyCounter;
      }
    }

    settleObservation(pending.targetId, settled);
    hyp.pending = null;
    dirty = true;
  }

  const nextId = latest.id + 1;
  let analysis = null;

  if (!hyp.pending || hyp.pending.targetId !== nextId) {
    // Y hệt HTML: APEX_CORE.analyze(sessions, playMode, stickyCounter, sniperMode).
    analysis = APEX_CORE.analyze(sessions, PLAY_MODE, Boolean(hyp.stickyCounter), SNIPER_MODE);
    hyp.lastBacktest = APEX_CORE.runWalkForward(sessions, PLAY_MODE, SNIPER_MODE);

    if (analysis.gate.skip) {
      // Săn cầu đẹp: độ tin cậy dưới 70 -> không dự đoán, không tính thắng/thua.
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
        reason: `Bỏ qua phiên: độ tin cậy ${analysis.confidence}% < 70% (Săn Cầu Đẹp, chờ cầu đẹp). Tín hiệu gốc: ${analysis.prediction} — ${analysis.bridgeLabel}.`
      };
      addObservation(hyp.pending, hyp.lastAnalysis);
    } else {
      hyp.pending = {
        targetId: nextId,
        prediction: analysis.prediction,
        confidence: analysis.confidence,
        bridge: analysis.bridgeLabel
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
        isCounter: analysis.isCounter,
        reason: analysis.reason,
        tiers: analysis.tiers.map(t => ({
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

  // APEX bắt đầu lại từ đầu: cất lịch sử cũ sang `legacy` (không hiển thị), xóa dữ liệu của máy cũ.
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
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: APEX CORE v4.0 (Table-Calibrated Sniper). Dữ liệu cũ cất ở mục legacy.`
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
      thuat_toan: 'APEX CORE v4.0 (Table-Calibrated Sniper)',
      che_do_choi: PLAY_MODE,
      che_do_hien_tai: store.hyp.stickyCounter ? 'BẺ CẦU' : 'THEO CẦU',
      san_cau_dep: 'BẬT (độ tin cậy ≥ 70%)',
      tong: hist.length,
      dung: wins,
      sai: losses,
      ty_le: hist.length ? `${((wins / hist.length) * 100).toFixed(1)}%` : '0.0%',
      chuoi_thua_hien_tai: getLossStreak(),
      backtest_walk_forward: store.hyp.lastBacktest
        ? {
            tong: store.hyp.lastBacktest.total,
            dung: store.hyp.lastBacktest.wins,
            ty_le: `${Number(store.hyp.lastBacktest.rate).toFixed(1)}%`,
            chuoi_thua_max: store.hyp.lastBacktest.maxLoss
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
    `Source polling interval: ${POLL_INTERVAL_MS}ms; APEX CORE v4.0; nguồn: history.list (dự phòng data.nextSession)`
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
