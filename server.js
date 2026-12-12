
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const SOURCE_API = process.env.SOURCE_API || 'https://get-md5-lc79.onrender.com/';
const POLL_INTERVAL_MS = Math.max(2000, Number(process.env.POLL_INTERVAL_MS || 2000));
const MAX_HISTORY = Math.max(100, Number(process.env.MAX_HISTORY || 5000));
// Cùng API lịch sử mà file HTML dùng cho bảng LC79 MD5 (trả về { list: [...] }).
const HISTORY_API = process.env.HISTORY_API || 'https://wtxmd52.tele68.com/v1/txmd5/sessions';
const TABLE_ID = process.env.TABLE_ID || 'lc79_md5';
const ADMIN = '@DENIUS09';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const ALGORITHM_VERSION = 7;

// =========================================================================
// DỮ LIỆU KHỞI TẠO — chép nguyên văn USER_LC79_JSON từ file HTML
// =========================================================================
const USER_LC79_JSON = {"list":[{"id":7193098,"resultTruyenThong":"TAI","dices":[4,4,6],"point":14},{"id":7193097,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7193096,"resultTruyenThong":"XIU","dices":[2,6,2],"point":10},{"id":7193095,"resultTruyenThong":"TAI","dices":[3,6,6],"point":15},{"id":7193094,"resultTruyenThong":"TAI","dices":[1,6,4],"point":11},{"id":7193093,"resultTruyenThong":"XIU","dices":[2,3,5],"point":10},{"id":7193092,"resultTruyenThong":"TAI","dices":[2,5,6],"point":13},{"id":7193091,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7193090,"resultTruyenThong":"XIU","dices":[1,5,4],"point":10},{"id":7193089,"resultTruyenThong":"XIU","dices":[4,2,2],"point":8},{"id":7193088,"resultTruyenThong":"XIU","dices":[2,1,1],"point":4},{"id":7193087,"resultTruyenThong":"XIU","dices":[1,1,6],"point":8},{"id":7193086,"resultTruyenThong":"TAI","dices":[3,6,4],"point":13},{"id":7193085,"resultTruyenThong":"XIU","dices":[4,1,1],"point":6},{"id":7193084,"resultTruyenThong":"XIU","dices":[3,4,1],"point":8},{"id":7193083,"resultTruyenThong":"XIU","dices":[1,1,6],"point":8},{"id":7193082,"resultTruyenThong":"TAI","dices":[5,4,5],"point":14},{"id":7193081,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7193080,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},{"id":7193079,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},{"id":7193078,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7193077,"resultTruyenThong":"XIU","dices":[5,1,4],"point":10},{"id":7193076,"resultTruyenThong":"TAI","dices":[5,3,3],"point":11},{"id":7193075,"resultTruyenThong":"TAI","dices":[3,5,6],"point":14},{"id":7193074,"resultTruyenThong":"TAI","dices":[2,6,5],"point":13},{"id":7193073,"resultTruyenThong":"TAI","dices":[5,5,2],"point":12},{"id":7193072,"resultTruyenThong":"XIU","dices":[4,1,1],"point":6},{"id":7193071,"resultTruyenThong":"TAI","dices":[6,1,6],"point":13},{"id":7193070,"resultTruyenThong":"TAI","dices":[6,4,3],"point":13},{"id":7193069,"resultTruyenThong":"XIU","dices":[1,1,2],"point":4},{"id":7193068,"resultTruyenThong":"XIU","dices":[2,3,2],"point":7},{"id":7193067,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7193066,"resultTruyenThong":"XIU","dices":[1,3,4],"point":8},{"id":7193065,"resultTruyenThong":"TAI","dices":[6,3,4],"point":13},{"id":7193064,"resultTruyenThong":"TAI","dices":[5,3,4],"point":12},{"id":7193063,"resultTruyenThong":"TAI","dices":[2,5,6],"point":13},{"id":7193062,"resultTruyenThong":"TAI","dices":[4,4,3],"point":11},{"id":7193061,"resultTruyenThong":"XIU","dices":[1,4,2],"point":7},{"id":7193060,"resultTruyenThong":"XIU","dices":[2,4,1],"point":7},{"id":7193059,"resultTruyenThong":"TAI","dices":[5,1,6],"point":12},{"id":7193058,"resultTruyenThong":"TAI","dices":[2,4,6],"point":12},{"id":7193057,"resultTruyenThong":"XIU","dices":[1,1,6],"point":8},{"id":7193056,"resultTruyenThong":"XIU","dices":[3,5,1],"point":9},{"id":7193055,"resultTruyenThong":"XIU","dices":[1,5,4],"point":10},{"id":7193054,"resultTruyenThong":"XIU","dices":[2,2,1],"point":5},{"id":7193053,"resultTruyenThong":"TAI","dices":[4,5,4],"point":13},{"id":7193052,"resultTruyenThong":"XIU","dices":[5,3,1],"point":9},{"id":7193051,"resultTruyenThong":"XIU","dices":[3,1,1],"point":5},{"id":7193050,"resultTruyenThong":"XIU","dices":[5,1,1],"point":7},{"id":7193049,"resultTruyenThong":"TAI","dices":[5,6,2],"point":13},{"id":7193048,"resultTruyenThong":"TAI","dices":[5,2,4],"point":11},{"id":7193047,"resultTruyenThong":"TAI","dices":[6,6,1],"point":13},{"id":7193046,"resultTruyenThong":"TAI","dices":[6,6,1],"point":13},{"id":7193045,"resultTruyenThong":"TAI","dices":[6,5,6],"point":17},{"id":7193044,"resultTruyenThong":"TAI","dices":[3,3,6],"point":12},{"id":7193043,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7193042,"resultTruyenThong":"TAI","dices":[6,2,4],"point":12},{"id":7193041,"resultTruyenThong":"XIU","dices":[1,5,3],"point":9},{"id":7193040,"resultTruyenThong":"XIU","dices":[5,2,3],"point":10},{"id":7193039,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},{"id":7193038,"resultTruyenThong":"TAI","dices":[5,6,6],"point":17},{"id":7193037,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7193036,"resultTruyenThong":"XIU","dices":[4,3,2],"point":9},{"id":7193035,"resultTruyenThong":"XIU","dices":[2,5,3],"point":10},{"id":7193034,"resultTruyenThong":"XIU","dices":[4,1,2],"point":7},{"id":7193033,"resultTruyenThong":"XIU","dices":[2,1,6],"point":9},{"id":7193032,"resultTruyenThong":"TAI","dices":[4,4,5],"point":13},{"id":7193031,"resultTruyenThong":"XIU","dices":[1,2,5],"point":8},{"id":7193030,"resultTruyenThong":"TAI","dices":[6,4,5],"point":15},{"id":7193029,"resultTruyenThong":"TAI","dices":[5,4,3],"point":12},{"id":7193028,"resultTruyenThong":"TAI","dices":[3,3,6],"point":12},{"id":7193027,"resultTruyenThong":"TAI","dices":[6,5,6],"point":17},{"id":7193026,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7193025,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},{"id":7193024,"resultTruyenThong":"XIU","dices":[2,1,6],"point":9},{"id":7193023,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},{"id":7193022,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},{"id":7193021,"resultTruyenThong":"TAI","dices":[6,4,1],"point":11},{"id":7193020,"resultTruyenThong":"XIU","dices":[1,4,5],"point":10},{"id":7193019,"resultTruyenThong":"TAI","dices":[4,6,5],"point":15},{"id":7193018,"resultTruyenThong":"TAI","dices":[3,6,2],"point":11},{"id":7193017,"resultTruyenThong":"TAI","dices":[5,5,4],"point":14},{"id":7193016,"resultTruyenThong":"XIU","dices":[3,4,1],"point":8},{"id":7193015,"resultTruyenThong":"TAI","dices":[5,6,4],"point":15},{"id":7193014,"resultTruyenThong":"TAI","dices":[5,6,4],"point":15},{"id":7193013,"resultTruyenThong":"TAI","dices":[6,6,3],"point":15},{"id":7193012,"resultTruyenThong":"XIU","dices":[5,2,2],"point":9},{"id":7193011,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},{"id":7193010,"resultTruyenThong":"XIU","dices":[2,2,1],"point":5},{"id":7193009,"resultTruyenThong":"XIU","dices":[2,1,2],"point":5},{"id":7193008,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},{"id":7193007,"resultTruyenThong":"XIU","dices":[3,1,4],"point":8},{"id":7193006,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},{"id":7193005,"resultTruyenThong":"XIU","dices":[1,3,1],"point":5},{"id":7193004,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7193003,"resultTruyenThong":"TAI","dices":[4,5,5],"point":14},{"id":7193002,"resultTruyenThong":"XIU","dices":[1,4,3],"point":8},{"id":7193001,"resultTruyenThong":"TAI","dices":[6,6,1],"point":13},{"id":7193000,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7192999,"resultTruyenThong":"XIU","dices":[3,2,4],"point":9},{"id":7192998,"resultTruyenThong":"XIU","dices":[3,4,2],"point":9},{"id":7192997,"resultTruyenThong":"XIU","dices":[3,4,3],"point":10},{"id":7192996,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7192995,"resultTruyenThong":"XIU","dices":[2,5,1],"point":8},{"id":7192994,"resultTruyenThong":"TAI","dices":[5,2,4],"point":11}]};

// normalizeLc79 nằm ở phần "ĐỌC LỊCH SỬ" bên dưới (chép nguyên văn từ HTML).

// =========================================================================
// MÁY AI KINH NGHIỆM TÍCH LŨY — chép nguyên văn từ file HTML
// (createExperienceBank, computeStreakAt, computeAltAt, getDiceClusterKey,
//  queryContextTree, queryEpisodicCases, queryHouseProfile, queryDiceAssociator,
//  queryMicroClimate, runExperienceAiMachine, absorbNewExperience)
// Chỉ thay phần lưu trữ: HTML lưu bank vào localStorage, server lưu vào store.bank.
// =========================================================================

function createExperienceBank(seedSessions) {
  return {
    lastEpisodeId: 0,
    sessions: [],
    // Episodic Memory: stores learned transitions indexed by variable contexts
    contextTree: {},       // seq (len 1..6) -> { t, x }
    houseBehavior: {       // dealer behavioral profile learned from experience
      streakStats: {},     // streakLen -> { flip, hold }
      pingPongStats: {},   // altLen -> { breakPP, keepPP }
      squeezeStats: { flip: 0, hold: 0 },
      extremeStats: { cont: 0, rev: 0 }
    },
    diceClusterMap: {},    // dice micro-state -> { t, x }
    totalEpisodes: 0,
    hitCount: 0,
    evalCount: 0
  };
}

function computeStreakAt(sessions, idx) {
  const lbl = sessions[idx].label;
  let k = 1;
  for (let i = idx - 1; i >= 0 && sessions[i].label === lbl; i--) k++;
  return k;
}

function computeAltAt(sessions, idx) {
  let alt = 1;
  for (let i = idx; i >= 1 && sessions[i].label !== sessions[i - 1].label; i--) alt++;
  return alt;
}

function getDiceClusterKey(s) {
  const d = s.dices || [3, 3, 4];
  const hi = d.filter((v) => v >= 4).length;
  const sp = Math.max(...d) - Math.min(...d);
  const spBucket = sp >= 4 ? 'W' : (sp <= 1 ? 'T' : 'M');
  const pair = (d[0] === d[1] || d[1] === d[2] || d[0] === d[2]) ? 'P' : 'D';
  const pZone = s.point >= 15 ? 'HI' : (s.point <= 6 ? 'LO' : (s.point === 10 || s.point === 11 ? 'SQ' : 'MD'));
  return `${s.label}_${pZone}_H${hi}_${spBucket}_${pair}`;
}

// --- Lưu / nạp bank (thay cho localStorage của HTML) ---
let dirty = false;

function saveExperienceBank(tableId, bank) {
  if (bank.sessions.length > 8000) bank.sessions = bank.sessions.slice(-8000);
  dirty = true;
}

function loadExperienceBank(tableId, seedSessions) {
  const saved = store.bank;
  if (saved && Array.isArray(saved.sessions) && saved.sessions.length >= 3) {
    return saved;
  }
  const bank = createExperienceBank(seedSessions);
  absorbNewExperience(tableId, bank, seedSessions);
  return bank;
}

// Cognitive Engine 1: Variable-Order Context Tree (CTW) from Accumulated Experience
function queryContextTree(bank, sessions) {
  const n = sessions.length;
  const labels = sessions.map((s) => s.label);
  let bestDepth = 0;
  let bestProb = 0.5;
  let weightedLogit = 0;
  let weightSum = 0;

  for (let d = 1; d <= Math.min(6, n); d++) {
    const key = labels.slice(n - d).join('');
    const node = bank.contextTree[key];
    if (node && (node.t + node.x) >= 2) {
      const total = node.t + node.x;
      const pT = (node.t + 1) / (total + 2);
      const depthWeight = d * d * Math.min(1, total / 6);
      weightedLogit += depthWeight * Math.log(pT / (1 - pT));
      weightSum += depthWeight;
      if (d > bestDepth) {
        bestDepth = d;
        bestProb = pT;
      }
    }
  }
  const score = weightSum ? Math.tanh(weightedLogit / weightSum) : 0;
  return { score, depth: bestDepth, prob: bestProb };
}

// Cognitive Engine 2: Episodic Case-Based Reasoning (Nearest Past Situations)
function queryEpisodicCases(sessions) {
  const n = sessions.length;
  if (n < 8) return { score: 0, matched: 0 };
  const curStreak = computeStreakAt(sessions, n - 1);
  const curAlt = computeAltAt(sessions, n - 1);
  const curDir = sessions[n - 1].label === 'T' ? 1 : -1;
  const p0 = sessions[n - 1].point, p1 = sessions[n - 2].point, p2 = sessions[n - 3].point;

  const cases = [];
  for (let i = 4; i < n - 1; i++) {
    let sim = 0;
    if (sessions[i].label === sessions[n - 1].label) sim += 2.0;
    if (sessions[i - 1].label === sessions[n - 2].label) sim += 1.5;
    if (sessions[i - 2].label === sessions[n - 3].label) sim += 1.0;
    const stI = computeStreakAt(sessions, i);
    if (stI === curStreak) sim += 2.2;
    const altI = computeAltAt(sessions, i);
    if (altI >= 3 && curAlt >= 3) sim += 1.8;
    const distPt = Math.hypot(sessions[i].point - p0, sessions[i - 1].point - p1, sessions[i - 2].point - p2);
    sim += Math.max(0, 3.0 - distPt * 0.45);
    const recency = 0.6 + 0.8 * (i / n);
    cases.push({ score: sim * recency, next: sessions[i + 1].label === 'T' ? 1 : -1 });
  }

  cases.sort((a, b) => b.score - a.score);
  const top = cases.slice(0, 12);
  let num = 0, den = 0;
  for (const c of top) {
    num += c.score * c.next;
    den += c.score;
  }
  return { score: den ? Math.max(-1, Math.min(1, num / den)) : 0, matched: top.length };
}

// Cognitive Engine 3: Learned House Behavioral Profiler
function queryHouseProfile(bank, sessions) {
  const n = sessions.length;
  if (n < 4) return { score: 0, stance: 'Đang quan sát Nhà Cái' };
  const last = sessions[n - 1];
  const dir = last.label === 'T' ? 1 : -1;
  const streak = computeStreakAt(sessions, n - 1);
  const alt = computeAltAt(sessions, n - 1);

  const hb = bank.houseBehavior;
  let signals = [];
  let stance = 'Nhà Cái: Cân Cửa';

  // 1. Learned Streak-Break Habit on this specific table
  const stKey = streak >= 5 ? '5+' : String(streak);
  const stRec = hb.streakStats[stKey];
  if (stRec && (stRec.flip + stRec.hold) >= 2) {
    const pHold = (stRec.hold + 0.5) / (stRec.flip + stRec.hold + 1);
    const sVal = (pHold - 0.5) * 2 * dir;
    signals.push({ val: sVal, w: 1.8 });
    if (streak >= 3) stance = pHold < 0.48 ? `Nhà Cái hay Bẻ dây ${streak}` : `Nhà Cái hay Thả dây ${streak}`;
  }

  // 2. Learned Ping-Pong Tolerance
  if (alt >= 3) {
    const ppKey = alt >= 5 ? '5+' : String(alt);
    const ppRec = hb.pingPongStats[ppKey];
    if (ppRec && (ppRec.breakPP + ppRec.keepPP) >= 2) {
      const pBreak = (ppRec.breakPP + 0.5) / (ppRec.breakPP + ppRec.keepPP + 1);
      // Break PP means repeating last label (dir); keep PP means flipping (-dir)
      signals.push({ val: (pBreak - 0.5) * 2 * dir, w: 1.5 });
      stance = pBreak > 0.52 ? 'Nhà Cái hay Cắt 1-1' : 'Nhà Cái hay Nuôi 1-1';
    }
  }

  // 3. Learned 10-11 Squeeze Habit
  if (last.point === 10 || last.point === 11) {
    const sq = hb.squeezeStats;
    if ((sq.flip + sq.hold) >= 3) {
      const pFlip = (sq.flip + 0.5) / (sq.flip + sq.hold + 1);
      signals.push({ val: (0.5 - pFlip) * 2 * dir, w: 1.1 });
      if (pFlip > 0.55) stance = 'Nhà Cái Ép 10–11 Đảo';
    }
  }

  // 4. Learned Extreme Point (<=6 or >=15) Habit
  if (last.point >= 15 || last.point <= 6) {
    const ex = hb.extremeStats;
    if ((ex.cont + ex.rev) >= 3) {
      const pCont = (ex.cont + 0.5) / (ex.cont + ex.rev + 1);
      signals.push({ val: (pCont - 0.5) * 2 * dir, w: 1.2 });
      stance = pCont > 0.52 ? 'Nhà Cái Đẩy Sóng Cực Trị' : 'Nhà Cái Hồi Điểm Cực Trị';
    }
  }

  let sum = 0, wSum = 0;
  for (const sg of signals) { sum += sg.val * sg.w; wSum += sg.w; }
  return { score: wSum ? Math.max(-1, Math.min(1, sum / wSum)) : 0, stance };
}

// Cognitive Engine 4: Dice Micro-State Associator
function queryDiceAssociator(bank, sessions) {
  const last = sessions[sessions.length - 1];
  const dk = getDiceClusterKey(last);
  const rec = bank.diceClusterMap[dk];
  if (!rec || (rec.t + rec.x) < 2) return 0;
  return Math.max(-1, Math.min(1, (rec.t - rec.x) / (rec.t + rec.x + 2)));
}

// Cognitive Engine 5: Recent Micro-Climate Shift Detector (last 12 sessions)
function queryMicroClimate(sessions) {
  const n = sessions.length;
  if (n < 12) return 0;
  const recent = sessions.slice(-12);
  let same = 0;
  for (let i = 1; i < recent.length; i++) {
    if (recent[i].label === recent[i - 1].label) same++;
  }
  const followTendency = (same / (recent.length - 1) - 0.5) * 2;
  const dir = recent[recent.length - 1].label === 'T' ? 1 : -1;
  return Math.max(-1, Math.min(1, followTendency * dir * 1.3));
}

function runExperienceAiMachine(bank, sessions) {
  const n = sessions.length;
  if (n < 4) return null;

  const ctw = queryContextTree(bank, sessions);
  const cbr = queryEpisodicCases(sessions);
  const house = queryHouseProfile(bank, sessions);
  const diceAssoc = queryDiceAssociator(bank, sessions);
  const climate = queryMicroClimate(sessions);

  const modules = [
    { name: 'Hồ Sơ Tâm Lý Nhà Cái', score: house.score, desc: house.stance },
    { name: `Cây Kinh Nghiệm (Độ sâu ${ctw.depth})`, score: ctw.score, desc: `Tích lũy ${bank.totalEpisodes} tình huống` },
    { name: 'Ký Ức Tình Huống Tương Đồng', score: cbr.score, desc: `Đối chiếu ${cbr.matched} ca gần nhất` },
    { name: 'Liên Kết Cụm Xúc Xắc', score: diceAssoc, desc: `Mẫu ${getDiceClusterKey(sessions[n - 1])}` },
    { name: 'Nhịp Vi Khí Hậu 12 Phiên', score: climate, desc: 'Đo độ bám/bẻ tức thời' }
  ];

  // Bayesian Log-Odds Consensus across the 5 Experience Engines
  const priorities = [0.30, 0.25, 0.22, 0.13, 0.10];
  let logOdds = 0;
  modules.forEach((m, idx) => {
    const p = Math.min(0.92, Math.max(0.08, 0.5 + m.score * 0.40));
    logOdds += priorities[idx] * Math.log(p / (1 - p));
  });

  const fused = Math.tanh(logOdds * 1.35);
  const isTai = fused >= 0;
  let agree = 0;
  for (const m of modules) if ((m.score >= 0) === isTai) agree++;

  const strength = Math.min(1, Math.abs(fused) * 1.8);
  const confidence = Math.min(97, Math.max(68, Math.round(65 + strength * 22 + (agree / 5) * 10)));

  return {
    outcome: isTai ? 'TÀI' : 'XỈU',
    isTai,
    confidence,
    councilTag: `${agree}/5 Máy Kinh Nghiệm • ${house.stance}`,
    houseStance: house.stance,
    models: modules
  };
}

function absorbNewExperience(tableId, bank, incoming) {
  if (!incoming || !incoming.length) return;
  const map = new Map();
  for (const s of bank.sessions) map.set(s.id, s);
  let added = false;
  for (const s of incoming) {
    if (!map.has(s.id)) added = true;
    map.set(s.id, s);
  }
  const merged = Array.from(map.values()).sort((a, b) => a.id - b.id);
  bank.sessions = merged;

  if (!added && merged[merged.length - 1].id <= bank.lastEpisodeId) return;

  for (let i = 4; i < merged.length; i++) {
    const cur = merged[i];
    if (cur.id <= bank.lastEpisodeId) continue;

    const prevSlice = merged.slice(0, i);
    // 1. Evaluate experience prediction BEFORE observing cur (after enough warm-up)
    if (i >= 10) {
      const pred = runExperienceAiMachine(bank, prevSlice);
      if (pred) {
        bank.evalCount++;
        if (pred.isTai === (cur.label === 'T')) bank.hitCount++;
      }
    }

    // 2. Store Context Tree Experience (depths 1..6)
    const labels = prevSlice.map((s) => s.label);
    for (let d = 1; d <= Math.min(6, labels.length); d++) {
      const key = labels.slice(labels.length - d).join('');
      if (!bank.contextTree[key]) bank.contextTree[key] = { t: 0, x: 0 };
      if (cur.label === 'T') bank.contextTree[key].t++; else bank.contextTree[key].x++;
    }

    // 3. Store House Behavioral Experience
    const prev = merged[i - 1];
    const streak = computeStreakAt(merged, i - 1);
    const stKey = streak >= 5 ? '5+' : String(streak);
    if (!bank.houseBehavior.streakStats[stKey]) bank.houseBehavior.streakStats[stKey] = { flip: 0, hold: 0 };
    if (cur.label === prev.label) bank.houseBehavior.streakStats[stKey].hold++;
    else bank.houseBehavior.streakStats[stKey].flip++;

    const alt = computeAltAt(merged, i - 1);
    if (alt >= 3) {
      const ppKey = alt >= 5 ? '5+' : String(alt);
      if (!bank.houseBehavior.pingPongStats[ppKey]) bank.houseBehavior.pingPongStats[ppKey] = { breakPP: 0, keepPP: 0 };
      if (cur.label === prev.label) bank.houseBehavior.pingPongStats[ppKey].breakPP++;
      else bank.houseBehavior.pingPongStats[ppKey].keepPP++;
    }

    if (prev.point === 10 || prev.point === 11) {
      if (cur.label === prev.label) bank.houseBehavior.squeezeStats.hold++;
      else bank.houseBehavior.squeezeStats.flip++;
    }

    if (prev.point >= 15 || prev.point <= 6) {
      if (cur.label === prev.label) bank.houseBehavior.extremeStats.cont++;
      else bank.houseBehavior.extremeStats.rev++;
    }

    // 4. Store Dice Cluster Experience
    const dk = getDiceClusterKey(prev);
    if (!bank.diceClusterMap[dk]) bank.diceClusterMap[dk] = { t: 0, x: 0 };
    if (cur.label === 'T') bank.diceClusterMap[dk].t++; else bank.diceClusterMap[dk].x++;

    bank.totalEpisodes++;
    bank.lastEpisodeId = cur.id;
  }

  saveExperienceBank(tableId, bank);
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
    bank: null,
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
    bank: incoming.bank && Array.isArray(incoming.bank.sessions)
      ? incoming.bank
      : null,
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

  const bank = ensureBank();
  const result = runExperienceAiMachine(bank, bank.sessions);
  const createdAt = new Date().toISOString();

  // Cần tối thiểu 4 phiên (giống HTML: n < 4 → không dự đoán).
  if (!result) {
    const note = `Chưa đủ dữ liệu: ${bank.sessions.length}/4 phiên`;

    store.observations.push({
      sessionId: id,
      md5,
      skipped: true,
      prediction: null,
      confidence: null,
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

    dirty = true;
    trimHistory();
    return true;
  }

  const prediction = result.isTai ? 'T' : 'X';

  store.observations.push({
    sessionId: id,
    md5,
    skipped: false,
    prediction,
    confidence: result.confidence,
    councilTag: result.councilTag,
    houseStance: result.houseStance,
    models: result.models.map(model => ({
      name: model.name,
      score: Number(model.score.toFixed(6)),
      desc: model.desc
    })),
    status: 'pending',
    outcome: null,
    createdAt,
    note: result.councilTag
  });

  store.predictions.push({
    sessionId: id,
    prediction,
    confidence: result.confidence,
    skipped: false,
    status: 'pending',
    note: result.councilTag,
    createdAt,
    md5
  });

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

  absorbNewExperience(TABLE_ID, ensureBank(), [{
    id: outcome.sessionId,
    dices: outcome.dice,
    point: outcome.total,
    label: outcome.result
  }]);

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
      // Giống HTML: nạp kinh nghiệm từ danh sách, phiên cần dự đoán = phiên cuối + 1.
      const bank = ensureBank();
      absorbNewExperience(TABLE_ID, bank, list);
      settleFromHistoryList(bank.sessions);

      const lastSession = bank.sessions[bank.sessions.length - 1];
      target = { id: Number(lastSession.id) + 1, md5Game: null };
      sourceField = 'history.list';
    } else {
      // Dự phòng: API gốc (nextSession = currentSession + 1).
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

    if (store.lastSourceSession !== targetId) dirty = true;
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

function ensureBank() {
  if (!store.bank || !Array.isArray(store.bank.sessions) || store.bank.sessions.length < 3) {
    store.bank = null;
  }

  store.bank = loadExperienceBank(TABLE_ID, normalizeLc79(USER_LC79_JSON));
  return store.bank;
}

// Chuyển từ thuật toán cũ: dựng bank kinh nghiệm từ dữ liệu khởi tạo + lịch sử đã gom,
// giữ nguyên các dự đoán đã công bố.
async function migrateAlgorithmV7() {
  const hadBank = Boolean(store.bank && Array.isArray(store.bank.sessions));

  if (Number(store.algorithmVersion || 0) >= ALGORITHM_VERSION && hadBank) {
    ensureBank();
    return;
  }

  const bank = ensureBank();

  const oldHistory = Array.isArray(store.sessionHistory)
    ? store.sessionHistory.filter(isValidHistoryItem).map(item => ({
        id: Number(item.id),
        dices: item.dices.map(Number),
        point: Number(item.point),
        label: item.label
      }))
    : [];

  if (oldHistory.length) {
    absorbNewExperience(TABLE_ID, bank, oldHistory);
  }

  delete store.sessionHistory;
  delete store.state;
  store.algorithmVersion = ALGORITHM_VERSION;

  trimHistory();
  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: máy AI kinh nghiệm tích lũy (từ file HTML). Kinh nghiệm: ${bank.totalEpisodes} tình huống, ${bank.sessions.length} phiên.`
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
    const bank = store.bank;

    if (!bank) {
      return sendJson(res, 200, { success: true, ready: false, ADMIN });
    }

    // Giống thanh thống kê của HTML: kinh nghiệm tích lũy, cây ngữ cảnh, độ chuẩn thực chiến.
    const winPct = bank.evalCount
      ? Math.round((bank.hitCount / bank.evalCount) * 100)
      : 0;

    const latest = store.observations[store.observations.length - 1];

    return sendJson(res, 200, {
      success: true,
      ready: true,
      kinh_nghiem_tich_luy: bank.totalEpisodes,
      cay_ngu_canh: Object.keys(bank.contextTree || {}).length,
      do_chuan_thuc_chien: `${winPct}% (${bank.hitCount}/${bank.evalCount})`,
      so_phien_luu: bank.sessions.length,
      phien_cuoi: bank.sessions.length
        ? bank.sessions[bank.sessions.length - 1].id
        : null,
      nhan_dinh_hien_tai: latest && !latest.skipped
        ? {
            Phien: latest.sessionId,
            Hoi_dong: latest.councilTag,
            Cac_may: latest.models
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
  await migrateAlgorithmV7();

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
