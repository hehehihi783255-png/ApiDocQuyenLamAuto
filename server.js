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
const ALGORITHM_VERSION = 18;
const MAX_SESSIONS = 200;
// Cài đặt MẶC ĐỊNH của HTML GEMINI HYDROGEN (state.sniperMode = false, state.sniperThreshold = 72).
// Không có nút bật/tắt, không có quy tắc nào khác.
const SNIPER_MODE = false;
const SNIPER_THRESHOLD = 72;

let dirty = false;

// =========================================================================
// GEMINI HYDROGEN — Bộ Não Phân Tích Cầu Chuẩn Hóa: chép NGUYÊN VĂN từ file HTML
// (classifyBridge, evalBreakModule, evalMarkovModule, evalPhysicsModule, corePredict,
// analyze với Tiền Cầu 2 Nhánh, runWalkForward). Không sửa chữ nào.
// =========================================================================
    const GEMINI_HYDROGEN = (() => {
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

      // ------------------------------------------------------------------
      // SECTION 10: CANONICAL 4-FIELD STRUCTURE & BLOCK PARSER
      // ------------------------------------------------------------------
      function parseBlocks(seq) {
        const clean = String(seq || '').toUpperCase().replace(/[^TX]/g, '');
        const blocks = [];
        for (let i = 0; i < clean.length; i++) {
          const ch = clean[i];
          if (!blocks.length || blocks[blocks.length - 1].dir !== ch) {
            blocks.push({ dir: ch, len: 1 });
          } else {
            blocks[blocks.length - 1].len++;
          }
        }
        return {
          raw: clean,
          blocks,
          blockLens: blocks.map(b => b.len),
          blocksStr: blocks.map(b => b.len).join('-'),
          startDir: blocks.length ? blocks[0].dir : '-',
          lastDir: blocks.length ? blocks[blocks.length - 1].dir : '-',
          lastLen: blocks.length ? blocks[blocks.length - 1].len : 0
        };
      }

      function arraysEqual(a, b) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
      }

      function invertTX(s) {
        return s.split('').map(c => (c === 'T' ? 'X' : 'T')).join('');
      }

      // ------------------------------------------------------------------
      // SECTIONS 1-10: UNIFIED CANONICAL CLASSIFIER (SINGLE PRIMARY LABEL)
      // ------------------------------------------------------------------
      function classifyBridge(seq) {
        const parsed = parseBlocks(seq);
        const { raw, blocks, blockLens, blocksStr, startDir, lastDir, lastLen } = parsed;
        const n = raw.length;
        const m = blockLens.length;
        const subFeatures = [];

        if (n < 3) {
          return {
            ...parsed,
            label: 'INSUFFICIENT',
            confirmed: false,
            nextDir: null,
            strength: 0,
            detail: 'Chưa đủ dữ liệu (<3 phiên)',
            subFeatures: ['Chưa đủ dữ liệu']
          };
        }

        // Helper: alternating tail length (1-1)
        let altLen = 1;
        for (let i = n - 1; i > 0; i--) {
          if (raw[i] !== raw[i - 1]) altLen++;
          else break;
        }

        // Collect secondary structural traits without duplicating primary label
        if (m >= 2 && blockLens[m - 1] >= 3 && blockLens[m - 2] >= 3) {
          subFeatures.push(`Bệt nối bệt (${blockLens[m - 2]}-${blockLens[m - 1]})`);
        }
        if (m >= 3 && blockLens[m - 1] >= 2 && blockLens[m - 2] === 1 && blockLens[m - 3] >= 3) {
          subFeatures.push(`Bệt đứt (${blockLens[m - 3]}-1-${blockLens[m - 1]})`);
        }

        // 1. CHECK BREAK / REVERSAL AT TAIL (Section 6)
        // Reversal after long bet (e.g. TTTT-X or TTT-X)
        if (lastLen === 1 && m >= 2 && blockLens[m - 2] >= 3) {
          const prevBet = blockLens[m - 2];
          subFeatures.push(prevBet >= 5 ? `Đảo chiều sau bệt dài (${prevBet}→1)` : `Đảo chiều sau bệt (${prevBet}→1)`);
          // Check if it was a break of 2-2 or 3-3 or phase change
          if (m >= 4 && blockLens[m - 3] === 1 && blockLens[m - 4] === 1) {
            subFeatures.push('Chuyển bệt sang đảo / đổi pha');
          }
          return {
            ...parsed,
            label: 'REVERSAL',
            confirmed: false,
            nextDir: lastDir, // Do not blindly assume return to old bet
            strength: prevBet >= 5 ? 0.62 : 0.56,
            detail: `Đảo chiều sau bệt ${prevBet} (${blocks[m - 2].dir}→${lastDir})`,
            subFeatures
          };
        }

        // Break of uniform 2-2, 3-3, or Ping-Pong (e.g. TXTX-TT, TT-XX-TTT, TTT-XXX-TT)
        if (m >= 5) {
          const prev3 = blockLens.slice(m - 4, m - 1);
          if (prev3.every(v => v === 1) && lastLen === 2) {
            subFeatures.push('Gãy ping-pong (1-1-1→2)');
            return {
              ...parsed,
              label: 'BREAK',
              confirmed: false,
              nextDir: null,
              strength: 0.45,
              detail: 'Gãy nhịp PINGPONG_1_1 thành khối 2',
              subFeatures
            };
          }
        }
        if (m >= 4 && blockLens[m - 2] === 2 && blockLens[m - 3] === 2 && lastLen >= 3) {
          subFeatures.push(`Gãy nhịp 2-2 (2-2→${lastLen})`);
          return {
            ...parsed,
            label: 'BREAK',
            confirmed: false,
            nextDir: null,
            strength: 0.48,
            detail: `Gãy nhịp BLOCK_2_2 (lên ${lastLen})`,
            subFeatures
          };
        }
        if (m >= 4 && blockLens[m - 2] === 3 && blockLens[m - 3] === 3 && lastLen >= 4) {
          subFeatures.push(`Gãy nhịp 3-3 (3-3→${lastLen})`);
          return {
            ...parsed,
            label: 'BREAK',
            confirmed: false,
            nextDir: null,
            strength: 0.48,
            detail: `Gãy nhịp BLOCK_3_3 (lên ${lastLen})`,
            subFeatures
          };
        }

        // 2. CHECK BET_T / BET_X (Section 1: Bệt dài >= 4, or Bệt ngắn >= 2 if dominant)
        if (lastLen >= 4) {
          const label = lastDir === 'T' ? 'BET_T' : 'BET_X';
          subFeatures.push(lastLen >= 6 ? `Bệt dài (${lastLen})` : `Bệt trung (${lastLen})`);
          return {
            ...parsed,
            label,
            confirmed: true,
            nextDir: lastDir,
            strength: clamp(0.68 + (lastLen - 4) * 0.05, 0.68, 0.88),
            detail: `${label} độ dài ${lastLen}`,
            subFeatures
          };
        }

        // 3. CHECK PINGPONG_1_1 (Section 2: Alternating 1-1, normalized single name)
        if (altLen >= 3) {
          const confirmed = altLen >= 4;
          if (altLen >= 5) subFeatures.push(`Ping-pong dài (${altLen})`);
          else if (altLen === 3) subFeatures.push('Ping-pong ngắn (3)');
          // Check Ping-pong tái lập (interrupted once before)
          if (m >= altLen + 2 && blockLens[m - altLen - 1] === 2 && blockLens[m - altLen - 2] === 1) {
            subFeatures.push('Ping-pong tái lập');
          }
          // Check Phase change from Bet/2-2 to 1-1
          if (m >= altLen + 1 && blockLens[m - altLen - 1] >= 2) {
            subFeatures.push(`Chuyển từ khối ${blockLens[m - altLen - 1]} sang 1-1`);
          }
          return {
            ...parsed,
            label: 'PINGPONG_1_1',
            confirmed,
            nextDir: opp(lastDir),
            strength: confirmed ? clamp(0.72 + (altLen - 4) * 0.04, 0.72, 0.88) : 0.62,
            detail: `PINGPONG_1_1 (${altLen} nhịp ${confirmed ? 'đã xác nhận' : 'đang hình thành'})`,
            subFeatures
          };
        }

        // 4. CHECK UNIFORM BLOCK_N_N (Section 3: 2-2, 3-3, 4-4, 5-5, 6-6+)
        for (let k = 2; k <= 6; k++) {
          // Case A: completed k-blocks at tail (e.g. ...-k-k)
          if (m >= 3 && blockLens[m - 1] === k && blockLens[m - 2] === k) {
            let count = 2;
            for (let j = m - 3; j >= 0 && blockLens[j] === k; j--) count++;
            const confirmed = count >= 3 || (count === 2 && m >= 3 && blockLens[m - 3] === k - 1);
            subFeatures.push(count >= 3 ? `Nhịp khối đều ${k}-${k} (${count} khối)` : `Nhịp khối ${k}-${k} đang hình thành`);
            return {
              ...parsed,
              label: `BLOCK_${k}_${k}`,
              confirmed: count >= 3,
              nextDir: opp(lastDir),
              strength: count >= 3 ? 0.82 : 0.68,
              detail: `BLOCK_${k}_${k} (${count} khối đều)`,
              subFeatures
            };
          }
          // Case B: forming block inside active k-k cycle (e.g. ...-k-k-x where 1 <= x < k)
          if (m >= 3 && lastLen < k && blockLens[m - 2] === k && blockLens[m - 3] === k) {
            let count = 2;
            for (let j = m - 4; j >= 0 && blockLens[j] === k; j--) count++;
            subFeatures.push(`Đang nối khối ${k}-${k} (tay ${lastLen}/${k})`);
            return {
              ...parsed,
              label: `BLOCK_${k}_${k}`,
              confirmed: count >= 2,
              nextDir: lastDir,
              strength: count >= 3 ? 0.80 : 0.70,
              detail: `BLOCK_${k}_${k} (đang đi tay ${lastLen}/${k})`,
              subFeatures
            };
          }
        }

        // 5. CHECK STAIRS_UP / STAIRS_DOWN (Section 7)
        if (m >= 3) {
          const tail3 = blockLens.slice(-3);
          const tail4 = m >= 4 ? blockLens.slice(-4) : null;
          // Monotonic Up: 1-2-3 or 1-2-3-4
          if (tail4 && tail4[0] < tail4[1] && tail4[1] < tail4[2] && tail4[2] < tail4[3]) {
            subFeatures.push(`Tăng đều ${tail4.join('-')}`);
            return {
              ...parsed,
              label: 'STAIRS_UP',
              confirmed: true,
              nextDir: opp(lastDir), // Expect next block or step
              strength: 0.72,
              detail: `STAIRS_UP (${tail4.join('-')})`,
              subFeatures
            };
          }
          if (tail3[0] + 1 === tail3[1] && tail3[1] + 1 === tail3[2]) {
            subFeatures.push(`Tăng dần ${tail3.join('-')}`);
            return {
              ...parsed,
              label: 'STAIRS_UP',
              confirmed: false,
              nextDir: opp(lastDir),
              strength: 0.64,
              detail: `STAIRS_UP (${tail3.join('-')})`,
              subFeatures
            };
          }
          // Monotonic Down: 4-3-2-1 or 3-2-1
          if (tail4 && tail4[0] > tail4[1] && tail4[1] > tail4[2] && tail4[2] > tail4[3]) {
            subFeatures.push(`Giảm đều ${tail4.join('-')}`);
            return {
              ...parsed,
              label: 'STAIRS_DOWN',
              confirmed: true,
              nextDir: opp(lastDir),
              strength: 0.72,
              detail: `STAIRS_DOWN (${tail4.join('-')})`,
              subFeatures
            };
          }
          if (tail3[0] - 1 === tail3[1] && tail3[1] - 1 === tail3[2] && tail3[2] >= 1) {
            subFeatures.push(`Giảm dần ${tail3.join('-')}`);
            return {
              ...parsed,
              label: 'STAIRS_DOWN',
              confirmed: false,
              nextDir: opp(lastDir),
              strength: 0.64,
              detail: `STAIRS_DOWN (${tail3.join('-')})`,
              subFeatures
            };
          }
        }

        // 6. CHECK BLOCK_PATTERN (Section 4: Mixed repeating block lengths e.g. 1-2, 2-1, 1-3, 2-3, 1-2-3, 1-1-2)
        for (let p = 2; p <= 4; p++) {
          if (m >= p * 2) {
            const c1 = blockLens.slice(m - p * 2, m - p);
            const c2 = blockLens.slice(m - p);
            if (arraysEqual(c1, c2) && new Set(c2).size > 1) {
              const baseCycle = c2.join('-');
              subFeatures.push(`Chu kỳ khối ${baseCycle} (đã xác nhận ≥ 2 vòng)`);
              return {
                ...parsed,
                label: 'BLOCK_PATTERN',
                confirmed: true,
                nextDir: opp(lastDir),
                strength: 0.78,
                detail: `BLOCK_PATTERN chu kỳ ${baseCycle}`,
                subFeatures
              };
            }
          }
          // Forming partial match in last block
          if (m >= p * 2 && lastLen < blockLens[m - p - 1]) {
            const c1 = blockLens.slice(m - p * 2, m - p);
            const c2Prefix = blockLens.slice(m - p, m - 1);
            if (arraysEqual(c1.slice(0, p - 1), c2Prefix) && new Set(c1).size > 1) {
              subFeatures.push(`Đang đi nhịp ${c1.join('-')} (tay ${lastLen}/${c1[p - 1]})`);
              return {
                ...parsed,
                label: 'BLOCK_PATTERN',
                confirmed: true,
                nextDir: lastDir,
                strength: 0.75,
                detail: `BLOCK_PATTERN ${c1.join('-')} (đang nối)`,
                subFeatures
              };
            }
          }
        }

        // 7. CHECK REPEAT_N (Section 5: Exact character sequence repetition N=2..5)
        for (let pLen = 2; pLen <= 5; pLen++) {
          if (n >= pLen * 2) {
            const s1 = raw.slice(n - pLen * 2, n - pLen);
            const s2 = raw.slice(n - pLen);
            if (s1 === s2 && new Set(s2).size === 2) {
              subFeatures.push(`Lặp bộ ${pLen} (${s2})`);
              return {
                ...parsed,
                label: `REPEAT_${pLen}`,
                confirmed: true,
                nextDir: s2[0],
                strength: 0.74,
                detail: `REPEAT_${pLen} mẫu ${s2}`,
                subFeatures
              };
            }
          }
        }

        // 8. CHECK MIRROR (Section 8: Palindrome & Inverted T/X Mirror)
        if (n >= 6) {
          const s6 = raw.slice(-6);
          const s4 = raw.slice(-4);
          if (s6 === s6.split('').reverse().join('') && new Set(s6).size === 2) {
            subFeatures.push(`Đối xứng thuận-nghịch (${s6})`);
            return {
              ...parsed,
              label: 'MIRROR',
              confirmed: true,
              nextDir: opp(lastDir),
              strength: 0.68,
              detail: `MIRROR đối xứng ${s6}`,
              subFeatures
            };
          }
          if (n >= 8) {
            const half1 = raw.slice(-8, -4);
            const half2 = raw.slice(-4);
            if (invertTX(half1) === half2 && new Set(half1).size === 2) {
              subFeatures.push(`Soi gương đảo phía (${half1}↔${half2})`);
              return {
                ...parsed,
                label: 'MIRROR',
                confirmed: true,
                nextDir: opp(half1[0]),
                strength: 0.69,
                detail: `MIRROR soi gương ${half1}↔${half2}`,
                subFeatures
              };
            }
          }
          if (s4 === s4.split('').reverse().join('') && new Set(s4).size === 2) {
            subFeatures.push(`Đối xứng ngắn (${s4})`);
          }
        }

        // 9. CHECK PHASE_CHANGE (Section 9: Recent shift between blocks >=3 and 1-1 / 2-2)
        if (m >= 5) {
          const oldAvg = (blockLens[m - 5] + blockLens[m - 4]) / 2;
          const newAvg = (blockLens[m - 2] + blockLens[m - 1]) / 2;
          if (Math.abs(oldAvg - newAvg) >= 1.5) {
            subFeatures.push(`Chuyển pha (${oldAvg.toFixed(1)} → ${newAvg.toFixed(1)})`);
            return {
              ...parsed,
              label: 'PHASE_CHANGE',
              confirmed: false,
              nextDir: null,
              strength: 0.50,
              detail: 'PHASE_CHANGE (đang chuyển nhịp mới)',
              subFeatures
            };
          }
        }

        // 10. SHORT BET (2-3) if clean tail, else NOISE / CHAOTIC
        if (lastLen === 2 || lastLen === 3) {
          const label = lastDir === 'T' ? 'BET_T' : 'BET_X';
          subFeatures.push(`Bệt ngắn (${lastLen})`);
          return {
            ...parsed,
            label,
            confirmed: false,
            nextDir: lastDir,
            strength: lastLen === 3 ? 0.64 : 0.56,
            detail: `${label} ngắn (${lastLen})`,
            subFeatures
          };
        }

        // Check noise vs chaotic
        const distinctLens = new Set(blockLens.slice(-5)).size;
        if (distinctLens >= 4) {
          subFeatures.push('Đa nhịp / Biến động mạnh');
          return {
            ...parsed,
            label: 'CHAOTIC',
            confirmed: false,
            nextDir: null,
            strength: 0.30,
            detail: 'CHAOTIC (chưa có cấu trúc ổn định)',
            subFeatures
          };
        }

        subFeatures.push('Nhiễu nhịp nhẹ');
        return {
          ...parsed,
          label: 'NOISE',
          confirmed: false,
          nextDir: null,
          strength: 0.42,
          detail: 'NOISE (nhiễu đơn / chưa định hình)',
          subFeatures
        };
      }

      // ------------------------------------------------------------------
      // MODULE 2: SMART BREAK DETECTOR (BẺ CẦU ĐÚNG LÚC)
      // ------------------------------------------------------------------
      function evalBreakModule(seq, sessions, canon) {
        const n = seq.length;
        if (n < 4) return { score: 0, shouldBreak: false, note: 'Chưa đủ dữ liệu bẻ cầu' };
        const last = seq[n - 1];
        const d = last === 'T' ? 1 : -1;
        const lastSess = sessions[sessions.length - 1];
        const run = canon.lastLen;

        // Empirical break-rate on THIS table at exact run length
        let cont = 0.5, brk = 0.5, r = 1;
        for (let i = 1; i < n - 1; i++) {
          if (seq[i] === seq[i - 1]) r++;
          else r = 1;
          if (r === run) {
            if (seq[i + 1] === seq[i]) cont += 1;
            else brk += 1;
          }
        }
        const pBreak = brk / (cont + brk);

        // Extreme dice / triple dice (Bão)
        const isTriple = Array.isArray(lastSess.dice) && lastSess.dice.length === 3 &&
          lastSess.dice[0] === lastSess.dice[1] && lastSess.dice[1] === lastSess.dice[2];
        if (isTriple) {
          return {
            score: -d * 0.82,
            shouldBreak: true,
            note: `Nổ bão ${lastSess.dice.join('-')} → Bẻ ngược ${toLabel(opp(last))}`
          };
        }

        if (lastSess.sum >= 16 || lastSess.sum <= 5) {
          return {
            score: lastSess.sum >= 16 ? -0.78 : 0.78,
            shouldBreak: true,
            note: `Tổng cực trị ${lastSess.sum}đ → Tín hiệu bẻ chiều`
          };
        }

        if (run >= 6 || (run >= 4 && pBreak >= 0.66)) {
          return {
            score: -d * clamp(0.66 + (run - 4) * 0.08, 0.66, 0.92),
            shouldBreak: true,
            note: `Bẻ bệt ${run} (bàn gãy ${(pBreak * 100).toFixed(0)}%) → ${toLabel(opp(last))}`
          };
        }

        if (run === 2 && pBreak >= 0.64 && canon.label !== 'BLOCK_2_2') {
          return {
            score: -d * 0.56,
            shouldBreak: true,
            note: `Bẻ đôi ${last}${last} (tỷ lệ gãy ${(pBreak * 100).toFixed(0)}%)`
          };
        }

        return {
          score: d * (0.5 - pBreak) * 1.0,
          shouldBreak: false,
          note: `Tỷ lệ gãy tại tay ${run}: ${(pBreak * 100).toFixed(0)}%`
        };
      }

      // ------------------------------------------------------------------
      // MODULE 3: MULTI-ORDER MARKOV (k = 1..5)
      // ------------------------------------------------------------------
      function evalMarkovModule(seq) {
        const n = seq.length;
        if (n < 4) return { score: 0, note: 'Thiếu mẫu Markov' };
        let wSum = 0, wTot = 0, bestK = 1, bestP = 0.5;
        for (let k = 1; k <= 5; k++) {
          if (n <= k + 1) continue;
          const suf = seq.slice(n - k);
          let tW = 0.5, xW = 0.5, hits = 0;
          for (let i = 0; i < n - k; i++) {
            if (seq.slice(i, i + k) === suf) {
              const decay = Math.pow(0.91, n - k - 1 - i);
              if (seq[i + k] === 'T') tW += decay;
              else xW += decay;
              hits++;
            }
          }
          const pT = tW / (tW + xW);
          const w = k * (hits >= 2 ? 1.45 : 0.65);
          wSum += (pT - 0.5) * 2 * w;
          wTot += w;
          if (hits >= 2 && k >= bestK) { bestK = k; bestP = pT; }
        }
        const score = wTot > 0 ? clamp(wSum / wTot, -1, 1) : 0;
        return {
          score,
          note: `Markov bậc ${bestK}: ${(Math.max(bestP, 1 - bestP) * 100).toFixed(0)}% → ${score >= 0 ? 'Tài' : 'Xỉu'}`
        };
      }

      // ------------------------------------------------------------------
      // MODULE 4: 3-DICE PHYSICS & MEAN-REVERSION
      // ------------------------------------------------------------------
      function evalPhysicsModule(sessions) {
        const n = sessions.length;
        if (n < 4) return { score: 0, note: 'Thiếu dữ liệu xúc xắc' };
        const sums = sessions.map(s => s.sum);
        const ema3 = ema(sums.slice(-10), 3);
        const ema10 = ema(sums.slice(-20), 10);
        const t10 = sessions.slice(-10).filter(s => s.result === 'Tài').length;
        const skew = (5 - t10) / 5;
        const emaBias = clamp((10.5 - ema3) / 4.2 + (ema10 - ema3) * 0.14, -0.75, 0.75);
        const score = clamp(emaBias * 0.58 + skew * 0.42, -0.86, 0.86);
        return { score, note: `EMA3 ${ema3.toFixed(1)}đ • Lệch 10P: ${t10}T-${10 - t10}X` };
      }

      // ------------------------------------------------------------------
      // CORE DECISION ENGINE (THEO / BẺ / CHUYỂN / ĐIỂM DỪNG)
      // ------------------------------------------------------------------
      function corePredict(sessions) {
        const seq = sessions.map(s => (s.result === 'Tài' ? 'T' : 'X')).join('');
        const canon = classifyBridge(seq);
        const brk = evalBreakModule(seq, sessions, canon);
        const mkv = evalMarkovModule(seq);
        const phy = evalPhysicsModule(sessions);

        // Canonical Bridge Score
        let canonScore = 0;
        if (canon.nextDir) {
          canonScore = (canon.nextDir === 'T' ? 1 : -1) * canon.strength;
        }

        // Intelligent Posture Selection
        let actionMode = 'THEO CẦU';
        let net = 0;

        if (canon.label === 'CHAOTIC' || canon.label === 'INSUFFICIENT') {
          actionMode = 'ĐIỂM DỪNG';
          net = mkv.score * 0.45 + phy.score * 0.35 + brk.score * 0.20;
        } else if (brk.shouldBreak) {
          actionMode = 'BẺ CẦU';
          net = brk.score * 0.50 + mkv.score * 0.25 + phy.score * 0.25;
        } else if (canon.label === 'PHASE_CHANGE' || canon.label === 'BREAK' || canon.label === 'REVERSAL' || canon.label === 'NOISE') {
          actionMode = 'CHUYỂN CẦU';
          net = canonScore * 0.22 + mkv.score * 0.42 + phy.score * 0.22 + brk.score * 0.14;
        } else {
          actionMode = 'THEO CẦU';
          const cWeight = canon.confirmed ? 0.52 : 0.34;
          const rem = 1 - cWeight;
          net = canonScore * cWeight + mkv.score * (rem * 0.45) + brk.score * (rem * 0.30) + phy.score * (rem * 0.25);
        }

        const predChar = net >= 0 ? 'T' : 'X';
        const predLabel = toLabel(predChar);

        const modules = [
          { name: 'Cầu Chuẩn Hóa', score: canonScore, note: canon.detail },
          { name: 'Bẻ Cầu Đúng Lúc', score: brk.score, note: brk.note },
          { name: 'Markov k=1..5', score: mkv.score, note: mkv.note },
          { name: 'Vật Lý Xúc Xắc', score: phy.score, note: phy.note }
        ];

        const agree = modules.filter(m => Math.abs(m.score) >= 0.14 && ((m.score >= 0) === (net >= 0))).length;
        let baseConf = 53 + Math.abs(net) * 44 + (canon.confirmed ? 4 : 0) + (agree >= 3 ? 4 : 0);
        if (actionMode === 'ĐIỂM DỪNG') baseConf = Math.min(baseConf, 63);
        const conf = Math.round(clamp(baseConf, 52, 92));

        return { predLabel, conf, net, agree, actionMode, canon, brk, mkv, phy, modules };
      }

      function analyze(sessions, _unused, sniperMode, threshold) {
        const cur = corePredict(sessions);

        // Smart Stop Rule: Stop on CHAOTIC/INSUFFICIENT when sniperMode is ON, or when conf < threshold
        const smartStopTriggered =
          (cur.actionMode === 'ĐIỂM DỪNG' && cur.conf < 65) ||
          (sniperMode && cur.conf < threshold);

        const isSkip = smartStopTriggered;
        const probTaiPct = cur.predLabel === 'Tài' ? cur.conf : 100 - cur.conf;
        const probXiuPct = 100 - probTaiPct;

        // 2-Branch Pre-Bridge Foresight
        const nextId = sessions[sessions.length - 1].id + 1;
        const branchTai = corePredict([...sessions, { id: nextId, dice: [4, 4, 4], sum: 12, result: 'Tài' }]);
        const branchXiu = corePredict([...sessions, { id: nextId, dice: [3, 3, 3], sum: 9, result: 'Xỉu' }]);

        const foresight = [
          {
            ifOutcome: 'TÀI',
            nextPred: branchTai.predLabel,
            conf: branchTai.conf,
            bridge: `${branchTai.canon.label} • ${branchTai.actionMode}`
          },
          {
            ifOutcome: 'XỈU',
            nextPred: branchXiu.predLabel,
            conf: branchXiu.conf,
            bridge: `${branchXiu.canon.label} • ${branchXiu.actionMode}`
          }
        ];

        let gate = {
          label: `${cur.actionMode} • ${cur.agree}/4 TẦNG`,
          cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
          skip: false
        };
        if (isSkip) {
          gate = { label: 'ĐIỂM DỪNG THÔNG MINH (CHỜ CẦU)', cls: 'bg-slate-800 text-slate-300 border-slate-700', skip: true };
        } else if (cur.actionMode === 'BẺ CẦU') {
          gate = { label: 'BẺ CẦU ĐÚNG LÚC', cls: 'bg-rose-500/20 text-rose-300 border-rose-400/40', skip: false };
        } else if (cur.actionMode === 'CHUYỂN CẦU') {
          gate = { label: 'CHUYỂN CẦU ĐÚNG LÚC', cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40', skip: false };
        } else if (cur.conf >= 78) {
          gate = { label: 'THEO CẦU CHUẨN VIP', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40', skip: false };
        }

        const bridgeLabel = isSkip ? 'ĐIỂM DỪNG' : cur.canon.label;
        const reason = isSkip
          ? `Tín hiệu ${cur.canon.label} (${cur.conf}%) chưa đạt ngưỡng an toàn — kích hoạt Điểm Dừng Thông Minh để bảo toàn vốn.`
          : `[${cur.actionMode}] ${cur.canon.detail} • ${cur.brk.note} • ${cur.mkv.note} → Chốt ${cur.predLabel} (${cur.conf}%).`;

        const skillCards = [
          ...cur.modules.map(m => ({
            title: m.name,
            status: Math.abs(m.score) < 0.10 ? 'Chờ' : (m.score >= 0 ? 'Tài' : 'Xỉu'),
            conf: Math.round(50 + Math.abs(m.score) * 44),
            note: m.note,
            active: Math.abs(m.score) >= 0.20
          })),
          {
            title: 'Tiền Cầu 2 Nhánh',
            status: branchTai.predLabel === branchXiu.predLabel ? branchTai.predLabel : 'Phân nhánh',
            conf: Math.max(branchTai.conf, branchXiu.conf),
            note: `Nếu T→${branchTai.predLabel} (${branchTai.conf}%) | Nếu X→${branchXiu.predLabel} (${branchXiu.conf}%)`,
            active: true
          }
        ];

        return {
          prediction: cur.predLabel,
          confidence: cur.conf,
          probTaiPct,
          probXiuPct,
          actionMode: cur.actionMode,
          tierName: `${cur.agree}/4 Tầng + Tiền cầu`,
          bridgeLabel,
          gate,
          isSkip,
          isBreakAlert: cur.actionMode === 'BẺ CẦU' || cur.actionMode === 'CHUYỂN CẦU',
          reason,
          canon: cur.canon,
          skillCards,
          foresight
        };
      }

      function runWalkForward(sessions, sniperMode, threshold) {
        if (sessions.length < 10) return { total: 0, wins: 0, rate: 0, maxLoss: 0, skipped: 0 };
        let wins = 0, total = 0, skipped = 0, curLoss = 0, maxLoss = 0;
        const startIdx = Math.min(6, Math.floor(sessions.length / 2));
        for (let i = startIdx; i < sessions.length; i++) {
          const pred = analyze(sessions.slice(0, i), false, sniperMode, threshold);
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
// processNewSessions của HTML — cùng thứ tự: chốt phiên chờ (ghi lịch sử đối soát, bỏ qua phiên
// isSkip), phân tích GEMINI HYDROGEN, tạo dự đoán cho phiên kế tiếp, chạy walk-forward.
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

  const analysis = GEMINI_HYDROGEN.analyze(sessions, false, SNIPER_MODE, SNIPER_THRESHOLD);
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
      foresight: analysis.foresight
    };
    addObservation(hyp.pending, analysis);
  }

  hyp.lastBacktest = GEMINI_HYDROGEN.runWalkForward(sessions, SNIPER_MODE, SNIPER_THRESHOLD);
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

  // GEMINI HYDROGEN bắt đầu lại từ đầu: cất lịch sử cũ sang `legacy` (không hiển thị), xóa dữ liệu của máy cũ.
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
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: GEMINI HYDROGEN (Bộ Não Phân Tích Cầu Chuẩn Hóa). Dữ liệu cũ cất ở mục legacy.`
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
      thuat_toan: 'GEMINI HYDROGEN — Bộ Não Phân Tích Cầu Chuẩn Hóa',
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
    `Source polling interval: ${POLL_INTERVAL_MS}ms; GEMINI HYDROGEN; nguồn: history.list (dự phòng data.nextSession)`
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
