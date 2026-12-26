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
const ALGORITHM_VERSION = 25;
// Số ván tối đa giữ lại để dựng lại engine khi khởi động (engine đang chạy giữ toàn bộ như HTML).
const MAX_SESSIONS = 3000;

let dirty = false;

// =========================================================================
// AI SMART 2.0 · SIÊU LÕI v4 (Multi-Scale Auto-Meta + Online Temperature Calibration) — chép NGUYÊN VĂN
// từ file HTML: clamp / sigmoid / round4 / entropy / LZ / runs-Z / autocorrelation / BOCPDAndCUSUM /
// PROFILES / 10 chuyên gia / AISmart2SuperCore / AISmart2MetaBrain. Cài đặt MẶC ĐỊNH của HTML:
// activeProfile = 'auto' (AISmart2MetaBrain, 3 engine conservative + balanced + agile), No-Skip.
// Không còn thuật toán hay quy tắc cũ nào.
// =========================================================================
    function clamp(v, lo = 0.0, hi = 1.0) { return Math.max(lo, Math.min(hi, v)); }
    function sigmoid(x) { return 1.0 / (1.0 + Math.exp(-Math.max(-20.0, Math.min(20.0, x)))); }
    function round4(v) { return Math.round(v * 10000) / 10000; }

    function shannonEntropyBinary(seq) {
      if (!seq.length) return 1.0;
      const p = seq.reduce((a, b) => a + b, 0) / seq.length;
      if (p <= 0.0 || p >= 1.0) return 0.0;
      return -(p * Math.log2(p) + (1.0 - p) * Math.log2(1.0 - p));
    }

    function conditionalEntropyOrder1(seq) {
      const n = seq.length;
      if (n < 4) return 1.0;
      const counts = { '00': 0, '01': 0, '10': 0, '11': 0 };
      for (let i = 1; i < n; i++) counts[`${seq[i - 1]}${seq[i]}`]++;
      const total = n - 1;
      let hCond = 0.0;
      for (const pv of [0, 1]) {
        const c0 = counts[`${pv}0`], c1 = counts[`${pv}1`], cPrev = c0 + c1;
        if (cPrev === 0) continue;
        let hGiven = 0.0;
        for (const c of [c0, c1]) if (c > 0) { const p = c / cPrev; hGiven -= p * Math.log2(p); }
        hCond += (cPrev / total) * hGiven;
      }
      return hCond;
    }

    function lempelZivComplexityRatio(seq) {
      const n = seq.length;
      if (n < 8) return 1.0;
      const s = seq.map(x => x ? '1' : '0').join('');
      let i = 0, k = 1, l = 1, c = 1;
      while (true) {
        if (i + k <= n && l + k <= n && s[i + k - 1] === s[l + k - 1]) {
          k++; if (l + k > n) { c++; break; }
        } else {
          if (k > 1) {
            i++;
            if (i === l) { c++; l++; if (l >= n) break; i = 0; k = 1; }
          } else {
            c++; l++; if (l >= n) break; i = 0; k = 1;
          }
        }
      }
      return Math.min(1.5, c / Math.max(1.0, n / Math.max(1.0, Math.log2(n))));
    }

    function waldWolfowitzRunsZ(seq) {
      const n = seq.length;
      if (n < 8) return 0.0;
      const n1 = seq.reduce((a, b) => a + b, 0), n0 = n - n1;
      if (n0 === 0 || n1 === 0) return -3.0;
      let runs = 1;
      for (let i = 1; i < n; i++) if (seq[i] !== seq[i - 1]) runs++;
      const mu = (2.0 * n0 * n1) / n + 1.0;
      const vr = (2.0 * n0 * n1 * (2.0 * n0 * n1 - n)) / (n * n * Math.max(1, n - 1));
      return vr <= 1e-9 ? 0.0 : (runs - mu) / Math.sqrt(vr);
    }

    function autocorrelation(seq, lag) {
      const n = seq.length;
      if (n <= lag + 2) return 0.0;
      const mu = seq.reduce((a, b) => a + b, 0) / n;
      let num = 0.0, den = 0.0;
      for (let i = lag; i < n; i++) num += (seq[i] - mu) * (seq[i - lag] - mu);
      for (let i = 0; i < n; i++) den += (seq[i] - mu) * (seq[i] - mu);
      return den <= 1e-9 ? 0.0 : num / den;
    }

    function currentRunLength(seq) {
      if (!seq.length) return [1, 0];
      const last = seq[seq.length - 1];
      let len = 1;
      for (let i = seq.length - 2; i >= 0; i--) { if (seq[i] === last) len++; else break; }
      return [last, len];
    }

    class BOCPDAndCUSUM {
      constructor(hazardRate = 0.08, maxRun = 80) {
        this.hazard = hazardRate;
        this.maxRun = maxRun;
        this.reset();
      }
      reset() {
        this.runProbs = [1.0]; this.alphas = [1.0]; this.betas = [1.0];
        this.cusumPos = 0.0; this.cusumNeg = 0.0; this.meanEst = 0.5; this.seen = 0;
      }
      update(x) {
        this.seen += 1;
        const preds = this.alphas.map((a, idx) => a / (a + this.betas[idx]));
        const like = preds.map(p => x === 1 ? p : (1.0 - p));
        const growth = this.runProbs.map((rp, idx) => rp * like[idx] * (1.0 - this.hazard));
        let cpMass = 0.0;
        for (let i = 0; i < this.runProbs.length; i++) cpMass += this.runProbs[i] * like[i] * this.hazard;
        let newProbs = [cpMass, ...growth].slice(0, this.maxRun);
        const z = newProbs.reduce((a, b) => a + b, 0);
        this.runProbs = z > 0 ? newProbs.map(p => p / z) : [1.0];
        this.alphas = [1.0, ...this.alphas.map(a => a + x)].slice(0, this.runProbs.length);
        this.betas = [1.0, ...this.betas.map(b => b + (1 - x))].slice(0, this.runProbs.length);

        const delta = x - this.meanEst;
        this.meanEst = 0.85 * this.meanEst + 0.15 * x;
        this.cusumPos = Math.max(0.0, this.cusumPos + delta - 0.08);
        this.cusumNeg = Math.max(0.0, this.cusumNeg - delta - 0.08);
        const cusumFired = (this.cusumPos > 2.4) || (this.cusumNeg > 2.4);
        if (cusumFired) { this.cusumPos = 0.0; this.cusumNeg = 0.0; }
        let cpProb = 0.0;
        for (let i = 0; i < Math.min(3, this.runProbs.length); i++) cpProb += this.runProbs[i];
        return [clamp(cpProb), cusumFired || (this.seen >= 6 && cpProb > 0.42)];
      }
    }

    const REGIME_LIST = ['STREAK', 'CHOP', 'CYCLE', 'TRANSITION', 'NOISE'];
    const PROFILES = {
      conservative: { hazard: 0.05, cusumThr: 2.8, eta: 1.25, decay: 0.88, maxWin: 44 },
      balanced:     { hazard: 0.08, cusumThr: 2.4, eta: 1.65, decay: 0.82, maxWin: 36 },
      agile:        { hazard: 0.13, cusumThr: 1.9, eta: 2.15, decay: 0.72, maxWin: 24 }
    };
    const EXPERT_NAMES = [
      'markov_adaptive', 'run_hazard', 'oscillator', 'spectral_period',
      'dice_kinematics', 'anti_trap', 'bayesian_beta_drift', 'entropy_gated_momentum',
      'ngram_lz_match', 'volatility_revert'
    ];
    const EXPERT_LABELS = {
      markov_adaptive: 'E1 · Markov (1/2/3)',
      run_hazard: 'E2 · Run Hazard',
      oscillator: 'E3 · Oscillator',
      spectral_period: 'E4 · Spectral (2..6)',
      dice_kinematics: 'E5 · Dice Kinematics',
      anti_trap: 'E6 · Anti-Trap',
      bayesian_beta_drift: 'E7 · Beta Drift',
      entropy_gated_momentum: 'E8 · Entropy Mom.',
      ngram_lz_match: 'E9 · N-Gram LZ',
      volatility_revert: 'E10 · Vol. Revert'
    };

    class AISmart2SuperCore {
      constructor({ entropySkipCeiling = 0.96, minConsensusSkip = 0.56, minEdgeSkip = 0.055, profile = 'balanced' } = {}) {
        this.cfg = PROFILES[profile] || PROFILES.balanced;
        this.entropySkipCeiling = entropySkipCeiling;
        this.minConsensusSkip = minConsensusSkip;
        this.minEdgeSkip = minEdgeSkip;
        this.eta = this.cfg.eta;
        this.decay = this.cfg.decay;
        this.resetSession();
      }
      resetSession() {
        this.events = []; this.seq = []; this.totals = [];
        this.bocpd = new BOCPDAndCUSUM(this.cfg.hazard, 80); this.lastCpIndex = 0;
        this.betaAlpha = 1.0; this.betaBeta = 1.0;
        this.expertLosses = {};
        this.regimeLosses = {};
        for (const r of REGIME_LIST) {
          this.regimeLosses[r] = {};
          for (const k of EXPERT_NAMES) this.regimeLosses[r][k] = 0.0;
        }
        for (const k of EXPERT_NAMES) this.expertLosses[k] = 0.0;
        this.prevExpertProbs = null;
        this.prevRegime = 'TRANSITION';
      }
      _activeSeq(maxLen = this.cfg.maxWin) {
        let start = Math.max(this.lastCpIndex, this.seq.length - maxLen);
        if (this.seq.length - start < 8) start = Math.max(0, this.seq.length - 8);
        return this.seq.slice(start);
      }
      _expertMarkovAdaptive(active) {
        if (active.length < 4) return 0.5;
        const preds = [], confs = [];
        for (const order of [1, 2, 3]) {
          if (active.length <= order + 2) continue;
          const key = active.slice(-order).join('');
          let c0 = 0.0, c1 = 0.0;
          for (let i = order; i < active.length; i++) {
            if (active.slice(i - order, i).join('') === key) {
              const r = Math.exp(-0.08 * (active.length - 1 - i));
              if (active[i] === 1) c1 += r; else c0 += r;
            }
          }
          const tot = c0 + c1;
          if (tot > 0.2) { preds.push((c1 + 0.5) / (tot + 1.0)); confs.push(order * Math.sqrt(tot)); }
        }
        if (!preds.length) return 0.5;
        let num = 0.0, den = 0.0;
        for (let i = 0; i < preds.length; i++) { num += preds[i] * confs[i]; den += confs[i]; }
        return num / den;
      }
      _expertRunHazard(active) {
        const [lastVal, runLen] = currentRunLength(active);
        if (active.length < 6) return 0.5;
        const runs = []; let cur = 1;
        for (let i = 1; i < active.length; i++) {
          if (active[i] === active[i - 1]) cur++; else { runs.push(cur); cur = 1; }
        }
        if (!runs.length) return 0.5;
        const hazardP = (runs.filter(r => r === runLen).length + 1.0) / (runs.filter(r => r >= runLen).length + 2.0);
        return lastVal === 1 ? (1.0 - hazardP) : hazardP;
      }
      _expertOscillator(active) {
        if (active.length < 6) return 0.5;
        const recent = active.slice(-12);
        let flips = 0;
        for (let i = 1; i < recent.length; i++) if (recent[i] !== recent[i - 1]) flips++;
        const flipRate = flips / Math.max(1, recent.length - 1);
        const [lastVal] = currentRunLength(active);
        if (flipRate > 0.62) return (1 - lastVal) * (0.5 + 0.35 * (flipRate - 0.5)) + lastVal * (0.5 - 0.35 * (flipRate - 0.5));
        if (recent.length >= 6 && (recent.slice(-6).join('') === '110011' || recent.slice(-6).join('') === '001100')) {
          return (1 - lastVal) * 0.64 + lastVal * 0.36;
        }
        if (flipRate < 0.38) {
          const s = 0.5 + 0.35 * (0.5 - flipRate);
          return lastVal === 1 ? s : (1.0 - s);
        }
        return 0.5;
      }
      _expertSpectralPeriod(active) {
        if (active.length < 12) return 0.5;
        let bestLag = 0, bestCorr = 0.0;
        for (let lag = 2; lag < Math.min(7, Math.floor(active.length / 2)); lag++) {
          const c = autocorrelation(active, lag);
          if (Math.abs(c) > Math.abs(bestCorr)) { bestCorr = c; bestLag = lag; }
        }
        if (bestLag === 0 || Math.abs(bestCorr) < 0.25) return 0.5;
        const ref = active[active.length - bestLag];
        const sig = bestCorr > 0 ? ref : (1 - ref);
        const mag = Math.min(0.24, Math.abs(bestCorr) * 0.38);
        return sig === 1 ? (0.5 + mag) : (0.5 - mag);
      }
      _expertDiceKinematics() {
        if (this.totals.length < 6) return 0.5;
        const rt = this.totals.slice(-10);
        const mu = rt.reduce((a, b) => a + b, 0) / rt.length;
        const slope = rt.length >= 4 ? (rt[rt.length - 1] - rt[rt.length - 4]) / 3.0 : 0.0;
        const dist = mu - 10.5;
        let score = Math.abs(dist) >= 1.65 ? -0.16 * (dist / 2.5) : 0.06 * slope;
        if (this.events.length && this.events[this.events.length - 1].is_triple) score *= 0.2;
        return clamp(sigmoid(score * 3.0), 0.22, 0.78);
      }
      _expertBetaDrift() {
        const p = this.betaAlpha / (this.betaAlpha + this.betaBeta);
        return clamp(0.5 + (p - 0.5) * 0.9, 0.2, 0.8);
      }
      _expertEntropyMomentum(active, ent) {
        if (active.length < 4) return 0.5;
        const r3 = active.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, active.length);
        const r7 = active.slice(-7).reduce((a, b) => a + b, 0) / Math.min(7, active.length);
        const mom = (r3 - 0.5) * 0.65 + (r7 - 0.5) * 0.35;
        const gate = clamp(1.0 - Math.max(0, ent - 0.65) * 2.1, 0.15, 1.0);
        return clamp(0.5 + mom * gate, 0.18, 0.82);
      }
      _expertNgramLZ(active) {
        const n = active.length;
        if (n < 7) return 0.5;
        for (const L of [4, 3, 2]) {
          if (n <= L + 1) continue;
          const suffix = active.slice(-L).join('');
          let c0 = 0, c1 = 0;
          for (let i = 0; i < n - L; i++) {
            if (active.slice(i, i + L).join('') === suffix) {
              if (active[i + L] === 1) c1++; else c0++;
            }
          }
          if (c0 + c1 >= 2) {
            return clamp((c1 + 0.5) / (c0 + c1 + 1.0), 0.18, 0.82);
          }
        }
        return 0.5;
      }
      _expertVolatilityRevert(active) {
        if (active.length < 8) return 0.5;
        const win = active.slice(-9);
        let flips = 0;
        for (let i = 1; i < win.length; i++) if (win[i] !== win[i - 1]) flips++;
        const z = (flips - 0.5 * (win.length - 1)) / Math.sqrt(0.25 * (win.length - 1));
        const last = active[active.length - 1];
        if (Math.abs(z) < 1.35) return 0.5;
        // Extreme flip rate -> mild reversion toward repeat; extreme streak -> mild reversion toward flip
        const signal = z > 0 ? last : (1 - last);
        const mag = Math.min(0.18, (Math.abs(z) - 1.0) * 0.12);
        return signal === 1 ? (0.5 + mag) : (0.5 - mag);
      }
      _computeTrapScore(active, cpProb) {
        let score = 0.0; const flags = []; const n = active.length;
        if (n < 6) return [0.0, flags];
        const [, runLen] = currentRunLength(active);
        if (n >= 6 && runLen === 1) {
          const pv = active[n - 2]; let pl = 1;
          for (let i = n - 3; i >= 0; i--) { if (active[i] === pv) pl++; else break; }
          if (pl >= 4) { score += 0.34; flags.push(`fake_breakout_after_streak_${pl}`); }
        }
        if (this.totals.length >= 6) {
          const recent = this.totals.slice(-6);
          if (Math.max(...recent) - Math.min(...recent) >= 10) { score += 0.20; flags.push('high_dice_sum_spread'); }
          if (this.events[this.events.length - 1].is_triple) { score += 0.30; flags.push('triple_shock'); }
        }
        if (cpProb > 0.35) { score += 0.28 * cpProb; flags.push('bocpd_regime_shock'); }
        if (runLen >= 6) { score += 0.24; flags.push(`overextended_streak_${runLen}`); }
        return [clamp(score), flags];
      }
      _expertAntiTrap(baseProb, trapScore) {
        if (trapScore < 0.35) return 0.5;
        return clamp(0.5 - (baseProb - 0.5) * (0.4 + 0.8 * trapScore), 0.15, 0.85);
      }
      _updateHedgeLosses(y) {
        if (!this.prevExpertProbs) return;
        const rMap = this.regimeLosses[this.prevRegime] || this.regimeLosses.TRANSITION;
        for (const k of EXPERT_NAMES) {
          const p = clamp(this.prevExpertProbs[k], 0.05, 0.95);
          const brier = Math.pow(p - y, 2);
          const logL = -(y * Math.log(p) + (1 - y) * Math.log(1 - p)) / 2.5;
          const loss = 0.7 * brier + 0.3 * logL;
          this.expertLosses[k] = this.decay * this.expertLosses[k] + loss;
          rMap[k] = this.decay * rMap[k] + loss;
        }
      }
      _computeHedgeWeights(regime) {
        const rMap = this.regimeLosses[regime] || this.expertLosses;
        const blended = {};
        for (const k of EXPERT_NAMES) {
          blended[k] = 0.65 * rMap[k] + 0.35 * this.expertLosses[k];
        }
        const minL = Math.min(...EXPERT_NAMES.map(k => blended[k]));
        const raw = {}; let z = 0.0;
        for (const k of EXPERT_NAMES) { raw[k] = Math.exp(-this.eta * (blended[k] - minL)); z += raw[k]; }
        const out = {}, floor = 0.05 / EXPERT_NAMES.length;
        for (const k of EXPERT_NAMES) out[k] = 0.95 * (raw[k] / z) + floor;
        return out;
      }
      _classifyRegime(active, entropy, lzc, cpProb) {
        if (cpProb > 0.42) return 'TRANSITION';
        if (entropy > this.entropySkipCeiling && lzc > 0.92) return 'NOISE';
        const rz = waldWolfowitzRunsZ(active);
        if (rz <= -1.35) return 'STREAK';
        if (rz >= 1.35) return 'CHOP';
        for (const lag of [2, 3, 4]) if (Math.abs(autocorrelation(active, lag)) >= 0.30) return 'CYCLE';
        return lzc > 0.95 ? 'NOISE' : 'TRANSITION';
      }
      pushRound(event) {
        const o = String(event.outcome || '').trim().toUpperCase();
        if (o !== 'T' && o !== 'X') throw new Error("outcome phải là 'T' hoặc 'X'");
        const y = o === 'T' ? 1 : 0;

        this._updateHedgeLosses(y);
        this.events.push({ outcome: o, total: event.total ?? null, is_triple: Boolean(event.is_triple), id: event.id ?? null, dices: event.dices ?? null });
        this.seq.push(y);
        if (event.total !== null && event.total !== undefined) this.totals.push(Number(event.total));
        this.betaAlpha = 0.90 * this.betaAlpha + y;
        this.betaBeta = 0.90 * this.betaBeta + (1 - y);

        const [cpProb, shifted] = this.bocpd.update(y);
        const reasons = [];
        if (shifted) {
          this.lastCpIndex = Math.max(0, this.seq.length - 6);
          for (const k of EXPERT_NAMES) this.expertLosses[k] *= 0.25;
          this.betaAlpha = 1.0 + y; this.betaBeta = 1.0 + (1 - y);
          reasons.push('REGIME_SHIFT_RESET');
        }

        const active = this._activeSeq();
        const ent = shannonEntropyBinary(active);
        const condEnt = conditionalEntropyOrder1(active);
        const lzc = lempelZivComplexityRatio(active);
        const regime = this._classifyRegime(active, ent, lzc, cpProb);
        const [trapScore, trapFlags] = this._computeTrapScore(active, cpProb);
        reasons.push(...trapFlags);

        const p1 = this._expertMarkovAdaptive(active);
        const p2 = this._expertRunHazard(active);
        const p3 = this._expertOscillator(active);
        const p4 = this._expertSpectralPeriod(active);
        const p5 = this._expertDiceKinematics();
        const p7 = this._expertBetaDrift();
        const p8 = this._expertEntropyMomentum(active, ent);
        const p9 = this._expertNgramLZ(active);
        const p10 = this._expertVolatilityRevert(active);
        const prelim = (p1 + p2 + p3 + p4 + p5 + p7 + p8 + p9 + p10) / 9.0;
        const p6 = this._expertAntiTrap(prelim, trapScore);

        const expertProbs = {
          markov_adaptive: round4(p1), run_hazard: round4(p2), oscillator: round4(p3),
          spectral_period: round4(p4), dice_kinematics: round4(p5), anti_trap: round4(p6),
          bayesian_beta_drift: round4(p7), entropy_gated_momentum: round4(p8),
          ngram_lz_match: round4(p9), volatility_revert: round4(p10)
        };
        this.prevExpertProbs = expertProbs;
        this.prevRegime = regime;

        const weights = this._computeHedgeWeights(regime);
        let pTai = 0.0;
        for (const k of EXPERT_NAMES) pTai += expertProbs[k] * weights[k];
        pTai = clamp(pTai, 0.01, 0.99);

        const votes = [];
        for (const k of EXPERT_NAMES) {
          if (k === 'anti_trap' && trapScore < 0.35) continue;
          const p = expertProbs[k];
          votes.push(p > 0.52 ? 1 : (p < 0.48 ? -1 : 0));
        }
        const nz = votes.filter(v => v !== 0);
        const consensus = nz.length ? nz.filter(v => v === (nz.reduce((a, b) => a + b, 0) >= 0 ? 1 : -1)).length / nz.length : 0.0;

        const edge = Math.abs(pTai - 0.5);
        const confidence = clamp((edge * 2.4 + clamp((1.0 - condEnt) * 1.4, 0.0, 0.45) * 0.4) * consensus * (1.0 - 0.45 * trapScore));

        // No-Skip Mode: always output T or X, preserve warning flags
        let lowConfidence = false;
        if (this.seq.length < 6) { reasons.push('WARMUP_SESSION'); lowConfidence = true; }
        if (regime === 'NOISE' && edge < 0.09) { reasons.push('HIGH_ENTROPY_NOISE_WARN'); lowConfidence = true; }
        if (cpProb > 0.55 && trapScore > 0.45) { reasons.push('TRAP_SHOCK_WARN'); lowConfidence = true; }
        if (consensus < this.minConsensusSkip) { reasons.push('EXPERT_CONFLICT_WARN'); lowConfidence = true; }
        if (edge < this.minEdgeSkip) { reasons.push('LOW_EDGE_WARN'); lowConfidence = true; }

        let action;
        if (Math.abs(pTai - 0.5) > 1e-6) action = pTai > 0.5 ? 'T' : 'X';
        else {
          const bestKey = [...EXPERT_NAMES].sort((a, b) => weights[b] - weights[a])[0];
          const bp = expertProbs[bestKey];
          action = Math.abs(bp - 0.5) > 1e-6 ? (bp > 0.5 ? 'T' : 'X') : ((active.reduce((a, b) => a + b, 0) / active.length) >= 0.5 ? 'T' : 'X');
        }

        const rw = {};
        for (const k of EXPERT_NAMES) rw[k] = round4(weights[k]);
        return {
          step: this.seq.length, event: this.events[this.events.length - 1], action,
          low_confidence: lowConfidence, p_tai: round4(pTai), p_xiu: round4(1.0 - pTai),
          confidence: round4(confidence), consensus: round4(consensus), regime,
          entropy_bits: round4(ent), cond_entropy_bits: round4(condEnt), lzc_ratio: round4(lzc),
          changepoint_prob: round4(cpProb), trap_score: round4(trapScore), active_window: active.length,
          runs_z: round4(waldWolfowitzRunsZ(active)), ac1: round4(autocorrelation(active, 1)),
          cur_run: currentRunLength(active), expert_probs: expertProbs, expert_weights: rw, reasons
        };
      }
    }

    // Multi-Scale Auto-Meta Brain (v4): runs 3 complete Siêu Lõi engines in parallel
    // + Online Temperature Calibration on ensemble logit
    class AISmart2MetaBrain {
      constructor() {
        this.keys = ['conservative', 'balanced', 'agile'];
        this.engines = this.keys.map(p => new AISmart2SuperCore({ profile: p }));
        this.metaLosses = [0.0, 0.0, 0.0];
        this.prevProbs = null;
        this.temp = 1.0; // Online calibration temperature
        this.prevLogit = null;
      }
      _logit(p) {
        const c = clamp(p, 0.02, 0.98);
        return Math.log(c / (1.0 - c));
      }
      pushRound(event) {
        const o = String(event.outcome || '').trim().toUpperCase();
        const y = o === 'T' ? 1 : 0;

        // 1. Update meta-engine losses & online calibration temperature from previous round
        if (this.prevProbs) {
          for (let i = 0; i < this.keys.length; i++) {
            const err = this.prevProbs[i] - y;
            this.metaLosses[i] = 0.85 * this.metaLosses[i] + err * err;
          }
        }
        if (this.prevLogit !== null) {
          const pCal = sigmoid(this.prevLogit / this.temp);
          const gradT = (pCal - y) * pCal * (1.0 - pCal) * (-this.prevLogit / (this.temp * this.temp));
          this.temp = clamp(this.temp - 0.15 * gradT, 0.65, 2.20);
        }

        // 2. Step all 3 engines
        const outs = this.engines.map(eng => eng.pushRound(event));
        this.prevProbs = outs.map(d => d.p_tai);

        // 3. Hedge weights over the 3 timescales
        const minL = Math.min(...this.metaLosses);
        const rawW = this.metaLosses.map(l => Math.exp(-3.0 * (l - minL)));
        const sumW = rawW.reduce((a, b) => a + b, 0) || 1;
        const mW = rawW.map(w => w / sumW);

        // Dominant sub-engine drives diagnostics/experts readout
        let bestIdx = 0;
        for (let i = 1; i < mW.length; i++) if (mW[i] > mW[bestIdx]) bestIdx = i;
        const base = { ...outs[bestIdx] };

        // Blend P(Tài) across all 3 engines + apply online temperature calibration
        let pRaw = 0.0;
        for (let i = 0; i < outs.length; i++) pRaw += mW[i] * outs[i].p_tai;
        const logitRaw = this._logit(pRaw);
        this.prevLogit = logitRaw;
        const pCal = clamp(sigmoid(logitRaw / this.temp), 0.02, 0.98);

        const edge = Math.abs(pCal - 0.5);
        const action = Math.abs(pCal - 0.5) > 1e-6 ? (pCal > 0.5 ? 'T' : 'X') : base.action;
        const lowConf = base.low_confidence || edge < 0.04;

        return {
          ...base,
          action,
          low_confidence: lowConf,
          p_tai: round4(pCal),
          p_xiu: round4(1.0 - pCal),
          meta_profile: this.keys[bestIdx],
          meta_weights: { conservative: round4(mW[0]), balanced: round4(mW[1]), agile: round4(mW[2]) },
          calib_temp: round4(this.temp)
        };
      }
    }

// =========================================================================
// Trạng thái engine — giống HTML: rawEvents (= store.sessions, theo thứ tự thêm vào) được đẩy lần lượt
// vào engine bằng pushRound. HTML dựng lại toàn bộ mỗi lần; server đẩy tăng dần phần mới
// (kết quả y hệt vì pushRound tuần tự) và dựng lại từ store.sessions khi khởi động.
// =========================================================================
let metaEngine = null;
let engineLast = null;
let engineKpi = null;
let seenIds = new Set();
let pendingEvents = [];

function resetEngineKpi() {
  engineKpi = {
    wins: 0,
    bets: 0,
    brierSum: 0,
    regPerf: Object.fromEntries(REGIME_LIST.map(r => [r, { w: 0, n: 0 }]))
  };
}

// Cùng phép tính với vòng lặp trong renderAll của HTML (decisions[i-1] dự đoán cho decisions[i]).
function feedEngine(ev) {
  const decision = metaEngine.pushRound(ev);

  if (engineLast) {
    const y = ev.outcome === 'T' ? 1 : 0;
    engineKpi.brierSum += Math.pow(engineLast.p_tai - y, 2);
    engineKpi.bets++;
    const hit = engineLast.action === ev.outcome;
    if (hit) engineKpi.wins++;
    const perf = engineKpi.regPerf[engineLast.regime];
    if (perf) {
      perf.n++;
      if (hit) perf.w++;
    }
  }

  engineLast = decision;
}

function ensureEngine() {
  if (metaEngine) return;

  metaEngine = new AISmart2MetaBrain();
  engineLast = null;
  resetEngineKpi();
  pendingEvents = [];
  seenIds = new Set(
    store.sessions.filter(e => e.id !== null && e.id !== undefined).map(e => Number(e.id))
  );
  for (const ev of store.sessions) feedEngine(ev);
}

function resetEngine() {
  metaEngine = null;
  engineLast = null;
  engineKpi = null;
  seenIds = new Set();
  pendingEvents = [];
}

// ingestApiList của HTML (rawEvents -> store.sessions, saveSession -> dirty), thêm bước xếp hàng cho engine.
    function ingestApiList(list) {
      if (!Array.isArray(list)) return 0;
      ensureEngine();
      let added = 0;
      for (const item of [...list].sort((a, b) => Number(a.id) - Number(b.id))) {
        const id = Number(item.id);
        if (!Number.isFinite(id) || seenIds.has(id)) continue;
        const dices = Array.isArray(item.dices) ? item.dices.map(Number) : [];
        const total = item.point !== undefined ? Number(item.point) : (dices.length === 3 ? dices[0] + dices[1] + dices[2] : null);
        const isTriple = dices.length === 3 && dices[0] === dices[1] && dices[1] === dices[2];
        const res = String(item.resultTruyenThong || item.result || (total !== null && total >= 11 ? 'TAI' : 'XIU')).toUpperCase();
        store.sessions.push({ id, outcome: (res === 'TAI' || res === 'T') ? 'T' : 'X', total, is_triple: isTriple, dices: dices.length === 3 ? dices : null });
        pendingEvents.push(store.sessions[store.sessions.length - 1]); seenIds.add(id); added++;
      }
      if (added > 0) dirty = true;
      return added;
    }

const toViLabel = (o) => (o === 'T' ? 'Tài' : 'Xỉu');

// =========================================================================
// ĐỌC LỊCH SỬ — giống fetchLiveData của HTML: gọi link gốc (5 giây), đọc json.list như ingestApiList của HTML.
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
    const json = await res.json();
    const incoming = json.list || json;
    if (!Array.isArray(incoming) || incoming.length === 0) throw new Error('Empty');
    return incoming;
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
    lastAnalysis: null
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
      : null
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
// Thêm ván mới từ API vào danh sách (ingestApiList của HTML: bỏ qua id đã thấy, giữ thứ tự thêm vào).
function rememberSessions(list) {
  ensureEngine();
  ingestApiList(list);
  if (store.sessions.length > MAX_SESSIONS) {
    store.sessions = store.sessions.slice(-MAX_SESSIONS);
    dirty = true;
  }
  return store.sessions;
}

// Đường dự phòng: gộp kết quả đã chốt của API gốc vào danh sách ván.
function mergeOutcomeIntoSessions(session) {
  const outcome = parseOutcome(session);
  if (!outcome) return;

  rememberSessions([{
    id: outcome.sessionId,
    dices: outcome.dice,
    point: outcome.total,
    result: outcome.total >= 11 ? 'TAI' : 'XIU'
  }]);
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
// Chốt phiên chờ (ghi lịch sử đối soát) rồi lấy dự đoán của engine cho ván kế tiếp:
// quyết định cuối cùng của AISmart2MetaBrain (action T/X) — No-Skip, ván nào cũng có dự đoán.
// =========================================================================
function processNewSessions(sessionsIn) {
  ensureEngine();

  // Đẩy các ván mới vào engine theo đúng thứ tự thêm vào (như recomputeEngine của HTML).
  for (const ev of pendingEvents) feedEngine(ev);
  pendingEvents = [];

  if (!sessionsIn || sessionsIn.length === 0 || !engineLast) return null;

  const hyp = store.hyp;
  const lastEvent = sessionsIn[sessionsIn.length - 1];
  const latestId = Number(lastEvent.id);
  const pending = hyp.pending;

  if (pending && latestId >= pending.targetId) {
    const settled = sessionsIn.find(e => Number(e.id) === pending.targetId);

    if (settled) {
      const actualLabel = toViLabel(settled.outcome);
      const hist = hyp.history;

      if (!pending.skipped && !hist.some(h => h.phien === pending.targetId)) {
        hist.unshift({
          phien: pending.targetId,
          prediction: pending.prediction,
          confidence: pending.confidence,
          bridge: pending.bridge,
          actual: actualLabel,
          win: actualLabel === pending.prediction
        });
        if (hist.length > 200) hist.length = 200;
      }

      settleObservation(pending.targetId, {
        result: actualLabel,
        dice: settled.dices || [],
        sum: settled.total
      });
    }

    hyp.pending = null;
    dirty = true;
  }

  const d = engineLast;
  const nextId = latestId + 1;

  if (!hyp.pending || hyp.pending.targetId !== nextId) {
    const label = toViLabel(d.action);
    const sidePct = Number(((d.action === 'T' ? d.p_tai : d.p_xiu) * 100).toFixed(1));
    const flag = d.low_confidence ? ' *' : '';

    hyp.pending = {
      targetId: nextId,
      prediction: label,
      confidence: sidePct,
      bridge: `SIÊU LÕI v4 · ${d.regime} · ${d.meta_profile}${flag}`
    };
    hyp.lastAnalysis = {
      targetId: nextId,
      skipped: false,
      prediction: label,
      confidence: sidePct,
      lowConfidence: d.low_confidence,
      reasons: d.reasons,
      step: d.step,
      regime: d.regime,
      metaProfile: d.meta_profile,
      metaWeights: d.meta_weights,
      calibTemp: d.calib_temp,
      pTai: d.p_tai,
      pXiu: d.p_xiu,
      engineConfidence: d.confidence,
      consensus: d.consensus,
      entropyBits: d.entropy_bits,
      condEntropyBits: d.cond_entropy_bits,
      lzcRatio: d.lzc_ratio,
      changepointProb: d.changepoint_prob,
      trapScore: d.trap_score,
      activeWindow: d.active_window,
      runsZ: d.runs_z,
      ac1: d.ac1,
      curRun: d.cur_run,
      expertProbs: d.expert_probs,
      expertWeights: d.expert_weights,
      reason: `Siêu Lõi v4 · ${d.regime} · Meta ${d.meta_profile} → ${label} (P(Tài) ${(d.p_tai * 100).toFixed(1)}%)${flag}`
    };

    addObservation(hyp.pending, { reason: hyp.lastAnalysis.reason });
  }

  dirty = true;
  return d;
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
      sourceField = fetched.source;
      sessions = rememberSessions(fetched.sessions);
    } else {
      // Dự phòng: gộp kết quả đã chốt từ API gốc vào danh sách đã lưu.
      const data = await fetchSource();

      mergeOutcomeIntoSessions(data.previousSession);
      mergeOutcomeIntoSessions(data.currentSession);

      sessions = store.sessions;
      sourceField = 'source.previous/current';
    }

    if (sessions.length < 4) {
      throw new Error('NO_SESSIONS: cần ít nhất 4 phiên để phân tích');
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
    store.lastWindowSize = sessions.length;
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
  resetEngine();
  store.hyp = freshHyp();
  store.lastSourceSession = null;
  store.algorithmVersion = ALGORITHM_VERSION;

  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: AI SMART 2.0 Siêu Lõi v4 (Multi-Scale Auto + Calibration). Đã xóa sạch dữ liệu cũ.`
  );
}

// KPI như renderAll của HTML: độ chính xác đoán 100% ván, Brier, hiệu quả theo regime, trạng thái engine.
function engineSummary() {
  if (!metaEngine || !engineKpi || !engineLast) return null;

  const { wins, bets, brierSum, regPerf } = engineKpi;
  const pct = (w, n) => (n ? `${((w / n) * 100).toFixed(1)}%` : null);

  return {
    so_van_trong_phien: store.sessions.length,
    do_chinh_xac: pct(wins, bets),
    thang: wins,
    so_van_da_doan: bets,
    brier_trung_binh: bets ? Number((brierSum / bets).toFixed(4)) : null,
    regime_hien_tai: engineLast.regime,
    meta_profile: engineLast.meta_profile,
    meta_weights: engineLast.meta_weights,
    nhiet_do_hieu_chuan: engineLast.calib_temp,
    hieu_qua_theo_regime: Object.fromEntries(
      Object.entries(regPerf).map(([name, st]) => [name, { dung: st.w, tong: st.n, ty_le: pct(st.w, st.n) }])
    )
  };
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
      thuat_toan: 'AI SMART 2.0 · Siêu Lõi v4 — Multi-Scale Auto-Meta + Online Temperature Calibration (No-Skip)',
      tong: hist.length,
      dung: wins,
      sai: losses,
      ty_le: hist.length ? `${((wins / hist.length) * 100).toFixed(1)}%` : '0.0%',
      chuoi_thua_hien_tai: getLossStreak(),
      sieu_loi_v4: engineSummary(),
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
    `Source polling interval: ${POLL_INTERVAL_MS}ms; Siêu Lõi v4; nguồn: history.list (dự phòng data.nextSession)`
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
