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
const ALGORITHM_VERSION = 24;
// QUY TẮC DUY NHẤT: gãy thông 4 tay -> tay thứ 5 bỏ qua phiên, từ tay thứ 6 dự đoán bình thường.
const SKIP_AFTER_LOSSES = 4;

// Số phiên tối đa giữ lại (HTML giữ toàn bộ; 60000 phiên ≈ vài tuần).
const MAX_SESSIONS = 60000;

let dirty = false;

// =========================================================================
// TXMD5 · LIVE MONITOR & RISK ALERT v2 (601 phiên) — chép NGUYÊN VĂN từ file HTML:
// INITIAL_DATA / labelVN / flip / erf / twoSidedPValue / normalizeSessions /
// evalByFormula / evalNext / calcStatsForFormula. Cài đặt MẶC ĐỊNH của HTML:
// activeFormula = 'd1' (d₁×d₂×d₃ ≥ K), thresholdK = 28, alertThreshold = 3.
// Các hàm đọc sessions / activeFormula / thresholdK từ closure của createMonitor(sessions).
// Không còn thuật toán hay quy tắc cũ nào.
// =========================================================================
    const INITIAL_DATA = {"list":[{"id":7213627,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7213626,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7213625,"resultTruyenThong":"XIU","dices":[3,5,1],"point":9},{"id":7213624,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},{"id":7213623,"resultTruyenThong":"XIU","dices":[5,4,1],"point":10},{"id":7213622,"resultTruyenThong":"TAI","dices":[5,4,4],"point":13},{"id":7213621,"resultTruyenThong":"TAI","dices":[4,5,2],"point":11},{"id":7213620,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7213619,"resultTruyenThong":"TAI","dices":[6,2,6],"point":14},{"id":7213618,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7213617,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7213616,"resultTruyenThong":"TAI","dices":[6,6,1],"point":13},{"id":7213615,"resultTruyenThong":"TAI","dices":[6,2,5],"point":13},{"id":7213614,"resultTruyenThong":"XIU","dices":[1,4,3],"point":8},{"id":7213613,"resultTruyenThong":"XIU","dices":[2,1,4],"point":7},{"id":7213612,"resultTruyenThong":"TAI","dices":[5,5,5],"point":15},{"id":7213611,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7213610,"resultTruyenThong":"TAI","dices":[6,1,6],"point":13},{"id":7213609,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7213608,"resultTruyenThong":"TAI","dices":[3,5,3],"point":11},{"id":7213607,"resultTruyenThong":"TAI","dices":[6,6,3],"point":15},{"id":7213606,"resultTruyenThong":"XIU","dices":[1,3,4],"point":8},{"id":7213605,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},{"id":7213604,"resultTruyenThong":"XIU","dices":[1,2,2],"point":5},{"id":7213603,"resultTruyenThong":"XIU","dices":[2,5,1],"point":8},{"id":7213602,"resultTruyenThong":"TAI","dices":[4,1,6],"point":11},{"id":7213601,"resultTruyenThong":"XIU","dices":[1,3,3],"point":7},{"id":7213600,"resultTruyenThong":"XIU","dices":[5,2,2],"point":9},{"id":7213599,"resultTruyenThong":"XIU","dices":[2,1,5],"point":8},{"id":7213598,"resultTruyenThong":"XIU","dices":[3,1,5],"point":9},{"id":7213597,"resultTruyenThong":"TAI","dices":[6,3,4],"point":13},{"id":7213596,"resultTruyenThong":"TAI","dices":[6,3,6],"point":15},{"id":7213595,"resultTruyenThong":"TAI","dices":[4,3,4],"point":11},{"id":7213594,"resultTruyenThong":"XIU","dices":[1,1,6],"point":8},{"id":7213593,"resultTruyenThong":"TAI","dices":[3,5,5],"point":13},{"id":7213592,"resultTruyenThong":"XIU","dices":[3,1,1],"point":5},{"id":7213591,"resultTruyenThong":"XIU","dices":[1,5,3],"point":9},{"id":7213590,"resultTruyenThong":"TAI","dices":[5,2,4],"point":11},{"id":7213589,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7213588,"resultTruyenThong":"TAI","dices":[6,3,4],"point":13},{"id":7213587,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},{"id":7213586,"resultTruyenThong":"XIU","dices":[2,2,5],"point":9},{"id":7213585,"resultTruyenThong":"XIU","dices":[3,1,5],"point":9},{"id":7213584,"resultTruyenThong":"TAI","dices":[6,6,5],"point":17},{"id":7213583,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7213582,"resultTruyenThong":"TAI","dices":[2,4,5],"point":11},{"id":7213581,"resultTruyenThong":"XIU","dices":[3,2,4],"point":9},{"id":7213580,"resultTruyenThong":"XIU","dices":[3,3,3],"point":9},{"id":7213579,"resultTruyenThong":"XIU","dices":[2,1,2],"point":5},{"id":7213578,"resultTruyenThong":"XIU","dices":[2,4,2],"point":8},{"id":7213577,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7213576,"resultTruyenThong":"XIU","dices":[1,3,4],"point":8},{"id":7213575,"resultTruyenThong":"XIU","dices":[2,1,1],"point":4},{"id":7213574,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7213573,"resultTruyenThong":"TAI","dices":[1,4,6],"point":11},{"id":7213572,"resultTruyenThong":"XIU","dices":[2,1,6],"point":9},{"id":7213571,"resultTruyenThong":"TAI","dices":[2,6,5],"point":13},{"id":7213570,"resultTruyenThong":"XIU","dices":[2,1,2],"point":5},{"id":7213569,"resultTruyenThong":"TAI","dices":[4,6,3],"point":13},{"id":7213568,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7213567,"resultTruyenThong":"TAI","dices":[5,4,2],"point":11},{"id":7213566,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7213565,"resultTruyenThong":"TAI","dices":[6,6,5],"point":17},{"id":7213564,"resultTruyenThong":"TAI","dices":[4,5,5],"point":14},{"id":7213563,"resultTruyenThong":"TAI","dices":[5,3,5],"point":13},{"id":7213562,"resultTruyenThong":"XIU","dices":[4,3,3],"point":10},{"id":7213561,"resultTruyenThong":"TAI","dices":[5,1,5],"point":11},{"id":7213560,"resultTruyenThong":"TAI","dices":[1,6,6],"point":13},{"id":7213559,"resultTruyenThong":"XIU","dices":[3,5,2],"point":10},{"id":7213558,"resultTruyenThong":"XIU","dices":[5,1,4],"point":10},{"id":7213557,"resultTruyenThong":"TAI","dices":[5,2,6],"point":13},{"id":7213556,"resultTruyenThong":"TAI","dices":[4,2,6],"point":12},{"id":7213555,"resultTruyenThong":"XIU","dices":[4,2,3],"point":9},{"id":7213554,"resultTruyenThong":"TAI","dices":[4,5,3],"point":12},{"id":7213553,"resultTruyenThong":"XIU","dices":[2,6,1],"point":9},{"id":7213552,"resultTruyenThong":"XIU","dices":[2,3,3],"point":8},{"id":7213551,"resultTruyenThong":"TAI","dices":[3,5,5],"point":13},{"id":7213550,"resultTruyenThong":"TAI","dices":[4,4,5],"point":13},{"id":7213549,"resultTruyenThong":"TAI","dices":[4,5,3],"point":12},{"id":7213548,"resultTruyenThong":"XIU","dices":[3,2,2],"point":7},{"id":7213547,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},{"id":7213546,"resultTruyenThong":"XIU","dices":[1,2,5],"point":8},{"id":7213545,"resultTruyenThong":"XIU","dices":[2,4,1],"point":7},{"id":7213544,"resultTruyenThong":"TAI","dices":[5,5,2],"point":12},{"id":7213543,"resultTruyenThong":"TAI","dices":[5,5,2],"point":12},{"id":7213542,"resultTruyenThong":"TAI","dices":[5,3,3],"point":11},{"id":7213541,"resultTruyenThong":"XIU","dices":[2,2,4],"point":8},{"id":7213540,"resultTruyenThong":"TAI","dices":[4,2,6],"point":12},{"id":7213539,"resultTruyenThong":"XIU","dices":[4,1,2],"point":7},{"id":7213538,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},{"id":7213537,"resultTruyenThong":"XIU","dices":[5,1,4],"point":10},{"id":7213536,"resultTruyenThong":"XIU","dices":[1,1,6],"point":8},{"id":7213535,"resultTruyenThong":"TAI","dices":[5,3,5],"point":13},{"id":7213534,"resultTruyenThong":"XIU","dices":[6,1,1],"point":8},{"id":7213533,"resultTruyenThong":"TAI","dices":[5,6,5],"point":16},{"id":7213532,"resultTruyenThong":"TAI","dices":[6,3,2],"point":11},{"id":7213531,"resultTruyenThong":"XIU","dices":[5,2,1],"point":8},{"id":7213530,"resultTruyenThong":"XIU","dices":[3,1,5],"point":9},{"id":7213529,"resultTruyenThong":"XIU","dices":[1,1,4],"point":6},{"id":7213528,"resultTruyenThong":"XIU","dices":[1,3,6],"point":10},{"id":7213527,"resultTruyenThong":"TAI","dices":[3,2,6],"point":11},{"id":7213526,"resultTruyenThong":"TAI","dices":[1,6,5],"point":12},{"id":7213525,"resultTruyenThong":"XIU","dices":[3,3,4],"point":10},{"id":7213524,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7213523,"resultTruyenThong":"XIU","dices":[2,3,1],"point":6},{"id":7213522,"resultTruyenThong":"XIU","dices":[1,5,1],"point":7},{"id":7213521,"resultTruyenThong":"TAI","dices":[4,5,4],"point":13},{"id":7213520,"resultTruyenThong":"XIU","dices":[3,5,2],"point":10},{"id":7213519,"resultTruyenThong":"XIU","dices":[3,1,3],"point":7},{"id":7213518,"resultTruyenThong":"TAI","dices":[5,6,5],"point":16},{"id":7213517,"resultTruyenThong":"TAI","dices":[6,5,5],"point":16},{"id":7213516,"resultTruyenThong":"TAI","dices":[4,6,4],"point":14},{"id":7213515,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7213514,"resultTruyenThong":"TAI","dices":[3,6,5],"point":14},{"id":7213513,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},{"id":7213512,"resultTruyenThong":"XIU","dices":[2,5,3],"point":10},{"id":7213511,"resultTruyenThong":"TAI","dices":[5,2,6],"point":13},{"id":7213510,"resultTruyenThong":"TAI","dices":[6,3,2],"point":11},{"id":7213509,"resultTruyenThong":"XIU","dices":[3,6,1],"point":10},{"id":7213508,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7213507,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7213506,"resultTruyenThong":"XIU","dices":[3,2,3],"point":8},{"id":7213505,"resultTruyenThong":"XIU","dices":[1,3,1],"point":5},{"id":7213504,"resultTruyenThong":"TAI","dices":[5,2,4],"point":11},{"id":7213503,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7213502,"resultTruyenThong":"TAI","dices":[3,5,6],"point":14},{"id":7213501,"resultTruyenThong":"XIU","dices":[5,1,2],"point":8},{"id":7213500,"resultTruyenThong":"TAI","dices":[4,3,4],"point":11},{"id":7213499,"resultTruyenThong":"XIU","dices":[5,3,1],"point":9},{"id":7213498,"resultTruyenThong":"XIU","dices":[3,1,6],"point":10},{"id":7213497,"resultTruyenThong":"XIU","dices":[4,3,1],"point":8},{"id":7213496,"resultTruyenThong":"XIU","dices":[3,2,3],"point":8},{"id":7213495,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},{"id":7213494,"resultTruyenThong":"XIU","dices":[1,5,1],"point":7},{"id":7213493,"resultTruyenThong":"XIU","dices":[2,3,1],"point":6},{"id":7213492,"resultTruyenThong":"XIU","dices":[2,4,4],"point":10},{"id":7213491,"resultTruyenThong":"XIU","dices":[1,2,5],"point":8},{"id":7213490,"resultTruyenThong":"TAI","dices":[5,5,6],"point":16},{"id":7213489,"resultTruyenThong":"XIU","dices":[1,3,4],"point":8},{"id":7213488,"resultTruyenThong":"TAI","dices":[4,1,6],"point":11},{"id":7213487,"resultTruyenThong":"TAI","dices":[6,2,4],"point":12},{"id":7213486,"resultTruyenThong":"TAI","dices":[4,3,6],"point":13},{"id":7213485,"resultTruyenThong":"XIU","dices":[2,2,2],"point":6},{"id":7213484,"resultTruyenThong":"TAI","dices":[6,4,2],"point":12},{"id":7213483,"resultTruyenThong":"TAI","dices":[6,6,4],"point":16},{"id":7213482,"resultTruyenThong":"TAI","dices":[2,4,6],"point":12},{"id":7213481,"resultTruyenThong":"TAI","dices":[3,5,4],"point":12},{"id":7213480,"resultTruyenThong":"TAI","dices":[6,3,6],"point":15},{"id":7213479,"resultTruyenThong":"TAI","dices":[6,6,6],"point":18},{"id":7213478,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},{"id":7213477,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},{"id":7213476,"resultTruyenThong":"XIU","dices":[2,1,1],"point":4},{"id":7213475,"resultTruyenThong":"TAI","dices":[5,6,1],"point":12},{"id":7213474,"resultTruyenThong":"TAI","dices":[5,5,4],"point":14},{"id":7213473,"resultTruyenThong":"XIU","dices":[2,6,2],"point":10},{"id":7213472,"resultTruyenThong":"XIU","dices":[5,2,2],"point":9},{"id":7213471,"resultTruyenThong":"TAI","dices":[3,4,5],"point":12},{"id":7213470,"resultTruyenThong":"XIU","dices":[1,5,2],"point":8},{"id":7213469,"resultTruyenThong":"XIU","dices":[3,4,1],"point":8},{"id":7213468,"resultTruyenThong":"XIU","dices":[6,3,1],"point":10},{"id":7213467,"resultTruyenThong":"XIU","dices":[3,1,5],"point":9},{"id":7213466,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},{"id":7213465,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},{"id":7213464,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7213463,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7213462,"resultTruyenThong":"TAI","dices":[3,3,6],"point":12},{"id":7213461,"resultTruyenThong":"XIU","dices":[1,5,2],"point":8},{"id":7213460,"resultTruyenThong":"XIU","dices":[2,4,3],"point":9},{"id":7213459,"resultTruyenThong":"TAI","dices":[3,6,5],"point":14},{"id":7213458,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},{"id":7213457,"resultTruyenThong":"TAI","dices":[3,2,6],"point":11},{"id":7213456,"resultTruyenThong":"XIU","dices":[1,4,4],"point":9},{"id":7213455,"resultTruyenThong":"TAI","dices":[5,6,5],"point":16},{"id":7213454,"resultTruyenThong":"TAI","dices":[3,6,4],"point":13},{"id":7213453,"resultTruyenThong":"TAI","dices":[5,5,6],"point":16},{"id":7213452,"resultTruyenThong":"TAI","dices":[3,5,3],"point":11},{"id":7213451,"resultTruyenThong":"TAI","dices":[5,5,1],"point":11},{"id":7213450,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7213449,"resultTruyenThong":"TAI","dices":[5,4,3],"point":12},{"id":7213448,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},{"id":7213447,"resultTruyenThong":"XIU","dices":[4,1,1],"point":6},{"id":7213446,"resultTruyenThong":"XIU","dices":[2,4,4],"point":10},{"id":7213445,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},{"id":7213444,"resultTruyenThong":"TAI","dices":[6,3,5],"point":14},{"id":7213443,"resultTruyenThong":"TAI","dices":[3,3,5],"point":11},{"id":7213442,"resultTruyenThong":"TAI","dices":[6,2,4],"point":12},{"id":7213441,"resultTruyenThong":"XIU","dices":[3,5,2],"point":10},{"id":7213440,"resultTruyenThong":"XIU","dices":[2,5,1],"point":8},{"id":7213439,"resultTruyenThong":"TAI","dices":[5,6,4],"point":15},{"id":7213438,"resultTruyenThong":"XIU","dices":[5,2,3],"point":10},{"id":7213437,"resultTruyenThong":"TAI","dices":[2,6,4],"point":12},{"id":7213436,"resultTruyenThong":"XIU","dices":[5,1,3],"point":9},{"id":7213435,"resultTruyenThong":"TAI","dices":[3,5,6],"point":14},{"id":7213434,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7213433,"resultTruyenThong":"TAI","dices":[6,2,6],"point":14},{"id":7213432,"resultTruyenThong":"XIU","dices":[1,3,1],"point":5},{"id":7213431,"resultTruyenThong":"TAI","dices":[4,5,5],"point":14},{"id":7213430,"resultTruyenThong":"TAI","dices":[4,6,3],"point":13},{"id":7213429,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},{"id":7213428,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10},{"id":7213427,"resultTruyenThong":"TAI","dices":[6,6,4],"point":16},{"id":7213426,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7213425,"resultTruyenThong":"TAI","dices":[6,1,4],"point":11},{"id":7213424,"resultTruyenThong":"TAI","dices":[5,2,6],"point":13},{"id":7213423,"resultTruyenThong":"TAI","dices":[6,4,2],"point":12},{"id":7213422,"resultTruyenThong":"TAI","dices":[5,4,2],"point":11},{"id":7213421,"resultTruyenThong":"TAI","dices":[6,4,3],"point":13},{"id":7213420,"resultTruyenThong":"XIU","dices":[4,1,5],"point":10},{"id":7213419,"resultTruyenThong":"TAI","dices":[4,3,6],"point":13},{"id":7213418,"resultTruyenThong":"TAI","dices":[5,5,5],"point":15},{"id":7211232,"resultTruyenThong":"XIU","dices":[1,2,2],"point":5},{"id":7211231,"resultTruyenThong":"TAI","dices":[4,6,3],"point":13},{"id":7211230,"resultTruyenThong":"TAI","dices":[6,5,5],"point":16},{"id":7211229,"resultTruyenThong":"TAI","dices":[6,4,1],"point":11},{"id":7211228,"resultTruyenThong":"TAI","dices":[5,6,3],"point":14},{"id":7211227,"resultTruyenThong":"XIU","dices":[2,3,5],"point":10},{"id":7211226,"resultTruyenThong":"XIU","dices":[4,2,1],"point":7},{"id":7211225,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},{"id":7211224,"resultTruyenThong":"TAI","dices":[6,3,5],"point":14},{"id":7211223,"resultTruyenThong":"TAI","dices":[6,5,6],"point":17},{"id":7211222,"resultTruyenThong":"XIU","dices":[2,3,5],"point":10},{"id":7211221,"resultTruyenThong":"TAI","dices":[4,4,4],"point":12},{"id":7211220,"resultTruyenThong":"TAI","dices":[5,1,6],"point":12},{"id":7211219,"resultTruyenThong":"XIU","dices":[1,4,2],"point":7},{"id":7211218,"resultTruyenThong":"XIU","dices":[5,4,1],"point":10},{"id":7211217,"resultTruyenThong":"TAI","dices":[4,1,6],"point":11},{"id":7211216,"resultTruyenThong":"XIU","dices":[3,2,1],"point":6},{"id":7211215,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},{"id":7211214,"resultTruyenThong":"TAI","dices":[5,4,5],"point":14},{"id":7211213,"resultTruyenThong":"XIU","dices":[5,1,4],"point":10},{"id":7211212,"resultTruyenThong":"XIU","dices":[5,2,3],"point":10},{"id":7211211,"resultTruyenThong":"TAI","dices":[6,3,3],"point":12},{"id":7211210,"resultTruyenThong":"XIU","dices":[2,2,1],"point":5},{"id":7211209,"resultTruyenThong":"XIU","dices":[3,1,1],"point":5},{"id":7211208,"resultTruyenThong":"TAI","dices":[5,4,4],"point":13},{"id":7211207,"resultTruyenThong":"TAI","dices":[3,2,6],"point":11},{"id":7211206,"resultTruyenThong":"TAI","dices":[4,4,6],"point":14},{"id":7211205,"resultTruyenThong":"TAI","dices":[1,6,5],"point":12},{"id":7211204,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7211203,"resultTruyenThong":"TAI","dices":[3,5,4],"point":12},{"id":7211202,"resultTruyenThong":"TAI","dices":[5,6,6],"point":17},{"id":7211201,"resultTruyenThong":"TAI","dices":[5,3,4],"point":12},{"id":7211200,"resultTruyenThong":"TAI","dices":[3,5,6],"point":14},{"id":7211199,"resultTruyenThong":"XIU","dices":[3,3,4],"point":10},{"id":7211198,"resultTruyenThong":"TAI","dices":[2,4,6],"point":12},{"id":7211197,"resultTruyenThong":"TAI","dices":[6,2,5],"point":13},{"id":7211196,"resultTruyenThong":"TAI","dices":[5,6,5],"point":16},{"id":7211195,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7211194,"resultTruyenThong":"TAI","dices":[4,1,6],"point":11},{"id":7211193,"resultTruyenThong":"TAI","dices":[5,5,4],"point":14},{"id":7211192,"resultTruyenThong":"TAI","dices":[5,4,5],"point":14},{"id":7211191,"resultTruyenThong":"XIU","dices":[6,1,2],"point":9},{"id":7211190,"resultTruyenThong":"TAI","dices":[4,2,6],"point":12},{"id":7211189,"resultTruyenThong":"XIU","dices":[3,3,3],"point":9},{"id":7211188,"resultTruyenThong":"TAI","dices":[6,3,6],"point":15},{"id":7211187,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7211186,"resultTruyenThong":"TAI","dices":[4,6,6],"point":16},{"id":7211185,"resultTruyenThong":"TAI","dices":[4,5,2],"point":11},{"id":7211184,"resultTruyenThong":"XIU","dices":[4,2,4],"point":10},{"id":7211183,"resultTruyenThong":"XIU","dices":[2,6,1],"point":9},{"id":7211182,"resultTruyenThong":"TAI","dices":[4,3,5],"point":12},{"id":7211181,"resultTruyenThong":"XIU","dices":[3,4,2],"point":9},{"id":7211180,"resultTruyenThong":"TAI","dices":[2,6,4],"point":12},{"id":7211179,"resultTruyenThong":"TAI","dices":[5,6,2],"point":13},{"id":7211178,"resultTruyenThong":"TAI","dices":[1,6,4],"point":11},{"id":7211177,"resultTruyenThong":"TAI","dices":[4,6,2],"point":12},{"id":7211176,"resultTruyenThong":"XIU","dices":[2,4,2],"point":8},{"id":7211175,"resultTruyenThong":"TAI","dices":[5,6,3],"point":14},{"id":7211174,"resultTruyenThong":"TAI","dices":[1,4,6],"point":11},{"id":7211173,"resultTruyenThong":"TAI","dices":[6,1,5],"point":12},{"id":7211172,"resultTruyenThong":"TAI","dices":[6,2,4],"point":12},{"id":7211171,"resultTruyenThong":"XIU","dices":[2,6,2],"point":10},{"id":7211170,"resultTruyenThong":"TAI","dices":[3,6,6],"point":15},{"id":7211169,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7211168,"resultTruyenThong":"TAI","dices":[5,5,4],"point":14},{"id":7211167,"resultTruyenThong":"TAI","dices":[6,3,5],"point":14},{"id":7211166,"resultTruyenThong":"XIU","dices":[5,4,1],"point":10},{"id":7211165,"resultTruyenThong":"TAI","dices":[6,3,4],"point":13},{"id":7211164,"resultTruyenThong":"TAI","dices":[3,4,5],"point":12},{"id":7211163,"resultTruyenThong":"XIU","dices":[2,4,2],"point":8},{"id":7211162,"resultTruyenThong":"TAI","dices":[5,6,1],"point":12},{"id":7211161,"resultTruyenThong":"TAI","dices":[1,5,5],"point":11},{"id":7211160,"resultTruyenThong":"XIU","dices":[3,3,1],"point":7},{"id":7211159,"resultTruyenThong":"TAI","dices":[5,5,4],"point":14},{"id":7211158,"resultTruyenThong":"TAI","dices":[6,5,3],"point":14},{"id":7211157,"resultTruyenThong":"XIU","dices":[5,1,2],"point":8},{"id":7211156,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7211155,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},{"id":7211154,"resultTruyenThong":"TAI","dices":[6,3,6],"point":15},{"id":7211153,"resultTruyenThong":"XIU","dices":[4,4,2],"point":10},{"id":7211152,"resultTruyenThong":"XIU","dices":[4,2,4],"point":10},{"id":7211151,"resultTruyenThong":"TAI","dices":[6,6,5],"point":17},{"id":7211150,"resultTruyenThong":"TAI","dices":[3,2,6],"point":11},{"id":7211149,"resultTruyenThong":"XIU","dices":[2,2,3],"point":7},{"id":7211148,"resultTruyenThong":"XIU","dices":[2,3,5],"point":10},{"id":7211147,"resultTruyenThong":"TAI","dices":[4,3,6],"point":13},{"id":7211146,"resultTruyenThong":"XIU","dices":[3,1,2],"point":6},{"id":7211145,"resultTruyenThong":"TAI","dices":[6,2,4],"point":12},{"id":7211144,"resultTruyenThong":"TAI","dices":[5,3,3],"point":11},{"id":7211143,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},{"id":7211142,"resultTruyenThong":"TAI","dices":[6,4,3],"point":13},{"id":7211141,"resultTruyenThong":"XIU","dices":[3,1,1],"point":5},{"id":7211140,"resultTruyenThong":"XIU","dices":[3,2,3],"point":8},{"id":7211139,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7211138,"resultTruyenThong":"TAI","dices":[5,2,4],"point":11},{"id":7211137,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},{"id":7211136,"resultTruyenThong":"XIU","dices":[2,2,5],"point":9},{"id":7211135,"resultTruyenThong":"XIU","dices":[1,2,2],"point":5},{"id":7211134,"resultTruyenThong":"XIU","dices":[6,1,1],"point":8},{"id":7211133,"resultTruyenThong":"XIU","dices":[2,2,2],"point":6},{"id":7211132,"resultTruyenThong":"XIU","dices":[1,4,5],"point":10},{"id":7211131,"resultTruyenThong":"XIU","dices":[2,2,4],"point":8},{"id":7211130,"resultTruyenThong":"XIU","dices":[2,1,3],"point":6},{"id":7211129,"resultTruyenThong":"TAI","dices":[6,1,6],"point":13},{"id":7211128,"resultTruyenThong":"XIU","dices":[2,6,1],"point":9},{"id":7211127,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7211126,"resultTruyenThong":"XIU","dices":[2,2,1],"point":5},{"id":7211125,"resultTruyenThong":"XIU","dices":[4,4,2],"point":10},{"id":7211124,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},{"id":7211123,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7211122,"resultTruyenThong":"TAI","dices":[4,1,6],"point":11},{"id":7211121,"resultTruyenThong":"XIU","dices":[2,2,1],"point":5},{"id":7211120,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},{"id":7211119,"resultTruyenThong":"XIU","dices":[2,3,2],"point":7},{"id":7211118,"resultTruyenThong":"TAI","dices":[4,6,6],"point":16},{"id":7211117,"resultTruyenThong":"TAI","dices":[4,5,3],"point":12},{"id":7211116,"resultTruyenThong":"XIU","dices":[3,5,2],"point":10},{"id":7211115,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7211114,"resultTruyenThong":"XIU","dices":[3,3,1],"point":7},{"id":7211113,"resultTruyenThong":"XIU","dices":[1,3,4],"point":8},{"id":7211112,"resultTruyenThong":"TAI","dices":[5,2,6],"point":13},{"id":7211111,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},{"id":7211110,"resultTruyenThong":"TAI","dices":[1,5,6],"point":12},{"id":7211109,"resultTruyenThong":"TAI","dices":[1,6,6],"point":13},{"id":7211108,"resultTruyenThong":"XIU","dices":[6,3,1],"point":10},{"id":7211107,"resultTruyenThong":"XIU","dices":[2,6,1],"point":9},{"id":7211106,"resultTruyenThong":"XIU","dices":[5,4,1],"point":10},{"id":7211105,"resultTruyenThong":"XIU","dices":[1,2,2],"point":5},{"id":7211104,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7211103,"resultTruyenThong":"TAI","dices":[6,2,6],"point":14},{"id":7211102,"resultTruyenThong":"XIU","dices":[6,1,3],"point":10},{"id":7211101,"resultTruyenThong":"XIU","dices":[1,4,5],"point":10},{"id":7211100,"resultTruyenThong":"XIU","dices":[2,4,2],"point":8},{"id":7211099,"resultTruyenThong":"XIU","dices":[3,2,2],"point":7},{"id":7211098,"resultTruyenThong":"TAI","dices":[4,5,5],"point":14},{"id":7211097,"resultTruyenThong":"TAI","dices":[3,5,6],"point":14},{"id":7211096,"resultTruyenThong":"TAI","dices":[6,3,6],"point":15},{"id":7211095,"resultTruyenThong":"XIU","dices":[1,6,3],"point":10},{"id":7211094,"resultTruyenThong":"TAI","dices":[2,5,6],"point":13},{"id":7211093,"resultTruyenThong":"XIU","dices":[4,3,2],"point":9},{"id":7211092,"resultTruyenThong":"XIU","dices":[1,3,5],"point":9},{"id":7211091,"resultTruyenThong":"TAI","dices":[4,4,3],"point":11},{"id":7211090,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7211089,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7211088,"resultTruyenThong":"TAI","dices":[6,1,4],"point":11},{"id":7211087,"resultTruyenThong":"TAI","dices":[5,6,2],"point":13},{"id":7211086,"resultTruyenThong":"TAI","dices":[3,3,6],"point":12},{"id":7211085,"resultTruyenThong":"TAI","dices":[3,6,6],"point":15},{"id":7211084,"resultTruyenThong":"XIU","dices":[2,4,1],"point":7},{"id":7211083,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7211082,"resultTruyenThong":"TAI","dices":[3,5,6],"point":14},{"id":7211081,"resultTruyenThong":"XIU","dices":[2,4,2],"point":8},{"id":7211080,"resultTruyenThong":"XIU","dices":[3,2,1],"point":6},{"id":7211079,"resultTruyenThong":"XIU","dices":[1,4,4],"point":9},{"id":7211078,"resultTruyenThong":"TAI","dices":[1,4,6],"point":11},{"id":7211077,"resultTruyenThong":"TAI","dices":[3,5,3],"point":11},{"id":7211076,"resultTruyenThong":"TAI","dices":[6,6,4],"point":16},{"id":7211075,"resultTruyenThong":"XIU","dices":[5,2,2],"point":9},{"id":7211074,"resultTruyenThong":"TAI","dices":[6,3,2],"point":11},{"id":7211073,"resultTruyenThong":"TAI","dices":[3,5,3],"point":11},{"id":7211072,"resultTruyenThong":"TAI","dices":[5,4,6],"point":15},{"id":7211071,"resultTruyenThong":"TAI","dices":[5,5,4],"point":14},{"id":7211070,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7211069,"resultTruyenThong":"TAI","dices":[6,5,5],"point":16},{"id":7211068,"resultTruyenThong":"TAI","dices":[4,5,5],"point":14},{"id":7211067,"resultTruyenThong":"TAI","dices":[2,4,5],"point":11},{"id":7211066,"resultTruyenThong":"TAI","dices":[4,5,2],"point":11},{"id":7211065,"resultTruyenThong":"XIU","dices":[1,3,6],"point":10},{"id":7211064,"resultTruyenThong":"TAI","dices":[4,5,2],"point":11},{"id":7211063,"resultTruyenThong":"TAI","dices":[6,3,5],"point":14},{"id":7211062,"resultTruyenThong":"XIU","dices":[6,3,1],"point":10},{"id":7211061,"resultTruyenThong":"TAI","dices":[5,5,1],"point":11},{"id":7211060,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},{"id":7211059,"resultTruyenThong":"XIU","dices":[3,4,2],"point":9},{"id":7211058,"resultTruyenThong":"XIU","dices":[4,2,3],"point":9},{"id":7211057,"resultTruyenThong":"TAI","dices":[6,6,1],"point":13},{"id":7211056,"resultTruyenThong":"XIU","dices":[2,2,3],"point":7},{"id":7211055,"resultTruyenThong":"XIU","dices":[1,2,6],"point":9},{"id":7211054,"resultTruyenThong":"XIU","dices":[3,4,1],"point":8},{"id":7211053,"resultTruyenThong":"TAI","dices":[5,4,4],"point":13},{"id":7211052,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7211051,"resultTruyenThong":"TAI","dices":[6,5,3],"point":14},{"id":7211050,"resultTruyenThong":"XIU","dices":[1,5,2],"point":8},{"id":7211049,"resultTruyenThong":"TAI","dices":[2,6,5],"point":13},{"id":7211048,"resultTruyenThong":"TAI","dices":[3,3,6],"point":12},{"id":7211047,"resultTruyenThong":"TAI","dices":[3,6,4],"point":13},{"id":7211046,"resultTruyenThong":"TAI","dices":[3,5,5],"point":13},{"id":7211045,"resultTruyenThong":"TAI","dices":[2,4,5],"point":11},{"id":7211044,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},{"id":7211043,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},{"id":7211042,"resultTruyenThong":"TAI","dices":[4,5,2],"point":11},{"id":7211041,"resultTruyenThong":"XIU","dices":[2,3,3],"point":8},{"id":7211040,"resultTruyenThong":"TAI","dices":[2,6,5],"point":13},{"id":7211039,"resultTruyenThong":"XIU","dices":[4,2,3],"point":9},{"id":7211038,"resultTruyenThong":"XIU","dices":[3,4,1],"point":8},{"id":7211037,"resultTruyenThong":"TAI","dices":[3,5,4],"point":12},{"id":7211036,"resultTruyenThong":"XIU","dices":[1,5,4],"point":10},{"id":7211035,"resultTruyenThong":"TAI","dices":[6,6,2],"point":14},{"id":7211034,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7211033,"resultTruyenThong":"XIU","dices":[2,2,2],"point":6},{"id":7211032,"resultTruyenThong":"XIU","dices":[2,6,1],"point":9},{"id":7211031,"resultTruyenThong":"TAI","dices":[5,4,5],"point":14},{"id":7210146,"resultTruyenThong":"XIU","dices":[5,1,4],"point":10},{"id":7210145,"resultTruyenThong":"TAI","dices":[1,5,5],"point":11},{"id":7210144,"resultTruyenThong":"TAI","dices":[5,6,2],"point":13},{"id":7210143,"resultTruyenThong":"TAI","dices":[6,2,4],"point":12},{"id":7210142,"resultTruyenThong":"XIU","dices":[2,1,5],"point":8},{"id":7210141,"resultTruyenThong":"XIU","dices":[4,2,2],"point":8},{"id":7210140,"resultTruyenThong":"XIU","dices":[3,1,6],"point":10},{"id":7210139,"resultTruyenThong":"TAI","dices":[2,5,5],"point":12},{"id":7210138,"resultTruyenThong":"TAI","dices":[6,2,3],"point":11},{"id":7210137,"resultTruyenThong":"TAI","dices":[2,4,6],"point":12},{"id":7210136,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7210135,"resultTruyenThong":"TAI","dices":[4,4,3],"point":11},{"id":7210134,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},{"id":7210133,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7210132,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},{"id":7210131,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},{"id":7210130,"resultTruyenThong":"XIU","dices":[1,1,4],"point":6},{"id":7210129,"resultTruyenThong":"XIU","dices":[4,1,1],"point":6},{"id":7210128,"resultTruyenThong":"TAI","dices":[4,3,5],"point":12},{"id":7210127,"resultTruyenThong":"TAI","dices":[2,5,5],"point":12},{"id":7210126,"resultTruyenThong":"TAI","dices":[5,1,6],"point":12},{"id":7210125,"resultTruyenThong":"TAI","dices":[4,5,4],"point":13},{"id":7210124,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7210123,"resultTruyenThong":"XIU","dices":[2,1,1],"point":4},{"id":7210122,"resultTruyenThong":"XIU","dices":[1,6,3],"point":10},{"id":7210121,"resultTruyenThong":"XIU","dices":[1,2,1],"point":4},{"id":7210120,"resultTruyenThong":"TAI","dices":[5,5,5],"point":15},{"id":7210119,"resultTruyenThong":"XIU","dices":[4,1,3],"point":8},{"id":7210118,"resultTruyenThong":"TAI","dices":[4,6,4],"point":14},{"id":7210117,"resultTruyenThong":"XIU","dices":[2,1,6],"point":9},{"id":7210116,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},{"id":7210115,"resultTruyenThong":"TAI","dices":[6,4,2],"point":12},{"id":7210114,"resultTruyenThong":"TAI","dices":[6,3,4],"point":13},{"id":7210113,"resultTruyenThong":"TAI","dices":[6,2,6],"point":14},{"id":7210112,"resultTruyenThong":"TAI","dices":[5,4,6],"point":15},{"id":7210111,"resultTruyenThong":"TAI","dices":[4,6,3],"point":13},{"id":7210110,"resultTruyenThong":"TAI","dices":[3,3,5],"point":11},{"id":7210109,"resultTruyenThong":"TAI","dices":[5,5,2],"point":12},{"id":7210108,"resultTruyenThong":"XIU","dices":[3,1,4],"point":8},{"id":7210107,"resultTruyenThong":"TAI","dices":[2,4,5],"point":11},{"id":7210106,"resultTruyenThong":"TAI","dices":[6,1,4],"point":11},{"id":7210105,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},{"id":7210104,"resultTruyenThong":"XIU","dices":[4,1,2],"point":7},{"id":7210103,"resultTruyenThong":"TAI","dices":[4,4,6],"point":14},{"id":7210102,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},{"id":7210101,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},{"id":7210100,"resultTruyenThong":"TAI","dices":[2,5,5],"point":12},{"id":7210099,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},{"id":7210098,"resultTruyenThong":"TAI","dices":[6,6,6],"point":18},{"id":7210097,"resultTruyenThong":"XIU","dices":[1,1,3],"point":5},{"id":7210096,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7210095,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},{"id":7210094,"resultTruyenThong":"TAI","dices":[4,3,5],"point":12},{"id":7210093,"resultTruyenThong":"TAI","dices":[6,4,4],"point":14},{"id":7210092,"resultTruyenThong":"XIU","dices":[2,2,4],"point":8},{"id":7210091,"resultTruyenThong":"TAI","dices":[2,4,5],"point":11},{"id":7210090,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},{"id":7210089,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},{"id":7210088,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7210087,"resultTruyenThong":"TAI","dices":[5,6,4],"point":15},{"id":7210086,"resultTruyenThong":"TAI","dices":[2,5,6],"point":13},{"id":7210085,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},{"id":7210084,"resultTruyenThong":"TAI","dices":[4,6,2],"point":12},{"id":7210083,"resultTruyenThong":"TAI","dices":[2,5,4],"point":11},{"id":7210082,"resultTruyenThong":"TAI","dices":[3,5,4],"point":12},{"id":7210081,"resultTruyenThong":"XIU","dices":[4,3,3],"point":10},{"id":7210080,"resultTruyenThong":"TAI","dices":[2,6,4],"point":12},{"id":7210079,"resultTruyenThong":"XIU","dices":[4,2,4],"point":10},{"id":7210078,"resultTruyenThong":"TAI","dices":[6,6,5],"point":17},{"id":7210077,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7210076,"resultTruyenThong":"TAI","dices":[3,5,4],"point":12},{"id":7210075,"resultTruyenThong":"XIU","dices":[2,4,4],"point":10},{"id":7210074,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},{"id":7210073,"resultTruyenThong":"XIU","dices":[2,6,2],"point":10},{"id":7210072,"resultTruyenThong":"TAI","dices":[5,6,4],"point":15},{"id":7210071,"resultTruyenThong":"XIU","dices":[4,1,5],"point":10},{"id":7210070,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},{"id":7210069,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},{"id":7210068,"resultTruyenThong":"TAI","dices":[3,6,3],"point":12},{"id":7210067,"resultTruyenThong":"XIU","dices":[3,1,1],"point":5},{"id":7210066,"resultTruyenThong":"XIU","dices":[3,3,1],"point":7},{"id":7210065,"resultTruyenThong":"XIU","dices":[4,2,1],"point":7},{"id":7210064,"resultTruyenThong":"TAI","dices":[4,5,5],"point":14},{"id":7210063,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7210062,"resultTruyenThong":"TAI","dices":[3,6,4],"point":13},{"id":7210061,"resultTruyenThong":"XIU","dices":[1,4,4],"point":9},{"id":7210060,"resultTruyenThong":"XIU","dices":[2,1,6],"point":9},{"id":7210059,"resultTruyenThong":"XIU","dices":[1,6,2],"point":9},{"id":7210058,"resultTruyenThong":"TAI","dices":[6,5,3],"point":14},{"id":7210057,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},{"id":7210056,"resultTruyenThong":"TAI","dices":[3,6,5],"point":14},{"id":7210055,"resultTruyenThong":"XIU","dices":[4,4,2],"point":10},{"id":7210054,"resultTruyenThong":"TAI","dices":[5,6,1],"point":12},{"id":7210053,"resultTruyenThong":"TAI","dices":[6,5,4],"point":15},{"id":7210052,"resultTruyenThong":"TAI","dices":[4,6,5],"point":15},{"id":7210051,"resultTruyenThong":"TAI","dices":[5,2,4],"point":11},{"id":7210050,"resultTruyenThong":"TAI","dices":[4,2,6],"point":12},{"id":7210049,"resultTruyenThong":"XIU","dices":[3,2,5],"point":10},{"id":7210048,"resultTruyenThong":"XIU","dices":[1,4,4],"point":9},{"id":7210047,"resultTruyenThong":"TAI","dices":[6,4,4],"point":14},{"id":7210046,"resultTruyenThong":"XIU","dices":[1,2,5],"point":8},{"id":7210045,"resultTruyenThong":"XIU","dices":[2,2,2],"point":6},{"id":7210044,"resultTruyenThong":"TAI","dices":[2,6,3],"point":11},{"id":7210043,"resultTruyenThong":"XIU","dices":[1,1,6],"point":8},{"id":7210042,"resultTruyenThong":"TAI","dices":[1,5,6],"point":12},{"id":7210041,"resultTruyenThong":"TAI","dices":[5,5,3],"point":13},{"id":7210040,"resultTruyenThong":"TAI","dices":[4,4,4],"point":12},{"id":7210039,"resultTruyenThong":"XIU","dices":[1,1,5],"point":7},{"id":7210038,"resultTruyenThong":"XIU","dices":[6,1,1],"point":8},{"id":7210037,"resultTruyenThong":"TAI","dices":[6,5,6],"point":17},{"id":7210036,"resultTruyenThong":"TAI","dices":[6,2,6],"point":14},{"id":7210035,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},{"id":7210034,"resultTruyenThong":"XIU","dices":[1,1,4],"point":6},{"id":7210033,"resultTruyenThong":"XIU","dices":[1,1,2],"point":4},{"id":7210032,"resultTruyenThong":"XIU","dices":[1,3,5],"point":9},{"id":7210031,"resultTruyenThong":"TAI","dices":[5,5,6],"point":16},{"id":7210030,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10},{"id":7210029,"resultTruyenThong":"TAI","dices":[5,3,5],"point":13},{"id":7210028,"resultTruyenThong":"TAI","dices":[4,3,4],"point":11},{"id":7210027,"resultTruyenThong":"TAI","dices":[4,2,5],"point":11},{"id":7210026,"resultTruyenThong":"TAI","dices":[3,6,4],"point":13},{"id":7210025,"resultTruyenThong":"XIU","dices":[1,5,3],"point":9},{"id":7210024,"resultTruyenThong":"XIU","dices":[5,3,2],"point":10},{"id":7210023,"resultTruyenThong":"TAI","dices":[6,4,4],"point":14},{"id":7210022,"resultTruyenThong":"XIU","dices":[5,1,1],"point":7},{"id":7210021,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},{"id":7210020,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10},{"id":7210019,"resultTruyenThong":"TAI","dices":[6,1,6],"point":13},{"id":7210018,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7210017,"resultTruyenThong":"TAI","dices":[5,2,5],"point":12},{"id":7210016,"resultTruyenThong":"XIU","dices":[1,6,1],"point":8},{"id":7210015,"resultTruyenThong":"TAI","dices":[4,5,6],"point":15},{"id":7210014,"resultTruyenThong":"XIU","dices":[2,2,6],"point":10},{"id":7210013,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7210012,"resultTruyenThong":"TAI","dices":[4,3,6],"point":13},{"id":7210011,"resultTruyenThong":"TAI","dices":[4,4,5],"point":13},{"id":7210010,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7210009,"resultTruyenThong":"XIU","dices":[1,3,1],"point":5},{"id":7210008,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7210007,"resultTruyenThong":"TAI","dices":[2,6,6],"point":14},{"id":7210006,"resultTruyenThong":"TAI","dices":[1,5,5],"point":11},{"id":7210005,"resultTruyenThong":"XIU","dices":[1,4,1],"point":6},{"id":7210004,"resultTruyenThong":"TAI","dices":[6,4,2],"point":12},{"id":7210003,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10},{"id":7210002,"resultTruyenThong":"XIU","dices":[6,1,2],"point":9},{"id":7210001,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},{"id":7210000,"resultTruyenThong":"XIU","dices":[4,2,2],"point":8},{"id":7209999,"resultTruyenThong":"TAI","dices":[1,5,6],"point":12},{"id":7209998,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},{"id":7209997,"resultTruyenThong":"TAI","dices":[5,5,6],"point":16},{"id":7209996,"resultTruyenThong":"TAI","dices":[1,6,6],"point":13},{"id":7209995,"resultTruyenThong":"TAI","dices":[6,5,2],"point":13},{"id":7209994,"resultTruyenThong":"TAI","dices":[2,6,5],"point":13},{"id":7209993,"resultTruyenThong":"XIU","dices":[4,3,1],"point":8},{"id":7209992,"resultTruyenThong":"XIU","dices":[4,1,4],"point":9},{"id":7209991,"resultTruyenThong":"XIU","dices":[2,2,2],"point":6},{"id":7209990,"resultTruyenThong":"TAI","dices":[5,3,5],"point":13},{"id":7209989,"resultTruyenThong":"TAI","dices":[6,6,3],"point":15},{"id":7209988,"resultTruyenThong":"TAI","dices":[4,6,1],"point":11},{"id":7209987,"resultTruyenThong":"TAI","dices":[5,4,4],"point":13},{"id":7209986,"resultTruyenThong":"XIU","dices":[2,2,1],"point":5},{"id":7209985,"resultTruyenThong":"XIU","dices":[6,2,1],"point":9},{"id":7209984,"resultTruyenThong":"XIU","dices":[2,1,1],"point":4},{"id":7209983,"resultTruyenThong":"TAI","dices":[3,4,6],"point":13},{"id":7209982,"resultTruyenThong":"XIU","dices":[1,3,2],"point":6},{"id":7209981,"resultTruyenThong":"XIU","dices":[2,3,4],"point":9},{"id":7209980,"resultTruyenThong":"XIU","dices":[4,3,1],"point":8},{"id":7209979,"resultTruyenThong":"TAI","dices":[4,5,4],"point":13},{"id":7209978,"resultTruyenThong":"XIU","dices":[1,1,5],"point":7},{"id":7209977,"resultTruyenThong":"XIU","dices":[1,1,2],"point":4},{"id":7209976,"resultTruyenThong":"XIU","dices":[2,3,1],"point":6},{"id":7209975,"resultTruyenThong":"TAI","dices":[6,5,2],"point":13},{"id":7209974,"resultTruyenThong":"TAI","dices":[3,2,6],"point":11},{"id":7209973,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},{"id":7209972,"resultTruyenThong":"TAI","dices":[6,6,5],"point":17},{"id":7209971,"resultTruyenThong":"TAI","dices":[5,3,6],"point":14},{"id":7209970,"resultTruyenThong":"TAI","dices":[6,4,6],"point":16},{"id":7209969,"resultTruyenThong":"TAI","dices":[3,3,6],"point":12},{"id":7209968,"resultTruyenThong":"XIU","dices":[2,6,1],"point":9},{"id":7209967,"resultTruyenThong":"XIU","dices":[1,3,5],"point":9},{"id":7209966,"resultTruyenThong":"TAI","dices":[4,4,3],"point":11},{"id":7209965,"resultTruyenThong":"TAI","dices":[6,5,2],"point":13},{"id":7209964,"resultTruyenThong":"XIU","dices":[2,5,2],"point":9},{"id":7209963,"resultTruyenThong":"TAI","dices":[6,5,6],"point":17},{"id":7209962,"resultTruyenThong":"XIU","dices":[4,3,1],"point":8},{"id":7209961,"resultTruyenThong":"TAI","dices":[5,2,6],"point":13},{"id":7209960,"resultTruyenThong":"TAI","dices":[4,6,4],"point":14},{"id":7209959,"resultTruyenThong":"TAI","dices":[5,4,5],"point":14},{"id":7209958,"resultTruyenThong":"XIU","dices":[4,5,1],"point":10}],"typeStat":{"TAI":335,"XIU":266}};

    const labelVN = (r) => r === 'TAI' ? 'TÀI' : 'XỈU';
    const flip = (r) => r === 'TAI' ? 'XIU' : 'TAI';

    function erf(x) {
      const s = x >= 0 ? 1 : -1;
      x = Math.abs(x);
      const t = 1 / (1 + 0.3275911 * x);
      const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
      return s * y;
    }
    function twoSidedPValue(wins, n) {
      if (n <= 0) return 1;
      const z = Math.abs(wins - 0.5 * n) / Math.sqrt(0.25 * n);
      return Math.max(0, Math.min(1, 1 - erf(z / Math.SQRT2)));
    }

    function normalizeSessions(rawList) {
      if (!Array.isArray(rawList)) return [];
      const map = new Map();
      for (const item of rawList) {
        const id = Number(item.id);
        const dices = Array.isArray(item.dices) ? item.dices.map(Number) : [];
        const point = item.point !== undefined ? Number(item.point) : dices.reduce((a, b) => a + b, 0);
        const res = (item.resultTruyenThong || item.result || (point >= 11 ? 'TAI' : 'XIU')).toUpperCase();
        if (!Number.isFinite(id) || !Number.isFinite(point)) continue;
        map.set(id, { id, dices, point, result: res === 'TAI' ? 'TAI' : 'XIU' });
      }
      return Array.from(map.values()).sort((a, b) => a.id - b.id);
    }

const MONITOR_DEFAULTS = { activeFormula: 'd1', thresholdK: 28, alertThreshold: 3 };

function createMonitor(sessions) {
    const activeFormula = MONITOR_DEFAULTS.activeFormula;
    const thresholdK = MONITOR_DEFAULTS.thresholdK;

    function evalByFormula(formulaKey, idx, kVal = thresholdK) {
      const s1 = sessions[idx - 1];
      if (!s1 || sessions[idx].id !== s1.id + 1) return null;
      if (formulaKey === 'alwaysT') {
        return { pred: 'TAI', detail: 'Luôn chọn TÀI' };
      }
      if (formulaKey === 'bet') {
        return { pred: s1.result, detail: `Theo t-1 (${labelVN(s1.result)})` };
      }
      if (formulaKey === 'd1') {
        const d = s1.dices;
        const prod = (d[0] || 0) * (d[1] || 0) * (d[2] || 0);
        return { pred: prod >= kVal ? 'TAI' : 'XIU', detail: `${d.join('×')} = ${prod} (${prod >= kVal ? '≥' : '<'}${kVal})` };
      }
      if (idx < 3 || sessions[idx - 1].id !== sessions[idx - 2].id + 1 || sessions[idx - 2].id !== sessions[idx - 3].id + 1) {
        return null;
      }
      const s2 = sessions[idx - 2], s3 = sessions[idx - 3];
      if (formulaKey === 'b') {
        const S = 2 * s1.point - s2.point - s3.point;
        return { pred: S >= 0 ? 'TAI' : 'XIU', detail: `S = 2×${s1.point}−${s2.point}−${s3.point} = ${S}` };
      }
      const S = 2 * s2.point - s1.point - s3.point;
      const raw = S >= 0 ? 'TAI' : 'XIU';
      const fl = s1.result !== s2.result;
      return { pred: fl ? flip(raw) : raw, detail: `M5:${raw[0]}(${S}) · ${fl ? 'ĐẢO 1-1' : 'GIỮ'}` };
    }

    function evalNext() {
      const n = sessions.length;
      if (n < 4) return null;
      const s1 = sessions[n - 1], s2 = sessions[n - 2], s3 = sessions[n - 3];
      if (activeFormula === 'd1') {
        const d = s1.dices;
        const prod = (d[0] || 0) * (d[1] || 0) * (d[2] || 0);
        return { pred: prod >= thresholdK ? 'TAI' : 'XIU', detail: `${d.join('×')} = ${prod} (${prod >= thresholdK ? '≥' : '<'}${thresholdK})` };
      }
      if (activeFormula === 'b') {
        const S = 2 * s1.point - s2.point - s3.point;
        return { pred: S >= 0 ? 'TAI' : 'XIU', detail: `S = 2×${s1.point}−${s2.point}−${s3.point} = ${S}` };
      }
      const S = 2 * s2.point - s1.point - s3.point;
      const raw = S >= 0 ? 'TAI' : 'XIU';
      const fl = s1.result !== s2.result;
      return { pred: fl ? flip(raw) : raw, detail: `M5:${raw[0]}(${S}) · ${fl ? 'ĐẢO 1-1' : 'GIỮ'}` };
    }

    function calcStatsForFormula(formulaKey, subsetFilter = null) {
      let wins = 0, total = 0, maxLose = 0, curL = 0;
      const outcomes = [];
      for (let i = 0; i < sessions.length; i++) {
        if (subsetFilter && !subsetFilter(sessions[i], i)) continue;
        const ev = evalByFormula(formulaKey, i);
        if (!ev) continue;
        const ok = ev.pred === sessions[i].result;
        total++;
        if (ok) { wins++; curL = 0; }
        else { curL++; if (curL > maxLose) maxLose = curL; }
        outcomes.push(ok ? 1 : 0);
      }
      const l50 = outcomes.slice(-50);
      const l50w = l50.reduce((a, b) => a + b, 0);
      return { wins, total, maxLose, l50w, l50n: l50.length };
    }

    return { evalByFormula, evalNext, calcStatsForFormula, activeFormula, thresholdK };
}

const toViLabel = (r) => (r === 'TAI' ? 'Tài' : 'Xỉu');

// Dự đoán phiên kế tiếp = evalNext() của HTML (cần >= 4 phiên).
function predictNext(sessions) {
  return createMonitor(sessions).evalNext();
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
    lastAnalysis: null,
    loseRun: 0,
    skipNext: false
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
      : null,
    loseRun: Number.isSafeInteger(Number(value.loseRun)) ? Math.max(0, Number(value.loseRun)) : 0,
    skipNext: Boolean(value.skipNext)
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
// Chốt phiên chờ (ghi lịch sử đối soát) rồi dự đoán phiên kế tiếp bằng evalNext() của HTML.
// Quy tắc duy nhất: gãy thông 4 tay -> tay thứ 5 bỏ qua phiên -> tay thứ 6 dự đoán bình thường.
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
        const win = actualLabel === pending.prediction;
        hist.unshift({
          phien: pending.targetId,
          prediction: pending.prediction,
          confidence: pending.confidence,
          bridge: pending.bridge,
          actual: actualLabel,
          win
        });
        if (hist.length > 200) hist.length = 200;

        if (win) {
          hyp.loseRun = 0;
        } else {
          hyp.loseRun += 1;
          if (hyp.loseRun >= SKIP_AFTER_LOSSES) {
            hyp.skipNext = true;
            hyp.loseRun = 0;
          }
        }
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
    if (hyp.skipNext) {
      // Tay thứ 5 sau khi gãy thông 4 tay: bỏ qua phiên, tay sau dự đoán bình thường.
      hyp.skipNext = false;
      hyp.pending = {
        targetId: nextId,
        prediction: null,
        confidence: null,
        skipped: true,
        bridge: `BỎ QUA · GÃY ${SKIP_AFTER_LOSSES} TAY`
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        skipped: true,
        prediction: null,
        confidence: null,
        signal: toViLabel(next.pred),
        detail: next.detail,
        reason: `Gãy thông ${SKIP_AFTER_LOSSES} tay → bỏ qua phiên này (tín hiệu gốc ${toViLabel(next.pred)}: ${next.detail}). Phiên sau dự đoán bình thường.`
      };
    } else {
      hyp.pending = {
        targetId: nextId,
        prediction: toViLabel(next.pred),
        confidence: null,
        bridge: `D1 · ${next.detail}`
      };
      hyp.lastAnalysis = {
        targetId: nextId,
        skipped: false,
        prediction: toViLabel(next.pred),
        confidence: null,
        detail: next.detail,
        reason: `D1: ${next.detail} → ${toViLabel(next.pred)}`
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
    `Đã chuyển sang thuật toán v${ALGORITHM_VERSION}: Live Monitor & Risk Alert v2 (TXMD5). Đã xóa sạch dữ liệu cũ.`
  );
}

// KPI như renderAll của HTML (công thức D1, K = 28): tỉ lệ thắng, 50 tay gần nhất, gãy hiện tại / tối đa,
// p-value, và Risk Alert (ngưỡng cảnh báo mặc định 3 tay).
function monitorSummary() {
  if (!Array.isArray(store.sessions) || store.sessions.length < 4) return null;

  const sessions = store.sessions;
  const monitor = createMonitor(sessions);
  const { wins, total, maxLose, l50w, l50n } = monitor.calcStatsForFormula(monitor.activeFormula);

  const outcomes = [];
  for (let i = 0; i < sessions.length; i++) {
    const ev = monitor.evalByFormula(monitor.activeFormula, i);
    if (ev) outcomes.push(ev.pred === sessions[i].result ? 1 : 0);
  }

  let tailLose = 0;
  for (let i = outcomes.length - 1; i >= 0; i--) {
    if (outcomes[i] === 0) tailLose++;
    else break;
  }

  const alertThreshold = MONITOR_DEFAULTS.alertThreshold;
  let canhBao = null;
  if (tailLose >= alertThreshold) canhBao = `GÃY ${tailLose} TAY`;
  else if (tailLose === alertThreshold - 1 && tailLose > 0) canhBao = 'CHÚ Ý';

  const pv = twoSidedPValue(wins, total);

  return {
    cong_thuc: `D1: d₁×d₂×d₃ ≥ ${monitor.thresholdK}`,
    ty_le_tat_ca: total ? `${((wins / total) * 100).toFixed(1)}%` : null,
    thang: wins,
    tong: total,
    gan_50_tay: l50n ? `${((l50w / l50n) * 100).toFixed(1)}%` : null,
    gay_hien_tai: tailLose,
    gay_max: maxLose,
    canh_bao_rui_ro: canhBao,
    p_value: pv < 0.0001 ? '<0.0001' : Number(pv.toFixed(4))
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
      thuat_toan: 'TXMD5 · Live Monitor & Risk Alert v2 — D1: d₁×d₂×d₃ ≥ 28',
      tong: hist.length,
      dung: wins,
      sai: losses,
      ty_le: hist.length ? `${((wins / hist.length) * 100).toFixed(1)}%` : '0.0%',
      chuoi_thua_hien_tai: getLossStreak(),
      live_monitor: monitorSummary(),
      quy_tac: `Gãy thông ${SKIP_AFTER_LOSSES} tay → tay thứ ${SKIP_AFTER_LOSSES + 1} bỏ qua phiên, tay thứ ${SKIP_AFTER_LOSSES + 2} dự đoán bình thường`,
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
    `Source polling interval: ${POLL_INTERVAL_MS}ms; Live Monitor v2; nguồn: history.list (dự phòng data.nextSession)`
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
