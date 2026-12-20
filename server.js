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
const ALGORITHM_VERSION = 22;
// Số phiên tối đa giữ lại cho bảng Markov-3 (HTML giữ toàn bộ; 60000 phiên ≈ vài tuần).
const MAX_SESSIONS = 60000;

let dirty = false;

// =========================================================================
// TXMD5 · MARKOV-3 VIP (TXMD5___Markov-3_VIP_Live_Tracker.html) — chép NGUYÊN VĂN từ file HTML:
// SUPER_VIP_PATTERNS / VIP_PATTERNS / INITIAL_DATA (189 phiên nền) / normalizeSessions /
// buildMarkovTable / getTier / computeAll (chỉ thêm tham số sessions thay cho biến toàn cục).
// Không còn thuật toán hay quy tắc cũ nào. Server CHỈ dự đoán khi mẫu 3 phiên là VIP hoặc SIÊU VIP.
// =========================================================================
    const SUPER_VIP_PATTERNS = new Set(['XXX', 'XTT']);
    const VIP_PATTERNS = new Set(['XXX', 'XTT', 'XXT', 'TXX']);

    const INITIAL_DATA = {"list":[
      {"id":7210146,"resultTruyenThong":"XIU","dices":[5,1,4],"point":10},{"id":7210145,"resultTruyenThong":"TAI","dices":[1,5,5],"point":11},
      {"id":7210144,"resultTruyenThong":"TAI","dices":[5,6,2],"point":13},{"id":7210143,"resultTruyenThong":"TAI","dices":[6,2,4],"point":12},
      {"id":7210142,"resultTruyenThong":"XIU","dices":[2,1,5],"point":8},{"id":7210141,"resultTruyenThong":"XIU","dices":[4,2,2],"point":8},
      {"id":7210140,"resultTruyenThong":"XIU","dices":[3,1,6],"point":10},{"id":7210139,"resultTruyenThong":"TAI","dices":[2,5,5],"point":12},
      {"id":7210138,"resultTruyenThong":"TAI","dices":[6,2,3],"point":11},{"id":7210137,"resultTruyenThong":"TAI","dices":[2,4,6],"point":12},
      {"id":7210136,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7210135,"resultTruyenThong":"TAI","dices":[4,4,3],"point":11},
      {"id":7210134,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},{"id":7210133,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},
      {"id":7210132,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},{"id":7210131,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},
      {"id":7210130,"resultTruyenThong":"XIU","dices":[1,1,4],"point":6},{"id":7210129,"resultTruyenThong":"XIU","dices":[4,1,1],"point":6},
      {"id":7210128,"resultTruyenThong":"TAI","dices":[4,3,5],"point":12},{"id":7210127,"resultTruyenThong":"TAI","dices":[2,5,5],"point":12},
      {"id":7210126,"resultTruyenThong":"TAI","dices":[5,1,6],"point":12},{"id":7210125,"resultTruyenThong":"TAI","dices":[4,5,4],"point":13},
      {"id":7210124,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7210123,"resultTruyenThong":"XIU","dices":[2,1,1],"point":4},
      {"id":7210122,"resultTruyenThong":"XIU","dices":[1,6,3],"point":10},{"id":7210121,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},
      {"id":7210120,"resultTruyenThong":"TAI","dices":[5,5,5],"point":15},{"id":7210119,"resultTruyenThong":"XIU","dices":[4,1,3],"point":8},
      {"id":7210118,"resultTruyenThong":"TAI","dices":[4,6,4],"point":14},{"id":7210117,"resultTruyenThong":"XIU","dices":[2,1,6],"point":9},
      {"id":7210116,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},{"id":7210115,"resultTruyenThong":"TAI","dices":[6,4,2],"point":12},
      {"id":7210114,"resultTruyenThong":"TAI","dices":[6,3,4],"point":13},{"id":7210113,"resultTruyenThong":"TAI","dices":[6,2,6],"point":14},
      {"id":7210112,"resultTruyenThong":"TAI","dices":[5,4,6],"point":15},{"id":7210111,"resultTruyenThong":"TAI","dices":[4,6,3],"point":13},
      {"id":7210110,"resultTruyenThong":"TAI","dices":[3,3,5],"point":11},{"id":7210109,"resultTruyenThong":"TAI","dices":[5,5,2],"point":12},
      {"id":7210108,"resultTruyenThong":"XIU","dices":[3,1,4],"point":8},{"id":7210107,"resultTruyenThong":"TAI","dices":[2,4,5],"point":11},
      {"id":7210106,"resultTruyenThong":"TAI","dices":[6,1,4],"point":11},{"id":7210105,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},
      {"id":7210104,"resultTruyenThong":"XIU","dices":[4,1,2],"point":7},{"id":7210103,"resultTruyenThong":"TAI","dices":[4,4,6],"point":14},
      {"id":7210102,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},{"id":7210101,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},
      {"id":7210100,"resultTruyenThong":"TAI","dices":[2,5,5],"point":12},{"id":7210099,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},
      {"id":7210098,"resultTruyenThong":"TAI","dices":[6,6,6],"point":18},{"id":7210097,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},
      {"id":7210096,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7210095,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},
      {"id":7210094,"resultTruyenThong":"TAI","dices":[4,3,5],"point":12},{"id":7210093,"resultTruyenThong":"TAI","dices":[6,4,4],"point":14},
      {"id":7210092,"resultTruyenThong":"XIU","dices":[2,2,4],"point":8},{"id":7210091,"resultTruyenThong":"TAI","dices":[2,4,5],"point":11},
      {"id":7210090,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},{"id":7210089,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},
      {"id":7210088,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7210087,"resultTruyenThong":"TAI","dices":[5,6,4],"point":15},
      {"id":7210086,"resultTruyenThong":"TAI","dices":[2,5,6],"point":13},{"id":7210085,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},
      {"id":7210084,"resultTruyenThong":"TAI","dices":[4,6,2],"point":12},{"id":7210083,"resultTruyenThong":"TAI","dices":[2,5,4],"point":11},
      {"id":7210082,"resultTruyenThong":"TAI","dices":[3,5,4],"point":12},{"id":7210081,"resultTruyenThong":"XIU","dices":[4,3,3],"point":10},
      {"id":7210080,"resultTruyenThong":"TAI","dices":[2,6,4],"point":12},{"id":7210079,"resultTruyenThong":"XIU","dices":[4,2,4],"point":10},
      {"id":7210078,"resultTruyenThong":"TAI","dices":[6,6,5],"point":17},{"id":7210077,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},
      {"id":7210076,"resultTruyenThong":"TAI","dices":[3,5,4],"point":12},{"id":7210075,"resultTruyenThong":"XIU","dices":[2,4,4],"point":10},
      {"id":7210074,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},{"id":7210073,"resultTruyenThong":"XIU","dices":[2,6,2],"point":10},
      {"id":7210072,"resultTruyenThong":"TAI","dices":[5,6,4],"point":15},{"id":7210071,"resultTruyenThong":"XIU","dices":[4,1,5],"point":10},
      {"id":7210070,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},{"id":7210069,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},
      {"id":7210068,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7210067,"resultTruyenThong":"XIU","dices":[3,1,1],"point":5},
      {"id":7210066,"resultTruyenThong":"XIU","dices":[3,3,1],"point":7},{"id":7210065,"resultTruyenThong":"XIU","dices":[4,2,1],"point":7},
      {"id":7210064,"resultTruyenThong":"TAI","dices":[4,5,5],"point":14},{"id":7210063,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},
      {"id":7210062,"resultTruyenThong":"TAI","dices":[3,6,4],"point":13},{"id":7210061,"resultTruyenThong":"XIU","dices":[1,4,4],"point":9},
      {"id":7210060,"resultTruyenThong":"XIU","dices":[2,1,6],"point":9},{"id":7210059,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},
      {"id":7210058,"resultTruyenThong":"TAI","dices":[6,5,3],"point":14},{"id":7210057,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},
      {"id":7210056,"resultTruyenThong":"TAI","dices":[3,6,5],"point":14},{"id":7210055,"resultTruyenThong":"XIU","dices":[4,4,2],"point":10},
      {"id":7210054,"resultTruyenThong":"TAI","dices":[5,6,1],"point":12},{"id":7210053,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},
      {"id":7210052,"resultTruyenThong":"TAI","dices":[4,6,5],"point":15},{"id":7210051,"resultTruyenThong":"TAI","dices":[5,2,4],"point":11},
      {"id":7210050,"resultTruyenThong":"TAI","dices":[4,2,6],"point":12},{"id":7210049,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},
      {"id":7210048,"resultTruyenThong":"XIU","dices":[1,4,4],"point":9},{"id":7210047,"resultTruyenThong":"TAI","dices":[6,4,4],"point":14},
      {"id":7210046,"resultTruyenThong":"XIU","dices":[1,2,5],"point":8},{"id":7210045,"resultTruyenThong":"XIU","dices":[2,2,2],"point":6},
      {"id":7210044,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7210043,"resultTruyenThong":"XIU","dices":[1,1,6],"point":8},
      {"id":7210042,"resultTruyenThong":"TAI","dices":[1,5,6],"point":12},{"id":7210041,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},
      {"id":7210040,"resultTruyenThong":"TAI","dices":[4,4,4],"point":12},{"id":7210039,"resultTruyenThong":"XIU","dices":[1,1,5],"point":7},
      {"id":7210038,"resultTruyenThong":"XIU","dices":[6,1,1],"point":8},{"id":7210037,"resultTruyenThong":"TAI","dices":[6,5,6],"point":17},
      {"id":7210036,"resultTruyenThong":"TAI","dices":[6,2,6],"point":14},{"id":7210035,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},
      {"id":7210034,"resultTruyenThong":"XIU","dices":[1,1,4],"point":6},{"id":7210033,"resultTruyenThong":"XIU","dices":[1,1,2],"point":4},
      {"id":7210032,"resultTruyenThong":"XIU","dices":[1,3,5],"point":9},{"id":7210031,"resultTruyenThong":"TAI","dices":[5,5,6],"point":16},
      {"id":7210030,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10},{"id":7210029,"resultTruyenThong":"TAI","dices":[5,3,5],"point":13},
      {"id":7210028,"resultTruyenThong":"TAI","dices":[4,3,4],"point":11},{"id":7210027,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},
      {"id":7210026,"resultTruyenThong":"TAI","dices":[3,6,4],"point":13},{"id":7210025,"resultTruyenThong":"XIU","dices":[1,5,3],"point":9},
      {"id":7210024,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},{"id":7210023,"resultTruyenThong":"TAI","dices":[6,4,4],"point":14},
      {"id":7210022,"resultTruyenThong":"XIU","dices":[5,1,1],"point":7},{"id":7210021,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},
      {"id":7210020,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10},{"id":7210019,"resultTruyenThong":"TAI","dices":[6,1,6],"point":13},
      {"id":7210018,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7210017,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},
      {"id":7210016,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7210015,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},
      {"id":7210014,"resultTruyenThong":"XIU","dices":[2,2,6],"point":10},{"id":7210013,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},
      {"id":7210012,"resultTruyenThong":"TAI","dices":[4,3,6],"point":13},{"id":7210011,"resultTruyenThong":"TAI","dices":[4,4,5],"point":13},
      {"id":7210010,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7210009,"resultTruyenThong":"XIU","dices":[1,3,1],"point":5},
      {"id":7210008,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7210007,"resultTruyenThong":"TAI","dices":[2,6,6],"point":14},
      {"id":7210006,"resultTruyenThong":"TAI","dices":[1,5,5],"point":11},{"id":7210005,"resultTruyenThong":"XIU","dices":[1,4,1],"point":6},
      {"id":7210004,"resultTruyenThong":"TAI","dices":[6,4,2],"point":12},{"id":7210003,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10},
      {"id":7210002,"resultTruyenThong":"XIU","dices":[6,1,2],"point":9},{"id":7210001,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},
      {"id":7210000,"resultTruyenThong":"XIU","dices":[4,2,2],"point":8},{"id":7209999,"resultTruyenThong":"TAI","dices":[1,5,6],"point":12},
      {"id":7209998,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},{"id":7209997,"resultTruyenThong":"TAI","dices":[5,5,6],"point":16},
      {"id":7209996,"resultTruyenThong":"TAI","dices":[1,6,6],"point":13},{"id":7209995,"resultTruyenThong":"TAI","dices":[6,5,2],"point":13},
      {"id":7209994,"resultTruyenThong":"TAI","dices":[2,6,5],"point":13},{"id":7209993,"resultTruyenThong":"XIU","dices":[4,3,1],"point":8},
      {"id":7209992,"resultTruyenThong":"XIU","dices":[4,1,4],"point":9},{"id":7209991,"resultTruyenThong":"XIU","dices":[2,2,2],"point":6},
      {"id":7209990,"resultTruyenThong":"TAI","dices":[5,3,5],"point":13},{"id":7209989,"resultTruyenThong":"TAI","dices":[6,6,3],"point":15},
      {"id":7209988,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7209987,"resultTruyenThong":"TAI","dices":[5,4,4],"point":13},
      {"id":7209986,"resultTruyenThong":"XIU","dices":[2,2,1],"point":5},{"id":7209985,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},
      {"id":7209984,"resultTruyenThong":"XIU","dices":[2,1,1],"point":4},{"id":7209983,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},
      {"id":7209982,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},{"id":7209981,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},
      {"id":7209980,"resultTruyenThong":"XIU","dices":[4,3,1],"point":8},{"id":7209979,"resultTruyenThong":"TAI","dices":[4,5,4],"point":13},
      {"id":7209978,"resultTruyenThong":"XIU","dices":[1,1,5],"point":7},{"id":7209977,"resultTruyenThong":"XIU","dices":[1,1,2],"point":4},
      {"id":7209976,"resultTruyenThong":"XIU","dices":[2,3,1],"point":6},{"id":7209975,"resultTruyenThong":"TAI","dices":[6,5,2],"point":13},
      {"id":7209974,"resultTruyenThong":"TAI","dices":[3,2,6],"point":11},{"id":7209973,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},
      {"id":7209972,"resultTruyenThong":"TAI","dices":[6,6,5],"point":17},{"id":7209971,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},
      {"id":7209970,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},{"id":7209969,"resultTruyenThong":"TAI","dices":[3,3,6],"point":12},
      {"id":7209968,"resultTruyenThong":"XIU","dices":[2,6,1],"point":9},{"id":7209967,"resultTruyenThong":"XIU","dices":[1,3,5],"point":9},
      {"id":7209966,"resultTruyenThong":"TAI","dices":[4,4,3],"point":11},{"id":7209965,"resultTruyenThong":"TAI","dices":[6,5,2],"point":13},
      {"id":7209964,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},{"id":7209963,"resultTruyenThong":"TAI","dices":[6,5,6],"point":17},
      {"id":7209962,"resultTruyenThong":"XIU","dices":[4,3,1],"point":8},{"id":7209961,"resultTruyenThong":"TAI","dices":[5,2,6],"point":13},
      {"id":7209960,"resultTruyenThong":"TAI","dices":[4,6,4],"point":14},{"id":7209959,"resultTruyenThong":"TAI","dices":[5,4,5],"point":14},
      {"id":7209958,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10}
    ]};

    const labelVN = (r) => r === 'TAI' ? 'TÀI' : 'XỈU';
    const shortCh = (r) => r === 'TAI' ? 'T' : 'X';

    function normalizeSessions(rawList) {
      if (!Array.isArray(rawList)) return [];
      const map = new Map();
      for (const item of rawList) {
        const id = Number(item.id);
        const dices = Array.isArray(item.dices) ? item.dices.map(Number) : [];
        const point = item.point !== undefined ? Number(item.point) : dices.reduce((a, b) => a + b, 0);
        const res = (item.resultTruyenThong || (point >= 11 ? 'TAI' : 'XIU')).toUpperCase();
        if (!Number.isFinite(id) || !Number.isFinite(point)) continue;
        map.set(id, { id, dices, point, result: res === 'TAI' ? 'TAI' : 'XIU' });
      }
      return Array.from(map.values()).sort((a, b) => a.id - b.id);
    }

    function buildMarkovTable(arr) {
      const keys = ['TTT','TTX','TXT','TXX','XTT','XTX','XXT','XXX'];
      const table = {};
      for (const k of keys) table[k] = { T: 0, X: 0, total: 0, pred: 'TAI', conf: 50 };
      for (let i = 3; i < arr.length; i++) {
        const k = shortCh(arr[i-3].result) + shortCh(arr[i-2].result) + shortCh(arr[i-1].result);
        if (arr[i].result === 'TAI') table[k].T++; else table[k].X++;
        table[k].total++;
      }
      for (const k of keys) {
        const st = table[k];
        if (st.total > 0) {
          st.pred = st.T >= st.X ? 'TAI' : 'XIU';
          const best = Math.max(st.T, st.X);
          st.conf = (best / st.total) * 100;
        }
      }
      return table;
    }

    function getTier(pattern) {
      if (SUPER_VIP_PATTERNS.has(pattern)) return 'super';
      if (VIP_PATTERNS.has(pattern)) return 'vip';
      return 'normal';
    }

    function computeAll(sessions) {
      const table = buildMarkovTable(sessions);
      const rows = [];
      let wins = 0, total = 0;
      let vipWins = 0, vipTotal = 0;
      let superWins = 0, superTotal = 0;
      const chartLabels = [];
      const chartRates = [];

      for (let i = 0; i < sessions.length; i++) {
        const s = sessions[i];
        if (i >= 3) {
          const pattern = shortCh(sessions[i-3].result) + shortCh(sessions[i-2].result) + shortCh(sessions[i-1].result);
          const tier = getTier(pattern);
          let pred = table[pattern].pred;
          if (tier === 'normal' && i >= 5) {
            const avg5 = (sessions[i-1].point + sessions[i-2].point + sessions[i-3].point + sessions[i-4].point + sessions[i-5].point) / 5;
            pred = avg5 > 11.5 ? 'XIU' : 'TAI';
          }
          const ok = pred === s.result;
          total++; if (ok) wins++;
          if (tier === 'vip' || tier === 'super') { vipTotal++; if (ok) vipWins++; }
          if (tier === 'super') { superTotal++; if (ok) superWins++; }
          const cumRate = (wins / total) * 100;
          chartLabels.push(`#${String(s.id).slice(-4)}`);
          chartRates.push(Number(cumRate.toFixed(1)));
          rows.push({ ...s, hasPred: true, pattern, tier, pred, ok });
        } else {
          rows.push({ ...s, hasPred: false });
        }
      }
      return { table, rows, wins, total, vipWins, vipTotal, superWins, superTotal, chartLabels, chartRates };
    }

const toViLabel = (r) => (r === 'TAI' ? 'Tài' : 'Xỉu');

// Phần "dự đoán phiên kế tiếp" của renderAll: mẫu = 3 phiên cuối, bảng Markov học từ toàn bộ phiên.
function predictNext(sessions) {
  const table = buildMarkovTable(sessions);
  const s1 = sessions[sessions.length - 1];
  const s2 = sessions[sessions.length - 2];
  const s3 = sessions[sessions.length - 3];
  const pattern = shortCh(s3.result) + shortCh(s2.result) + shortCh(s1.result);
  const st = table[pattern];
  const tier = getTier(pattern);
  return { pattern, tier, st, pred: st.pred };
}

// maxLoseOf của renderAll (gãy tối đa).
function maxLoseOf(arr) {
  let m = 0, c = 0;
  for (const r of arr) { if (!r.ok) { c++; if (c > m) m = c; } else c = 0; }
  return m;
}

// =========================================================================
// ĐỌC LỊCH SỬ — giống fetchLiveData của HTML: gọi link gốc (5 giây), cần >= 4 phiên sau normalize.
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
    const incoming = normalizeSessions(json.list || json);
    if (incoming.length === 0) throw new Error('Empty');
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
// Gộp phiên mới vào danh sách đã có (giống fetchLiveAPI của HTML: Map theo id, sort tăng dần).
// Lần đầu dùng INITIAL_DATA làm dữ liệu nền như boot() của HTML.
function seedSessions() {
  if (!Array.isArray(store.sessions) || store.sessions.length === 0) {
    store.sessions = normalizeSessions(INITIAL_DATA.list);
    dirty = true;
  }
}

function rememberSessions(incoming) {
  seedSessions();

  const map = new Map();
  for (const item of store.sessions) map.set(item.id, item);
  const prevLatest = store.sessions.length ? store.sessions[store.sessions.length - 1].id : 0;
  const prevCount = store.sessions.length;
  for (const item of incoming) map.set(item.id, item);

  let merged = Array.from(map.values()).sort((a, b) => a.id - b.id);
  if (merged.length > MAX_SESSIONS) merged = merged.slice(-MAX_SESSIONS);

  if (merged.length !== prevCount || merged[merged.length - 1].id !== prevLatest) dirty = true;
  store.sessions = merged;
  return store.sessions;
}

// Đường dự phòng: gộp kết quả đã chốt của API gốc vào danh sách phiên (định dạng HTML).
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
// Chốt phiên chờ (ghi lịch sử đối soát) rồi dự đoán phiên kế tiếp bằng Markov-3 trên TOÀN BỘ phiên.
// Chỉ mẫu VIP / SIÊU VIP mới có dự đoán; mẫu Thường thì bỏ qua phiên (CHỜ MẪU VIP).
// =========================================================================
function processNewSessions(sessionsIn) {
  if (!sessionsIn || sessionsIn.length < 4) return null;

  const hyp = store.hyp;
  const latest = sessionsIn[sessionsIn.length - 1];
  const pending = hyp.pending;

  if (pending && latest.id >= pending.targetId) {
    const settled = sessionsIn.find(s => s.id === pending.targetId);

    if (settled) {
      const actualLabel = toViLabel(settled.result);
      const hist = hyp.history;

      if (!pending.skipped && !hist.some(h => h.phien === pending.targetId)) {
        hist.unshift({
          phien: pending.targetId,
          prediction: pending.prediction,
          confidence: pending.confidence,
          bridge: pending.bridge,
          tier: pending.tier,
          pattern: pending.pattern,
          actual: actualLabel,
          win: actualLabel === pending.prediction
        });
        if (hist.length > 200) hist.length = 200;
      }

      settleObservation(pending.targetId, {
        result: actualLabel,
        dice: settled.dices,
        sum: settled.point
      });
    }

    hyp.pending = null;
    dirty = true;
  }

  const next = predictNext(sessionsIn);
  const nextId = latest.id + 1;

  if (!hyp.pending || hyp.pending.targetId !== nextId) {
    const isVip = next.tier === 'vip' || next.tier === 'super';
    const tierLabel = next.tier === 'super' ? '★★ SIÊU VIP' : (next.tier === 'vip' ? '★ VIP' : 'Thường');
    const stat = `${next.st.conf.toFixed(1)}% (T:${next.st.T} · X:${next.st.X} / ${next.st.total} lần)`;

    if (isVip) {
      hyp.pending = {
        targetId: nextId,
        prediction: toViLabel(next.pred),
        confidence: Number(next.st.conf.toFixed(1)),
        bridge: `${tierLabel} ${next.pattern}`,
        tier: next.tier,
        pattern: next.pattern
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        skipped: false,
        tier: next.tier,
        tierLabel,
        pattern: next.pattern,
        prediction: toViLabel(next.pred),
        confidence: Number(next.st.conf.toFixed(1)),
        xacSuatLichSu: { T: next.st.T, X: next.st.X, tong: next.st.total },
        reason: `Mẫu ${next.pattern} (${tierLabel}) → ${toViLabel(next.pred)}. Xác suất lịch sử: ${stat}`
      };
    } else {
      hyp.pending = {
        targetId: nextId,
        prediction: null,
        confidence: null,
        skipped: true,
        bridge: `THƯỜNG ${next.pattern} · CHỜ MẪU VIP`,
        tier: next.tier,
        pattern: next.pattern
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        skipped: true,
        tier: next.tier,
        tierLabel,
        pattern: next.pattern,
        prediction: null,
        confidence: null,
        reason: `Mẫu ${next.pattern} là mẫu Thường — chỉ dự đoán mẫu VIP / SIÊU VIP nên bỏ qua phiên này.`
      };
    }

    addObservation(hyp.pending, { reason: hyp.lastAnalysis.reason });
  }

  dirty = true;
  return next;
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
  store.sessions = normalizeSessions(INITIAL_DATA.list);
  store.hyp = freshHyp();
  store.lastSourceSession = null;
  store.algorithmVersion = ALGORITHM_VERSION;

  await persistStore();

  console.log(
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: Markov-3 VIP (TXMD5). Đã xóa sạch dữ liệu cũ.`
  );
}

// KPI như renderAll của HTML: tỉ lệ đúng và gãy tối đa của Tất cả / VIP / Siêu VIP trên toàn bộ phiên.
function markov3Summary() {
  if (!Array.isArray(store.sessions) || store.sessions.length < 4) return null;

  const { rows, wins, total, vipWins, vipTotal, superWins, superTotal } = computeAll(store.sessions);
  const evalAll = rows.filter(r => r.hasPred);
  const pct = (w, t) => (t ? `${(w / t * 100).toFixed(1)}%` : null);

  return {
    tat_ca: { dung: wins, tong: total, ty_le: pct(wins, total), gay_max: maxLoseOf(evalAll) },
    vip: {
      dung: vipWins, tong: vipTotal, ty_le: pct(vipWins, vipTotal),
      gay_max: maxLoseOf(evalAll.filter(r => r.tier === 'vip' || r.tier === 'super'))
    },
    sieu_vip: {
      dung: superWins, tong: superTotal, ty_le: pct(superWins, superTotal),
      gay_max: maxLoseOf(evalAll.filter(r => r.tier === 'super'))
    }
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
      thuat_toan: 'TXMD5 · Markov-3 VIP — chỉ dự đoán mẫu VIP / SIÊU VIP',
      tong: hist.length,
      dung: wins,
      sai: losses,
      ty_le: hist.length ? `${((wins / hist.length) * 100).toFixed(1)}%` : '0.0%',
      chuoi_thua_hien_tai: getLossStreak(),
      markov3: markov3Summary(),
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
  seedSessions();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Denius MD5 API listening on 0.0.0.0:${PORT}`);
  });

  await syncOnce();

  console.log(
    `Source polling interval: ${POLL_INTERVAL_MS}ms; Markov-3 VIP; nguồn: history.list (dự phòng data.nextSession)`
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
