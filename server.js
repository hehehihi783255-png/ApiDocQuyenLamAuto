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
const ALGORITHM_VERSION = 20;
const MAX_SESSIONS = 200;

let dirty = false;

// =========================================================================
// DENIUS CORE v6.0 (mi_tom_fixed_1.html) — 8 tầng: Run Survival, Markov-1..4, Pattern Memory,
// Transition, Regime (+ Hurst, Adversarial, Foresight). Chép NGUYÊN VĂN từ file HTML.
// Cài đặt mặc định của HTML, không có quy tắc đảo / bẻ / bỏ qua nào khác.
// DUY NHẤT yêu cầu riêng: chốt dự đoán theo SỐ ĐÔNG của 8 tầng, chỉ bỏ phiên khi HÒA phiếu.
// =========================================================================
    const DENIUS_CORE = (() => {
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const opp = (c) => (c === 'T' ? 'X' : 'T');
      const toLabel = (c) => (c === 'T' ? 'Tài' : 'Xỉu');

      // ---------- SEQ PARSING ----------
      function parseSeq(seq) {
        const clean = String(seq || '').toUpperCase().replace(/[^TX]/g, '');
        const blocks = [];
        for (let i = 0; i < clean.length; i++) {
          if (!blocks.length || blocks[blocks.length - 1].dir !== clean[i]) {
            blocks.push({ dir: clean[i], len: 1, start: i });
          } else blocks[blocks.length - 1].len++;
        }
        const lens = blocks.map(b => b.len);
        return {
          raw: clean, blocks, lens,
          blockLens: lens,
          lensStr: lens.join('-'),
          blocksStr: lens.join('-'),
          startDir: blocks.length ? blocks[0].dir : '-',
          lastDir: blocks.length ? blocks[blocks.length - 1].dir : '-',
          lastLen: blocks.length ? blocks[blocks.length - 1].len : 0
        };
      }

      // ---------- SIGNAL 1: Beta-Binomial Run Survival ----------
      function runSurvival(seq) {
        const p = parseSeq(seq);
        const completed = p.lens.slice(0, -1);
        if (completed.length < 2) return { pCont: 0.5, nReach: 0, nSurv: 0, conf: 0, curLen: p.lastLen };
        const curLen = p.lastLen;
        const nReach = completed.filter(l => l >= curLen).length;
        const nSurv = completed.filter(l => l > curLen).length;
        const pCont = (nSurv + 1) / (nReach + 2);
        return { pCont, nReach, nSurv, conf: Math.min(1, (nReach + nSurv) / 5), curLen };
      }

      // ---------- SIGNAL 2-5: Markov Chains (orders 1-4) with recency decay ----------
      function markov(seq, order) {
        const n = seq.length;
        if (n <= order + 1) return { pT: 0.5, hits: 0, conf: 0 };
        const ctx = seq.slice(n - order);
        let tW = 0.5, xW = 0.5, hits = 0;
        for (let i = 0; i < n - order; i++) {
          if (seq.slice(i, i + order) === ctx) {
            const decay = Math.pow(0.93, n - order - 1 - i);
            if (seq[i + order] === 'T') tW += decay; else xW += decay;
            hits++;
          }
        }
        return { pT: tW / (tW + xW), hits, conf: Math.min(1, hits / 4) };
      }

      // ---------- SIGNAL 6: k-gram Pattern Memory ----------
      function patternMemory(seq, maxK = 7) {
        const n = seq.length;
        for (let k = Math.min(maxK, n - 2); k >= 2; k--) {
          const suf = seq.slice(n - k);
          let t = 0, x = 0;
          for (let i = 0; i < n - k; i++) {
            if (seq.slice(i, i + k) === suf) {
              if (seq[i + k] === 'T') t++; else x++;
            }
          }
          if (t + x >= 2) {
            return {
              pT: (t + 0.5) / (t + x + 1), k, t, x,
              conf: Math.min(1, (t + x) / 5),
              note: `Mẫu "${suf}" (${t + x}x): ${t}T / ${x}X`
            };
          }
        }
        return { pT: 0.5, k: 0, t: 0, x: 0, conf: 0, note: 'Chưa lặp đuôi ≥2 lần' };
      }

      // ---------- SIGNAL 7: Hurst Exponent (Persistence) ----------
      function hurstExponent(seq) {
        const n = seq.length;
        if (n < 25) return { H: 0.5, note: 'short' };
        const vals = seq.split('').map(c => c === 'T' ? 1 : 0);
        function varAtLag(lag) {
          let s = 0, c = 0;
          for (let i = 0; i < n - lag; i++) { const d = vals[i + lag] - vals[i]; s += d * d; c++; }
          return c > 0 ? s / c : 0;
        }
        const v1 = varAtLag(1), v4 = varAtLag(4), v12 = varAtLag(12);
        if (v1 === 0 || v4 === 0 || v12 === 0) return { H: 0.5, note: 'flat' };
        const h1 = 0.5 * Math.log(v4 / v1) / Math.log(4);
        const h2 = 0.5 * Math.log(v12 / v4) / Math.log(3);
        const H = clamp((h1 + h2) / 2, 0, 1);
        let note = 'random';
        if (H > 0.58) note = 'persistent (trend)';
        else if (H < 0.42) note = 'anti-persistent (revert)';
        return { H, note };
      }

      // ---------- SIGNAL 8: Transition Matrix (recency-weighted) ----------
      function transitionModel(seq) {
        const n = seq.length;
        if (n < 4) return { pT: 0.5, pTGivenT: 0.5, pTGivenX: 0.5, conf: 0 };
        const last = seq[n - 1];
        let tToT = 0.5, tToX = 0.5, xToT = 0.5, xToX = 0.5, tTot = 1, xTot = 1;
        for (let i = 0; i < n - 1; i++) {
          const decay = Math.pow(0.92, n - 2 - i);
          if (seq[i] === 'T') {
            if (seq[i + 1] === 'T') tToT += decay; else tToX += decay;
            tTot += decay;
          } else {
            if (seq[i + 1] === 'T') xToT += decay; else xToX += decay;
            xTot += decay;
          }
        }
        const pTGivenT = tToT / (tToT + tToX);
        const pTGivenX = xToT / (xToT + xToX);
        return { pT: last === 'T' ? pTGivenT : pTGivenX, pTGivenT, pTGivenX, conf: Math.min(1, (tTot + xTot) / 20) };
      }

      // ---------- REGIME DETECTION ----------
      function detectRegime(seq, parsed) {
        const n = seq.length;
        if (n < 12) return { regime: 'UNKNOWN', pT: 0.5, conf: 0, lag1: 0, entropy: 1 };
        const vals = seq.split('').map(c => c === 'T' ? 1 : 0);
        const p1 = vals.reduce((a, b) => a + b, 0) / n;
        const p0 = 1 - p1;
        const entropy = (p1 > 0 && p0 > 0) ? -(p1 * Math.log2(p1) + p0 * Math.log2(p0)) : 0;
        const mean = p1;
        let num = 0, den = 0;
        for (let i = 0; i < n; i++) den += (vals[i] - mean) ** 2;
        for (let i = 1; i < n; i++) num += (vals[i] - mean) * (vals[i - 1] - mean);
        const lag1 = den > 0 ? num / den : 0;
        const recentLens = parsed.lens.slice(-6);
        const avgRecentLen = recentLens.length ? recentLens.reduce((a, b) => a + b, 0) / recentLens.length : 2;
        let regime = 'BALANCED';
        if (lag1 > 0.28 && entropy < 0.985) regime = 'TRENDING';
        else if (lag1 < -0.28) regime = 'ALTERNATING';
        else if (avgRecentLen >= 3 && entropy < 0.99) regime = 'BLOCK_RHYTHM';
        else if (entropy > 0.992) regime = 'CHAOTIC';
        let pT = 0.5;
        const last = seq[n - 1];
        if (regime === 'TRENDING') pT = p1;
        else if (regime === 'ALTERNATING') pT = last === 'T' ? 0.35 : 0.65;
        else if (regime === 'BLOCK_RHYTHM') pT = last === 'T' ? 0.6 : 0.4;
        const conf = clamp(Math.abs(lag1) * 1.2 + (1 - entropy) * 0.8, 0, 1);
        return { regime, pT, conf, lag1, entropy, avgRecentLen };
      }

      // ---------- ADVERSARIAL BAIT DETECTION ----------
      function adversarialCheck(seq, parsed) {
        const n = seq.length;
        if (n < 20) return { bait: false, note: 'short' };
        const recentLens = parsed.lens.slice(-6);
        if (recentLens.length >= 4) {
          const veryRecent = recentLens.slice(-4);
          const allSame = veryRecent.every(v => v === veryRecent[0]);
          if (allSame && veryRecent[0] >= 2) {
            return { bait: true, note: `Khối ${veryRecent.join('-')} quá hoàn hảo - nghi bẫy` };
          }
        }
        return { bait: false, note: 'ok' };
      }

      // ---------- CANONICAL STRUCTURAL CLASSIFIER ----------
      function classify(seq, parsed) {
        const { raw, blocks, lens, lastDir, lastLen } = parsed;
        const n = raw.length, m = lens.length;
        const subFeatures = [];
        if (n < 3) return { ...parsed, label: 'INSUFFICIENT', confirmed: false, detail: 'Chưa đủ dữ liệu (<3 phiên)', subFeatures };

        // Reversal after long block
        if (lastLen === 1 && m >= 2 && lens[m - 2] >= 3) {
          const prev = lens[m - 2];
          subFeatures.push(`Đảo sau bệt ${prev}`);
          return { ...parsed, label: 'REVERSAL', confirmed: false, detail: `Đảo chiều sau bệt ${prev} (${blocks[m - 2].dir}→${lastDir})`, subFeatures };
        }

        // Long bet
        if (lastLen >= 4) {
          subFeatures.push(lastLen >= 6 ? `Bệt dài ${lastLen}` : `Bệt ${lastLen}`);
          return { ...parsed, label: 'BET_' + lastDir, confirmed: true, detail: `Bệt ${lastDir} độ dài ${lastLen}`, subFeatures };
        }

        // Ping-pong
        let altLen = 1;
        for (let i = n - 1; i > 0; i--) { if (raw[i] !== raw[i - 1]) altLen++; else break; }
        if (altLen >= 3) {
          const confirmed = altLen >= 4;
          if (altLen >= 5) subFeatures.push(`Ping-pong ${altLen}`);
          return { ...parsed, label: 'PINGPONG_1_1', confirmed, detail: `Ping-pong ${altLen} nhịp ${confirmed ? 'đã xác nhận' : 'đang hình thành'}`, subFeatures };
        }

        // Uniform blocks k-k
        for (let k = 2; k <= 6; k++) {
          if (m >= 3 && lens[m - 1] === k && lens[m - 2] === k) {
            let cnt = 2;
            for (let j = m - 3; j >= 0 && lens[j] === k; j--) cnt++;
            subFeatures.push(`Khối đều ${k}-${k} (${cnt} khối)`);
            return { ...parsed, label: `BLOCK_${k}_${k}`, confirmed: cnt >= 3, detail: `Khối ${k}-${k} × ${cnt}`, subFeatures };
          }
          if (m >= 3 && lastLen < k && lens[m - 2] === k && lens[m - 3] === k) {
            subFeatures.push(`Đang nối ${k}-${k} (${lastLen}/${k})`);
            return { ...parsed, label: `BLOCK_${k}_${k}`, confirmed: true, detail: `Nối khối ${k}-${k} (tay ${lastLen}/${k})`, subFeatures };
          }
        }

        // Stairs
        if (m >= 3) {
          const t3 = lens.slice(-3);
          if (t3[0] + 1 === t3[1] && t3[1] + 1 === t3[2]) {
            subFeatures.push(`Tăng dần ${t3.join('-')}`);
            return { ...parsed, label: 'STAIRS_UP', confirmed: false, detail: `Tăng dần ${t3.join('-')}`, subFeatures };
          }
          if (t3[0] - 1 === t3[1] && t3[1] - 1 === t3[2] && t3[2] >= 1) {
            subFeatures.push(`Giảm dần ${t3.join('-')}`);
            return { ...parsed, label: 'STAIRS_DOWN', confirmed: false, detail: `Giảm dần ${t3.join('-')}`, subFeatures };
          }
        }

        // Repeating block pattern (mixed)
        for (let p = 2; p <= 4; p++) {
          if (m >= p * 2) {
            const c1 = lens.slice(m - p * 2, m - p);
            const c2 = lens.slice(m - p);
            let eq = true;
            for (let i = 0; i < p; i++) if (c1[i] !== c2[i]) { eq = false; break; }
            if (eq && new Set(c2).size > 1) {
              subFeatures.push(`Chu kỳ ${c2.join('-')}`);
              return { ...parsed, label: 'BLOCK_PATTERN', confirmed: true, detail: `Chu kỳ khối ${c2.join('-')}`, subFeatures };
            }
          }
        }

        // Repeat pattern (exact sequence repeat)
        for (let pLen = 2; pLen <= 5; pLen++) {
          if (n >= pLen * 2) {
            const s1 = raw.slice(n - pLen * 2, n - pLen);
            const s2 = raw.slice(n - pLen);
            if (s1 === s2 && new Set(s2).size === 2) {
              subFeatures.push(`Lặp ${pLen} (${s2})`);
              return { ...parsed, label: `REPEAT_${pLen}`, confirmed: true, detail: `Lặp chu kỳ ${s2}`, subFeatures };
            }
          }
        }

        // Mirror / palindrome
        if (n >= 6) {
          const s6 = raw.slice(-6);
          if (s6 === s6.split('').reverse().join('') && new Set(s6).size === 2) {
            subFeatures.push(`Đối xứng ${s6}`);
            return { ...parsed, label: 'MIRROR', confirmed: true, detail: `Đối xứng ${s6}`, subFeatures };
          }
        }

        // Short bet
        if (lastLen === 2 || lastLen === 3) {
          subFeatures.push(`Bệt ngắn ${lastLen}`);
          return { ...parsed, label: 'BET_' + lastDir, confirmed: false, detail: `Bệt ngắn ${lastLen}`, subFeatures };
        }

        // Chaos / noise
        const recentDistinct = new Set(lens.slice(-5)).size;
        if (recentDistinct >= 4) {
          subFeatures.push('Đa nhịp');
          return { ...parsed, label: 'CHAOTIC', confirmed: false, detail: 'Đa nhịp / biến động mạnh', subFeatures };
        }
        return { ...parsed, label: 'NOISE', confirmed: false, detail: 'Nhiễu nhẹ', subFeatures };
      }

      // ---------- MAIN: BAYESIAN ENSEMBLE PREDICT ----------
      function predict(sessions) {
        const seq = sessions.map(s => s.result === 'Tài' ? 'T' : 'X').join('');
        const n = seq.length;
        const parsed = parseSeq(seq);
        const canon = classify(seq, parsed);

        if (n < 4) {
          return {
            prediction: 'Tài', confidence: 52, probT: 0.52, agree: 0, agreeTotal: 0,
            regime: { regime: 'UNKNOWN', pT: 0.5, conf: 0, lag1: 0, entropy: 1 },
            hurst: { H: 0.5, note: 'short' }, adversarial: { bait: false, note: 'short' },
            actionMode: 'ĐIỂM DỪNG', isSkip: true, canon, foresight: [], skillCards: []
          };
        }

        // Compute all 8 signals
        const sigRun = runSurvival(seq);
        const sigM1 = markov(seq, 1);
        const sigM2 = markov(seq, 2);
        const sigM3 = markov(seq, 3);
        const sigM4 = markov(seq, 4);
        const sigPat = patternMemory(seq);
        const sigTrans = transitionModel(seq);
        const sigRegime = detectRegime(seq, parsed);
        const hurst = hurstExponent(seq);
        const adversarial = adversarialCheck(seq, parsed);

        const last = seq[n - 1];
        const runPT = last === 'T' ? sigRun.pCont : (1 - sigRun.pCont);

        // Build weighted ensemble (Bayesian model averaging)
        const models = [
          { name: 'Run Survival', pT: runPT, w: sigRun.conf * 0.16, note: `${sigRun.nSurv}/${sigRun.nReach} survive L${sigRun.curLen}` },
          { name: 'Markov-1', pT: sigM1.pT, w: sigM1.conf * 0.14, note: `ctx "${seq.slice(-1)}"` },
          { name: 'Markov-2', pT: sigM2.pT, w: sigM2.conf * 0.13, note: `ctx "${seq.slice(-2)}"` },
          { name: 'Markov-3', pT: sigM3.pT, w: sigM3.conf * 0.10, note: `ctx "${seq.slice(-3)}"` },
          { name: 'Markov-4', pT: sigM4.pT, w: sigM4.conf * 0.08, note: `ctx "${seq.slice(-4)}"` },
          { name: 'Pattern Memory', pT: sigPat.pT, w: sigPat.conf * 0.17, note: sigPat.note },
          { name: 'Transition', pT: sigTrans.pT, w: sigTrans.conf * 0.12, note: `T→T ${(sigTrans.pTGivenT * 100).toFixed(0)}% | X→T ${(sigTrans.pTGivenX * 100).toFixed(0)}%` },
          { name: 'Regime', pT: sigRegime.pT, w: sigRegime.conf * 0.10, note: sigRegime.regime }
        ];

        // Hurst adjustments
        if (hurst.H > 0.6) {
          const tm = models.find(m => m.name === 'Transition'); if (tm) tm.w *= 1.3;
          const rm = models.find(m => m.name === 'Run Survival'); if (rm) rm.w *= 1.2;
        } else if (hurst.H < 0.4) {
          const pm = models.find(m => m.name === 'Pattern Memory'); if (pm) pm.w *= 1.3;
        }

        // Adversarial penalty
        const baitMult = adversarial.bait ? 0.7 : 1.0;

        // Bayesian combine
        let totalW = 0, sumPT = 0;
        for (const m of models) { if (m.w > 0) { totalW += m.w; sumPT += m.pT * m.w; } }
        const combinedPT = totalW > 0 ? sumPT / totalW : 0.5;

        // Consensus
        const strongSignals = models.filter(m => m.w > 0.05);
        const predT = combinedPT >= 0.5;
        const agree = strongSignals.filter(m => (m.pT >= 0.5) === predT).length;
        const agreeRate = strongSignals.length > 0 ? agree / strongSignals.length : 0.5;

        // Calibrated confidence
        const rawDev = Math.abs(combinedPT - 0.5) * 2;
        const sampleConf = Math.min(1, n / 25);
        const agreeBonus = (agreeRate - 0.5) * 0.15;
        const regimeConf = sigRegime.regime === 'CHAOTIC' ? 0.6 : (sigRegime.regime === 'UNKNOWN' ? 0.7 : 1.0);
        const finalConf = clamp(0.50 + rawDev * 0.35 * sampleConf * regimeConf * baitMult + agreeBonus, 0.50, 0.93);

        const predLabel = combinedPT >= 0.5 ? 'Tài' : 'Xỉu';

        // Action mode
        let actionMode = 'THEO CẦU';
        if (canon.label === 'CHAOTIC' || canon.label === 'INSUFFICIENT') actionMode = 'ĐIỂM DỪNG';
        else if (canon.label === 'REVERSAL' || canon.label === 'PHASE_CHANGE' || canon.label === 'BREAK') actionMode = 'CHUYỂN CẦU';
        else if (canon.label.startsWith('BET_') && sigRun.pCont < 0.45) actionMode = 'BẺ CẦU';
        else if (sigRegime.regime === 'CHAOTIC') actionMode = 'CHUYỂN CẦU';

        // Stop condition
        const isSkip = (sigRegime.regime === 'CHAOTIC' && finalConf < 0.66) || finalConf < 0.55;

        // Foresight (2-step)
        const seqT = seq + 'T', seqX = seq + 'X';
        const afterT_m1 = markov(seqT, 1), afterT_m2 = markov(seqT, 2);
        const afterX_m1 = markov(seqX, 1), afterX_m2 = markov(seqX, 2);
        const afterTPT = afterT_m1.pT * 0.6 + afterT_m2.pT * 0.4;
        const afterXPT = afterX_m1.pT * 0.6 + afterX_m2.pT * 0.4;
        const foresight = [
          { ifOutcome: 'TÀI', nextPred: afterTPT >= 0.5 ? 'Tài' : 'Xỉu', conf: Math.round(Math.abs(afterTPT - 0.5) * 100 + 50), bridge: `Nếu ra T → xu hướng ${afterTPT >= 0.5 ? 'tiếp Tài' : 'bẻ Xỉu'}` },
          { ifOutcome: 'XỈU', nextPred: afterXPT >= 0.5 ? 'Tài' : 'Xỉu', conf: Math.round(Math.abs(afterXPT - 0.5) * 100 + 50), bridge: `Nếu ra X → xu hướng ${afterXPT >= 0.5 ? 'bẻ Tài' : 'tiếp Xỉu'}` }
        ];

        const skillCards = models.map(m => ({
          title: m.name,
          status: m.pT >= 0.55 ? 'Tài' : (m.pT <= 0.45 ? 'Xỉu' : 'Chờ'),
          conf: Math.round(m.pT * 100),
          note: m.note,
          active: m.w > 0.05
        }));

        return {
          prediction: predLabel, probT: combinedPT, confidence: Math.round(finalConf * 100),
          agree, agreeTotal: strongSignals.length, actionMode, canon,
          runSurvival: sigRun, regime: sigRegime, hurst, adversarial,
          models, isSkip, foresight, skillCards
        };
      }

      return { predict };
    })();


    // =========================================================================
    // DỰ ĐOÁN THEO SỐ ĐÔNG: đếm 8 tầng như trong giao diện HTML — tầng hiện "Tài" = 1 phiếu Tài,
    // "Xỉu" = 1 phiếu Xỉu, "Chờ" không có phiếu. Bên nhiều phiếu hơn thì chốt bên đó.
    // Chỉ khi HÒA phiếu mới bỏ phiên (isSkip). Không còn điều kiện bỏ qua nào khác.
    // Phần trăm của bên được chốt lấy từ xác suất của HTML (probTaiPct / probXiuPct).
    // =========================================================================
    function predictMajority(sessions) {
      const res = DENIUS_CORE.predict(sessions);
      let tai = 0, xiu = 0;
      for (const card of res.skillCards) {
        if (card.status === 'Tài') tai++;
        else if (card.status === 'Xỉu') xiu++;
      }
      const tie = tai === xiu;
      const prediction = tai > xiu ? 'Tài' : (xiu > tai ? 'Xỉu' : res.prediction);
      const probTaiPct = res.prediction === 'Tài' ? res.confidence : 100 - res.confidence;
      const confidence = prediction === 'Tài' ? probTaiPct : 100 - probTaiPct;
      return { ...res, prediction, confidence, isSkip: tie, voteTai: tai, voteXiu: xiu };
    }

    function computeBreakRadar(seq, canon) {
      const blocks = canon.blockLens || [];
      const completed = blocks.length > 1 ? blocks.slice(0, -1) : blocks;
      const curRun = canon.lastLen || 1;
      const avgLen = completed.length ? completed.reduce((a, b) => a + b, 0) / completed.length : 2.0;
      const maxLen = completed.length ? Math.max(...completed) : curRun;
      function hazardAt(L) {
        let reached = 0, broke = 0;
        for (const bl of completed) { if (bl >= L) { reached++; if (bl === L) broke++; } }
        return (broke + 1.5) / (reached + 3.0);
      }
      let hCur = hazardAt(curRun), hNext = hazardAt(curRun + 1);
      if (canon.label === 'PINGPONG_1_1' && curRun === 1) hCur = clamp2(hCur + 0.22, 0.55, 0.90);
      else if (canon.label.startsWith('BLOCK_')) {
        const mm = canon.label.match(/^BLOCK_(\d+)_\1$/);
        if (mm) {
          const target = Number(mm[1]);
          if (curRun === target) hCur = clamp2(hCur + 0.24, 0.62, 0.92);
          else if (curRun < target) { hCur = clamp2(hCur - 0.16, 0.15, 0.55); hNext = clamp2(hNext + 0.22, 0.58, 0.90); }
        }
      } else if (canon.label === 'BET_T' || canon.label === 'BET_X') {
        if (curRun >= Math.max(4, Math.ceil(avgLen + 1.5))) hCur = clamp2(hCur + 0.14, 0.55, 0.92);
      }
      const estBreakAt = Math.max(curRun, Math.round(avgLen + 0.4));
      const handsLeft = Math.max(0, estBreakAt - curRun);
      let level = 'AN TOÀN', levelCls = 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35', barCls = 'bg-emerald-400', etaText = `Còn ~${Math.max(1, handsLeft)} tay nữa dễ đổi chiều`;
      if (hCur >= 0.64) { level = 'BẺ SỚM'; levelCls = 'bg-rose-500/20 text-rose-300 border-rose-400/40'; barCls = 'bg-rose-400'; etaText = `Điểm gãy ngay tay #${curRun + 1}`; }
      else if (hCur >= 0.48) { level = 'CHUẨN BỊ GÃY'; levelCls = 'bg-amber-500/20 text-amber-300 border-amber-400/40'; barCls = 'bg-amber-400'; etaText = `Sắp chạm điểm gãy quanh tay #${curRun + (handsLeft || 1)}`; }
      return { hCurPct: Math.round(hCur * 100), hNextPct: Math.round(hNext * 100), curRun, avgLen: Number(avgLen.toFixed(1)), maxLen, level, levelCls, barCls, etaText, preBreakAlert: hCur >= 0.64 };
    }
    function clamp2(v, min, max) { return Math.max(min, Math.min(max, v)); }

    function computeSeqStats(seq) {
      const n = seq.length;
      if (n < 6) return { entropy: 1.0, lag1: 0, lag2: 0, lag3: 0, regime: 'CHƯA ĐỦ MẪU' };
      const vals = seq.split('').map(c => c === 'T' ? 1 : 0);
      const p1 = vals.reduce((a, b) => a + b, 0) / n;
      const p0 = 1 - p1;
      const entropy = (p1 > 0 && p0 > 0) ? -(p1 * Math.log2(p1) + p0 * Math.log2(p0)) : 0;
      function autocorr(lag) {
        if (n <= lag + 2) return 0;
        const m = vals.reduce((a, b) => a + b, 0) / n;
        let num = 0, den = 0;
        for (let i = 0; i < n; i++) den += (vals[i] - m) ** 2;
        if (den === 0) return 0;
        for (let i = lag; i < n; i++) num += (vals[i] - m) * (vals[i - lag] - m);
        return num / den;
      }
      const lag1 = autocorr(1), lag2 = autocorr(2), lag3 = autocorr(3);
      let regime = 'CÂN BẰNG';
      if (lag1 >= 0.30) regime = 'XU HƯỚNG BỆT';
      else if (lag1 <= -0.30) regime = 'DAO ĐỘNG 1-1';
      else if (Math.abs(lag2) >= 0.32 || Math.abs(lag3) >= 0.32) regime = 'CHU KỲ KHỐI';
      else if (entropy >= 0.985 && Math.abs(lag1) < 0.15) regime = 'GẦN NGẪU NHIÊN';
      return { entropy, lag1, lag2, lag3, regime };
    }

    function evalPatternMemory(seq) {
      const n = seq.length;
      if (n < 6) return { k: 0, t: 0, x: 0, total: 0, note: 'Thiếu dữ liệu' };
      for (let k = Math.min(7, n - 2); k >= 2; k--) {
        const suf = seq.slice(n - k);
        let t = 0, x = 0;
        for (let i = 0; i < n - k; i++) { if (seq.slice(i, i + k) === suf) { if (seq[i + k] === 'T') t++; else x++; } }
        if (t + x >= 2) return { k, t, x, total: t + x, note: `Mẫu "${suf}" (${t + x}x): ${t}T / ${x}X` };
      }
      return { k: 0, t: 0, x: 0, total: 0, note: 'Chưa lặp đuôi ≥2 lần' };
    }

    // ============================================================
    // ANALYZE WRAPPER (integrates DENIUS_CORE with UI)
    // ============================================================
    function analyze(sessions, skipTree = false) {
      const res = predictMajority(sessions);
      const latest = sessions[sessions.length - 1];
      const nextId = latest.id + 1;
      const isSkip = res.isSkip;

      let gate = { label: `${res.actionMode} • ${res.agree}/${res.agreeTotal} TẦNG`, cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40', skip: false };
      if (isSkip) gate = { label: `HÒA PHIẾU ${res.voteTai}-${res.voteXiu} (CHỜ)`, cls: 'bg-slate-800 text-slate-300 border-slate-700', skip: true };
      else if (res.actionMode === 'BẺ CẦU') gate = { label: 'BẺ CẦU ĐÚNG LÚC', cls: 'bg-rose-500/20 text-rose-300 border-rose-400/40', skip: false };
      else if (res.actionMode === 'CHUYỂN CẦU') gate = { label: 'CHUYỂN CẦU ĐÚNG LÚC', cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40', skip: false };
      else if (res.confidence >= 78) gate = { label: 'THEO CẦU CHUẨN VIP', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40', skip: false };

      const fullSeq = sessions.map(s => s.result === 'Tài' ? 'T' : 'X').join('');
      const radar = computeBreakRadar(fullSeq, res.canon);
      const seqStats = computeSeqStats(fullSeq);
      const patMem = evalPatternMemory(fullSeq);

      // 2-step tree (TT / TX / XT / XX)
      let foresightTree = [];
      if (!skipTree) {
        const seq = fullSeq;
        const paths = [
          { path: 'T → T', seq: seq + 'TT', dir: 'T' },
          { path: 'T → X', seq: seq + 'TX', dir: 'X' },
          { path: 'X → T', seq: seq + 'XT', dir: 'T' },
          { path: 'X → X', seq: seq + 'XX', dir: 'X' }
        ];
        foresightTree = paths.map(p => {
          const sub = [];
          for (let i = 0; i < seq.length; i++) sub.push({ result: seq[i] === 'T' ? 'Tài' : 'Xỉu' });
          for (let i = 0; i < p.seq.length - seq.length; i++) sub.push({ result: p.seq[seq.length + i] === 'T' ? 'Tài' : 'Xỉu' });
          const r = predictMajority(sub.map((s, i) => ({ id: i + 1, result: s.result, dice: null, sum: 0 })));
          return { path: p.path, nextPred: r.prediction, conf: r.confidence, label: r.canon.label, mode: r.actionMode };
        });
      }

      return {
        prediction: res.prediction,
        confidence: res.confidence,
        probTaiPct: res.prediction === 'Tài' ? res.confidence : 100 - res.confidence,
        probXiuPct: res.prediction === 'Tài' ? 100 - res.confidence : res.confidence,
        actionMode: res.actionMode,
        tierName: `${res.agree}/${res.agreeTotal} Tầng Đồng Thuận`,
        bridgeLabel: isSkip ? 'HÒA PHIẾU' : res.canon.label,
        gate,
        isSkip,
        isBreakAlert: radar.preBreakAlert || res.adversarial.bait || res.actionMode === 'BẺ CẦU' || res.actionMode === 'CHUYỂN CẦU',
        reason: isSkip
          ? `Hòa phiếu ${res.voteTai} Tài - ${res.voteXiu} Xỉu giữa các tầng — không chốt dự đoán phiên này.`
          : `[${res.actionMode}] ${res.canon.detail} • Regime ${res.regime.regime} • Hurst ${res.hurst.H.toFixed(2)} • ${res.agree}/${res.agreeTotal} đồng thuận → số đông ${res.voteTai} Tài - ${res.voteXiu} Xỉu → ${res.prediction} (${res.confidence}%).`,
        canon: res.canon,
        radar,
        seqStats,
        patMem,
        skillCards: res.skillCards,
        foresight: res.foresight,
        foresightTree
      };
    }

    function runWalkForward(sessions) {
      if (sessions.length < 10) return { total: 0, wins: 0, rate: 0, maxLoss: 0, skipped: 0 };
      let wins = 0, total = 0, skipped = 0, curLoss = 0, maxLoss = 0;
      const startIdx = Math.min(6, Math.floor(sessions.length / 2));
      for (let i = startIdx; i < sessions.length; i++) {
        const pred = analyze(sessions.slice(0, i), true);
        if (pred.isSkip) { skipped++; continue; }
        total++;
        if (pred.prediction === sessions[i].result) { wins++; curLoss = 0; }
        else { curLoss++; if (curLoss > maxLoss) maxLoss = curLoss; }
      }
      return { total, wins, rate: total > 0 ? (wins / total) * 100 : 0, maxLoss, skipped };
    }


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
          dice = [Number(item.d1 ?? item.Dice1 ?? item.firstDice), Number(item.d2 ?? item.Dice2 ?? item.secondDice), Number(item.d3 ?? item.Dice3 ?? item.thirdDice)];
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
        parsed.push({ id: Number.isFinite(id) ? id : i + 1, dice: Array.isArray(dice) && dice.length === 3 ? dice : null, sum, result });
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
    lastBacktest: value.lastBacktest && typeof value.lastBacktest === 'object'
      ? value.lastBacktest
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
// processNewSessions của HTML — cùng thứ tự: chốt phiên chờ (ghi lịch sử đối soát, phiên hòa phiếu
// không tính), phân tích DENIUS CORE theo số đông, tạo dự đoán cho phiên kế tiếp, chạy walk-forward.
// =========================================================================
function processNewSessions(sessionsIn) {
  if (!sessionsIn || !sessionsIn.length) return null;

  const hyp = store.hyp;
  const sessions = sessionsIn.slice(-120);
  const latest = sessions[sessions.length - 1];
  const pending = hyp.pending;

  if (pending && latest.id >= pending.targetId) {
    const hist = hyp.history;

    if (!pending.skipped) {
      const settled = sessions.find(s => s.id === pending.targetId) || latest;
      const win = settled.result === pending.prediction;

      if (!hist.some(h => h.phien === pending.targetId)) {
        hist.unshift({
          phien: pending.targetId,
          prediction: pending.prediction,
          confidence: pending.confidence,
          bridge: pending.bridge,
          actual: settled.result,
          win
        });
        if (hist.length > 100) hist.length = 100;
      }
    }

    settleObservation(pending.targetId, sessions.find(s => s.id === pending.targetId) || latest);
    hyp.pending = null;
    dirty = true;
  }

  const analysis = analyze(sessions);
  const nextId = latest.id + 1;

  if (!hyp.pending || hyp.pending.targetId !== nextId) {
    hyp.pending = {
      targetId: nextId,
      prediction: analysis.prediction,
      confidence: analysis.confidence,
      bridge: `${analysis.canon.label} (${analysis.actionMode})`,
      skipped: analysis.isSkip
    };
    hyp.lastAnalysis = {
      targetId: nextId,
      skipped: analysis.isSkip,
      prediction: analysis.prediction,
      confidence: analysis.confidence,
      probTaiPct: analysis.probTaiPct,
      probXiuPct: analysis.probXiuPct,
      actionMode: analysis.actionMode,
      tierName: analysis.tierName,
      bridge: analysis.bridgeLabel,
      gate: analysis.gate.label,
      reason: analysis.reason,
      skills: analysis.skillCards.map(t => ({
        title: t.title,
        status: t.status,
        conf: t.conf,
        note: t.note,
        active: t.active
      })),
      hoa_phieu: analysis.isSkip,
      votes: {
        Tai: analysis.skillCards.filter(c => c.status === 'Tài').length,
        Xiu: analysis.skillCards.filter(c => c.status === 'Xỉu').length,
        Cho: analysis.skillCards.filter(c => c.status === 'Chờ').length
      },
      foresight: analysis.foresight,
      foresightTree: analysis.foresightTree
    };
    addObservation(hyp.pending, analysis);
  }

  hyp.lastBacktest = runWalkForward(sessions);
  dirty = true;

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
  store.hyp = freshHyp();
  store.lastSourceSession = null;
  store.algorithmVersion = ALGORITHM_VERSION;

  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: DENIUS CORE (8 tầng, chốt theo số đông). Đã xóa sạch dữ liệu cũ.`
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
      thuat_toan: 'DENIUS CORE v6.0 — 8 tầng phân tích, chốt theo số đông (chỉ bỏ phiên khi hòa phiếu)',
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
    `Source polling interval: ${POLL_INTERVAL_MS}ms; DENIUS CORE; nguồn: history.list (dự phòng data.nextSession)`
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
