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
const ALGORITHM_VERSION = 12;
const MAX_SESSIONS = 200;
// Quy tắc bỏ qua phiên: thua liên tiếp trong chu kỳ -> bỏ qua N phiên tiếp theo.
const SKIP_AFTER_CYCLE_LOSSES = 2;
const SKIP_SESSIONS = 2;
// Quy tắc bẻ dự đoán: đúng 3 phiên sai liên tiếp -> phiên dự đoán thứ 4 đảo kết quả (1 lần).
const FLIP_AT_LOSS_STREAK = 3;

let dirty = false;

// =========================================================================
// HYPERION CORE v1.0 (Adaptive Bayesian + Hedge) — chép NGUYÊN VĂN từ file HTML
// (DEFAULT_MODULE_WEIGHTS, MODULE_META, HYPERION_CORE, normalizeDataset). Không sửa chữ nào.
// =========================================================================
    const DEFAULT_MODULE_WEIGHTS = {
      markov: 1.25,
      sumMomentum: 1.15,
      runHazard: 1.20,
      cycleAutocorr: 1.20,
      entropyBalance: 1.00,
      diceSpread: 1.05
    };

    const MODULE_META = [
      { id: 'markov', name: 'Markov Chuỗi K-Bậc', desc: 'Xác suất chuyển tiếp Laplace k=1..4' },
      { id: 'sumMomentum', name: 'Động Lượng Tổng Điểm', desc: 'EMA3 vs EMA10 lệch chuẩn 10.5đ' },
      { id: 'runHazard', name: 'Hàm Rủi Ro Chuỗi Bệt', desc: 'Đo độ bền & điểm gãy chuỗi' },
      { id: 'cycleAutocorr', name: 'Nhịp Cầu & Tự Tương Quan', desc: 'Lag-1/2 & chu kỳ 2-2, 3-3, 1-2-1' },
      { id: 'entropyBalance', name: 'Entropy & Cân Bằng', desc: 'Độ lệch cửa sổ 10–20 phiên' },
      { id: 'diceSpread', name: 'Vi Mô 3 Xúc Xắc', desc: 'Biên độ nút & áp lực cực điểm' }
    ];

    const HYPERION_CORE = (() => {
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

      function ema(arr, span) {
        if (!arr.length) return 10.5;
        const k = 2 / (span + 1);
        let val = arr[0];
        for (let i = 1; i < arr.length; i++) {
          val = arr[i] * k + val * (1 - k);
        }
        return val;
      }

      function computeRegime(sessions) {
        const res = sessions.map(s => (s.result === 'Tài' ? 1 : 0));
        const n = res.length;
        if (n < 6) {
          return { code: 'EQUILIBRIUM', label: 'CÂN BẰNG', streak: 1, flipRate: 0.5, r1: 0 };
        }

        // Current run length
        const last = res[n - 1];
        let streak = 1;
        for (let i = n - 2; i >= 0; i--) {
          if (res[i] === last) streak++;
          else break;
        }

        // Flip rate over last 12
        const recent = res.slice(-12);
        let flips = 0;
        for (let i = 1; i < recent.length; i++) {
          if (recent[i] !== recent[i - 1]) flips++;
        }
        const flipRate = recent.length > 1 ? flips / (recent.length - 1) : 0.5;

        // Lag-1 autocorrelation on centered binary series
        const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
        let num = 0, den = 0;
        for (let i = 0; i < recent.length; i++) {
          const d = recent[i] - mean;
          den += d * d;
          if (i > 0) num += d * (recent[i - 1] - mean);
        }
        const r1 = den > 1e-6 ? num / den : 0;

        // Structured cycle check (2-2, 3-3, 1-2-1, 2-1-2)
        const s6 = res.slice(-6).map(x => (x ? 'T' : 'X')).join('');
        const s8 = res.slice(-8).map(x => (x ? 'T' : 'X')).join('');
        const isCycle =
          s6 === 'TTXXTT' || s6 === 'XXTTXX' ||
          s6 === 'TTTXXX' || s6 === 'XXXTTT' ||
          s6 === 'TXXTXX' || s6 === 'XTTXTT' ||
          s8 === 'TTXTTXTT' || s8 === 'XXTXXTXX';

        if (streak >= 4 || r1 > 0.28) {
          return { code: 'STABLE_RUN', label: streak >= 6 ? `BỆT CỰC ĐẠI (${streak})` : `BỆT XU HƯỚNG (${streak})`, streak, flipRate, r1 };
        }
        if (flipRate >= 0.68 || r1 < -0.28) {
          return { code: 'ALTERNATING', label: 'ĐẢO 1-1 MẠNH', streak, flipRate, r1 };
        }
        if (isCycle) {
          return { code: 'STRUCTURED_CYCLE', label: 'NHỊP CHU KỲ ĐẸP', streak, flipRate, r1 };
        }
        return { code: 'EQUILIBRIUM', label: 'CÂN BẰNG ĐỘNG', streak, flipRate, r1 };
      }

      // Module 1: Variable-Order Markov (k=1..4) with Laplace smoothing & recency decay
      function evalMarkov(res) {
        const n = res.length;
        if (n < 4) return { score: 0, note: 'Chưa đủ mẫu Markov' };
        let weightedScore = 0;
        let totalWeight = 0;
        let bestOrder = 1;
        let bestProb = 0.5;

        for (let k = 1; k <= 4; k++) {
          if (n <= k + 1) continue;
          const suffix = res.slice(n - k).join('');
          let tW = 1.0, xW = 1.0; // Laplace prior alpha=1
          let hits = 0;
          for (let i = 0; i < n - k; i++) {
            if (res.slice(i, i + k).join('') === suffix) {
              const decay = Math.pow(0.94, (n - k - 1 - i));
              if (res[i + k] === 1) tW += decay;
              else xW += decay;
              hits++;
            }
          }
          if (hits > 0 || k === 1) {
            const pTai = tW / (tW + xW);
            const orderW = k * (hits >= 3 ? 1.35 : 0.85);
            weightedScore += (pTai - 0.5) * 2 * orderW;
            totalWeight += orderW;
            if (hits >= 2 && k >= bestOrder) {
              bestOrder = k;
              bestProb = pTai;
            }
          }
        }
        const score = totalWeight > 0 ? clamp(weightedScore / totalWeight, -1, 1) : 0;
        const dir = score >= 0 ? 'Tài' : 'Xỉu';
        return {
          score,
          note: `Bậc ${bestOrder}: ${(Math.max(bestProb, 1 - bestProb) * 100).toFixed(0)}% → ${dir}`
        };
      }

      // Module 2: Dice Sum EMA3 vs EMA10 & Z-score reversion
      function evalSumMomentum(sessions) {
        const sums = sessions.map(s => s.sum);
        if (sums.length < 5) return { score: 0, note: 'Thiếu dữ liệu tổng điểm' };
        const ema3 = ema(sums.slice(-10), 3);
        const ema10 = ema(sums.slice(-20), 10);
        const lastSum = sums[sums.length - 1];
        const diff = ema3 - ema10;

        // Mean reversion when lastSum is extreme (>=15 or <=6) or EMA3 overstretched
        let score = 0;
        let note = '';
        if (lastSum >= 15 || ema3 >= 13.0) {
          score = -clamp((Math.max(lastSum - 10.5, ema3 - 10.5)) / 5.5, 0.25, 0.95);
          note = `Quá mua (${lastSum}đ, EMA3 ${ema3.toFixed(1)}) → Hồi Xỉu`;
        } else if (lastSum <= 6 || ema3 <= 8.0) {
          score = clamp((Math.max(10.5 - lastSum, 10.5 - ema3)) / 5.5, 0.25, 0.95);
          note = `Quá bán (${lastSum}đ, EMA3 ${ema3.toFixed(1)}) → Hồi Tài`;
        } else {
          score = clamp(diff / 2.2, -0.75, 0.75);
          note = `EMA3 ${ema3.toFixed(1)} vs EMA10 ${ema10.toFixed(1)}`;
        }
        return { score, note };
      }

      // Module 3: Run-Length Hazard Function
      function evalRunHazard(res, regime) {
        const n = res.length;
        if (n < 3) return { score: 0, note: 'Chưa đủ chuỗi' };
        const last = res[n - 1];
        const dirVal = last === 1 ? 1 : -1;

        // Historical max run
        let maxRun = 1, cur = 1;
        for (let i = 1; i < n; i++) {
          if (res[i] === res[i - 1]) {
            cur++;
            if (cur > maxRun) maxRun = cur;
          } else {
            cur = 1;
          }
        }
        const streak = regime.streak;
        if (streak === 1) {
          const s = regime.code === 'ALTERNATING' ? -dirVal * 0.72 : 0;
          return { score: s, note: regime.code === 'ALTERNATING' ? 'Nhịp 1-1 đảo chiều' : 'Chuỗi 1 (trung lập)' };
        }
        if (streak >= 6 || (maxRun >= 4 && streak >= maxRun)) {
          const breakStrength = clamp(0.45 + (streak - 5) * 0.14, 0.45, 0.95);
          return { score: -dirVal * breakStrength, note: `Bệt ${streak} chạm ngưỡng gãy (max ${maxRun})` };
        }
        if (streak >= 3 && regime.code === 'STABLE_RUN') {
          return { score: dirVal * 0.62, note: `Theo bệt ${streak} phiên` };
        }
        return { score: dirVal * 0.25, note: `Bệt ngắn ${streak} phiên` };
      }

      // Module 4: Cycle & Lag Autocorrelation
      function evalCycleAutocorr(res, regime) {
        const n = res.length;
        if (n < 6) return { score: 0, note: 'Thiếu dữ liệu chu kỳ' };
        const s = res.map(x => (x ? 'T' : 'X')).join('');

        // Exact structured cycle rules (highest precision)
        const last6 = s.slice(-6);
        const last5 = s.slice(-5);
        if (last6 === 'TTXXTT') return { score: -0.82, note: 'Chu kỳ 2-2 (TTXXTT → Xỉu)' };
        if (last6 === 'XXTTXX') return { score: 0.82, note: 'Chu kỳ 2-2 (XXTTXX → Tài)' };
        if (last6 === 'TTTXXX') return { score: 0.78, note: 'Chu kỳ 3-3 (TTTXXX → Tài)' };
        if (last6 === 'XXXTTT') return { score: -0.78, note: 'Chu kỳ 3-3 (XXXTTT → Xỉu)' };
        if (last5 === 'TXXTX') return { score: -0.72, note: 'Nhịp 1-2-1 → Xỉu' };
        if (last5 === 'XTTXT') return { score: 0.72, note: 'Nhịp 1-2-1 → Tài' };

        // Otherwise use Lag-1 autocorrelation * last centered direction
        const lastCentered = res[n - 1] === 1 ? 1 : -1;
        const score = clamp(regime.r1 * lastCentered * 1.4, -0.85, 0.85);
        return {
          score,
          note: `Tự tương quan r1=${regime.r1.toFixed(2)}, đảo=${(regime.flipRate * 100).toFixed(0)}%`
        };
      }

      // Module 5: Shannon Entropy & Window Imbalance
      function evalEntropyBalance(res) {
        const win = res.slice(-15);
        if (win.length < 6) return { score: 0, note: 'Chưa đủ cửa sổ 15' };
        const tCount = win.filter(x => x === 1).length;
        const p = tCount / win.length;
        const imbalance = p - 0.5;
        if (Math.abs(imbalance) < 0.14) {
          return { score: 0, note: `Cân bằng (${tCount}T/${win.length - tCount}X)` };
        }
        // Only lean against imbalance when extreme (>20% skew)
        const score = clamp(-imbalance * 1.9, -0.85, 0.85);
        return {
          score,
          note: `Lệch ${tCount}T-${win.length - tCount}X → Kéo cân bằng`
        };
      }

      // Module 6: 3-Dice Micro-Structure (Triples, Tight Spread, High/Low Dice Bias)
      function evalDiceSpread(sessions) {
        const last = sessions[sessions.length - 1];
        if (!last || !Array.isArray(last.dice) || last.dice.length !== 3) {
          return { score: 0, note: 'Không có 3 xúc xắc' };
        }
        const [d1, d2, d3] = last.dice;
        const maxD = Math.max(d1, d2, d3);
        const minD = Math.min(d1, d2, d3);
        const spread = maxD - minD;

        // Triple or tight cluster often triggers mean reversion on next roll
        if (d1 === d2 && d2 === d3) {
          const rev = last.result === 'Tài' ? -0.75 : 0.75;
          return { score: rev, note: `Bão ${d1}-${d2}-${d3} → Đảo chiều` };
        }
        // Compare last 3 sessions average spread
        const recent = sessions.slice(-3);
        const avgSum3 = recent.reduce((acc, s) => acc + s.sum, 0) / recent.length;
        if (spread >= 5 && last.sum >= 12) {
          return { score: -0.45, note: `Biên độ rộng (${minD}..${maxD}) + tổng cao` };
        }
        if (spread >= 5 && last.sum <= 9) {
          return { score: 0.45, note: `Biên độ rộng (${minD}..${maxD}) + tổng thấp` };
        }
        const bias = clamp((10.5 - avgSum3) / 4.5, -0.5, 0.5);
        return { score: bias, note: `TB 3 phiên: ${avgSum3.toFixed(1)}đ (biên ${spread})` };
      }

      function analyze(sessions, weights, lossStreak) {
        const res = sessions.map(s => (s.result === 'Tài' ? 1 : 0));
        const regime = computeRegime(sessions);

        const rawSignals = {
          markov: evalMarkov(res),
          sumMomentum: evalSumMomentum(sessions),
          runHazard: evalRunHazard(res, regime),
          cycleAutocorr: evalCycleAutocorr(res, regime),
          entropyBalance: evalEntropyBalance(res),
          diceSpread: evalDiceSpread(sessions)
        };

        let weightedSum = 0;
        let totalW = 0;
        let agreeCount = 0;
        const moduleOutputs = [];

        for (const meta of MODULE_META) {
          const sig = rawSignals[meta.id];
          const w = weights[meta.id] || 1.0;
          weightedSum += sig.score * w;
          totalW += w;
          moduleOutputs.push({
            id: meta.id,
            name: meta.name,
            desc: meta.desc,
            score: sig.score,
            weight: w,
            note: sig.note
          });
        }

        let netScore = totalW > 0 ? weightedSum / totalW : 0; // [-1, +1]
        let shieldActive = false;

        // Anti-streak-loss circuit breaker: when 3+ consecutive losses occur, invert netScore
        if (lossStreak >= 3) {
          netScore = -netScore;
          shieldActive = true;
        }

        const rawPred = netScore >= 0 ? 'Tài' : 'Xỉu';
        for (const m of moduleOutputs) {
          const mPred = m.score >= 0 ? 'Tài' : 'Xỉu';
          if (Math.abs(m.score) >= 0.08 && ((shieldActive ? mPred !== rawPred : mPred === rawPred))) {
            agreeCount++;
          }
        }

        // Calibrated probability (52% - 92%)
        const magnitude = Math.abs(netScore);
        const probWin = clamp(0.52 + magnitude * 0.42 + (agreeCount / 6) * 0.06, 0.52, 0.92);
        const confPct = Math.round(probWin * 100);
        const probTaiPct = rawPred === 'Tài' ? confPct : 100 - confPct;
        const probXiuPct = 100 - probTaiPct;

        let betTier = 'Nhỏ (Thăm dò)';
        if (confPct >= 78) betTier = 'Mạnh (Tín hiệu rõ)';
        else if (confPct >= 66) betTier = 'Vừa (Chuẩn)';

        // Top contributing module for concise explanation
        const sortedMods = [...moduleOutputs].sort((a, b) => Math.abs(b.score * b.weight) - Math.abs(a.score * a.weight));
        const top1 = sortedMods[0];
        const top2 = sortedMods[1];

        const reason = shieldActive
          ? `Khiên chống gãy kích hoạt (gãy ${lossStreak} phiên liên tiếp) → Đảo ngược về ${rawPred}. Tín hiệu chính: ${top1.name} (${top1.note}).`
          : `${regime.label} • ${top1.name} (${top1.note}) & ${top2.name} (${top2.note}) đồng thuận hướng ${rawPred}.`;

        return {
          prediction: rawPred,
          confidence: confPct,
          probTaiPct,
          probXiuPct,
          netScore,
          regime,
          shieldActive,
          betTier,
          reason,
          modules: moduleOutputs
        };
      }

      // Hedge Multiplicative Weights Update after a real session settles
      function updateWeights(weights, moduleOutputs, actualResult) {
        const eta = 0.18;
        const actualVal = actualResult === 'Tài' ? 1 : -1;
        const nextWeights = { ...weights };

        for (const m of moduleOutputs) {
          if (Math.abs(m.score) < 0.05) continue;
          const isCorrect = (m.score * actualVal) > 0;
          const reward = isCorrect ? Math.exp(eta * Math.abs(m.score)) : Math.exp(-eta * Math.abs(m.score));
          nextWeights[m.id] = clamp((nextWeights[m.id] || 1.0) * reward, 0.40, 2.50);
        }
        return nextWeights;
      }

      return { analyze, updateWeights };
    })();

    function normalizeDataset(raw) {
      let arr = [];
      if (Array.isArray(raw)) {
        arr = raw;
      } else if (raw && typeof raw === 'object') {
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
        if (Array.isArray(dice)) {
          dice = dice.slice(0, 3).map(Number);
        }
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

      // Ensure chronological order (oldest -> newest)
      if (parsed.length >= 2 && parsed[0].id > parsed[parsed.length - 1].id) {
        parsed.reverse();
      }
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
    weights: { ...DEFAULT_MODULE_WEIGHTS },
    history: [],
    pending: null,
    lastAnalysis: null,
    cycleLosses: 0,
    skipRemaining: 0
  };
}

function normalizeHyp(value) {
  const base = freshHyp();
  if (!value || typeof value !== 'object') return base;

  return {
    weights: value.weights && typeof value.weights === 'object'
      ? { ...DEFAULT_MODULE_WEIGHTS, ...value.weights }
      : base.weights,
    history: Array.isArray(value.history) ? value.history.slice(0, 100) : [],
    pending: value.pending && typeof value.pending === 'object' &&
      Number.isSafeInteger(Number(value.pending.targetId)) &&
      Array.isArray(value.pending.modules)
      ? value.pending
      : null,
    lastAnalysis: value.lastAnalysis && typeof value.lastAnalysis === 'object'
      ? value.lastAnalysis
      : null,
    cycleLosses: Number.isSafeInteger(Number(value.cycleLosses))
      ? Math.max(0, Number(value.cycleLosses))
      : 0,
    skipRemaining: Number.isSafeInteger(Number(value.skipRemaining))
      ? Math.max(0, Number(value.skipRemaining))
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
    pattern: pending.regimeLabel,
    deepReason: analysis ? analysis.reason : null,
    status: 'pending',
    outcome: null,
    algo: ALGORITHM_VERSION,
    createdAt,
    note: pending.regimeLabel
  });

  store.predictions.push({
    sessionId: id,
    prediction,
    confidence: skipped ? null : pending.confidence,
    skipped,
    status: 'pending',
    note: pending.regimeLabel,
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

// Quy tắc bẻ dự đoán: đảo đúng kết quả thuật toán đã dự đoán (Tài <-> Xỉu).
function applyReversal(analysis) {
  const original = analysis.prediction;
  const reversed = original === 'Tài' ? 'Xỉu' : 'Tài';

  return {
    ...analysis,
    prediction: reversed,
    probTaiPct: analysis.probXiuPct,
    probXiuPct: analysis.probTaiPct,
    netScore: -analysis.netScore,
    shieldActive: true,
    reason: `Bẻ dự đoán (sai ${FLIP_AT_LOSS_STREAK} phiên liên tiếp): thuật toán chọn ${original} → đảo thành ${reversed}. Chỉ bẻ 1 lần, phiên sau dự đoán bình thường.`
  };
}

// =========================================================================
// processNewSessions của HTML — cùng thứ tự: chốt phiên chờ (lịch sử + cập nhật trọng số Hedge),
// phân tích bằng trọng số mới + chuỗi thua, rồi tạo dự đoán cho phiên kế tiếp.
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

    // Phiên bỏ qua: không tính thắng/thua, không đổi bộ đếm, không cập nhật trọng số.
    if (!pending.skipped && !hist.some(h => h.phien === pending.targetId)) {
      hist.unshift({
        phien: pending.targetId,
        prediction: pending.prediction,
        confidence: pending.confidence,
        regime: pending.regimeLabel,
        actual: settled.result,
        win
      });
      if (hist.length > 100) hist.length = 100;
      hyp.weights = HYPERION_CORE.updateWeights(
        hyp.weights,
        pending.modules,
        settled.result
      );

      // Bộ đếm thua của chu kỳ (chuỗi thua tổng thể vẫn lấy từ hist qua getLossStreak).
      if (win) {
        hyp.cycleLosses = 0;
      } else {
        hyp.cycleLosses += 1;
        if (hyp.cycleLosses >= SKIP_AFTER_CYCLE_LOSSES) {
          hyp.skipRemaining = SKIP_SESSIONS;
          hyp.cycleLosses = 0;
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
    if (hyp.skipRemaining > 0) {
      // Quy tắc bỏ qua phiên: không dự đoán, không tính thắng/thua.
      hyp.skipRemaining -= 1;
      hyp.pending = {
        targetId: nextId,
        prediction: null,
        confidence: null,
        skipped: true,
        regimeLabel: 'BỎ QUA PHIÊN',
        modules: []
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        skipped: true,
        prediction: null,
        confidence: null,
        shieldActive: false,
        reason: `Bỏ qua phiên (thua ${SKIP_AFTER_CYCLE_LOSSES} phiên liên tiếp trong chu kỳ). Còn ${hyp.skipRemaining} phiên bỏ qua sau phiên này.`,
        modules: []
      };
      addObservation(hyp.pending, hyp.lastAnalysis);
    } else {
      // Truyền lossStreak = 0 để tắt khiên cũ trong HYPERION_CORE; việc bẻ do applyReversal xử lý (đúng 1 lần).
      analysis = HYPERION_CORE.analyze(sessions, hyp.weights, 0);
      if (getLossStreak() === FLIP_AT_LOSS_STREAK) {
        analysis = applyReversal(analysis);
      }

      hyp.pending = {
        targetId: nextId,
        prediction: analysis.prediction,
        confidence: analysis.confidence,
        regimeLabel: analysis.regime.label,
        modules: analysis.modules
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        prediction: analysis.prediction,
        confidence: analysis.confidence,
        probTaiPct: analysis.probTaiPct,
        probXiuPct: analysis.probXiuPct,
        netScore: Number(analysis.netScore.toFixed(4)),
        regime: analysis.regime.label,
        shieldActive: analysis.shieldActive,
        betTier: analysis.betTier,
        reason: analysis.reason,
        modules: analysis.modules.map(m => ({
          id: m.id,
          name: m.name,
          score: Number(m.score.toFixed(4)),
          weight: Number(m.weight.toFixed(4)),
          note: m.note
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

  // HYPERION bắt đầu lại từ đầu: cất lịch sử cũ sang `legacy` (không hiển thị), xóa dữ liệu của máy cũ.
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
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: HYPERION CORE v1.0 (Adaptive Bayesian + Hedge). Dữ liệu cũ cất ở mục legacy.`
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
      thuat_toan: 'HYPERION CORE v1.0 (Adaptive Bayesian + Hedge)',
      tong: hist.length,
      dung: wins,
      sai: losses,
      ty_le: hist.length ? `${((wins / hist.length) * 100).toFixed(1)}%` : '0.0%',
      chuoi_thua_hien_tai: getLossStreak(),
      khien_chong_gay: getLossStreak() === FLIP_AT_LOSS_STREAK,
      chuoi_thua_chu_ky: store.hyp.cycleLosses,
      so_phien_bo_qua_con_lai: store.hyp.skipRemaining,
      trong_so_hedge: Object.fromEntries(
        Object.entries(store.hyp.weights).map(([k, v]) => [k, Number(Number(v).toFixed(4))])
      ),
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
    `Source polling interval: ${POLL_INTERVAL_MS}ms; HYPERION CORE v1.0; nguồn: history.list (dự phòng data.nextSession)`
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
