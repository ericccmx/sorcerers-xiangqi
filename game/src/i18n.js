// UI language: English by default, Traditional Chinese on request (remembered per device)
const STR = {
  en: {
    name1: 'Sorcerer’s', name2: 'Xiangqi', logo: 'Sorcerer’s Xiangqi', logoSub: '巫師 · 象棋', docTitle: 'Sorcerer’s Xiangqi', loading: 'The stone army stirs…', enter: 'Enter',
    new: 'New', undo: 'Undo', view: 'View', spec: 'Watch', setup: 'Setup', soundOn: 'Sound', soundOff: 'Muted', lang: '中文',
    tNew: 'New game', tUndo: 'Undo', tView: 'Change viewpoint (V)', tSpec: 'Watch the selected piece up close (F)', tSetup: 'Game setup', tSound: 'Sound', tLang: '切換至中文',
    hint: 'Click a piece, then a glowing point · Drag to look · Scroll to zoom · V: viewpoint · R: whole board · Watch: see any piece up close',
    hintTouch: 'Tap a piece, then a glowing point · Drag to look · Pinch to zoom · Watch, then tap any piece to see it up close',
    menuTitle: 'New Game', opponent: 'Opponent', vsAI: 'Computer', local: 'Two players', online: 'Online',
    level: 'Difficulty', lv1: 'Novice', lv2: 'Easy', lv3: 'Medium', lv4: 'Hard', lv5: 'Master',
    side: 'Play as', red: 'Red · moves first', black: 'Black · moves second',
    camera: 'Camera', swing: 'Follow the side to move', fixed: 'Stay on red',
    brightness: 'Brightness', dim: 'Dim', normal: 'Normal', bright: 'Bright',
    language: 'Language',
    room: 'Room', create: 'Create room', or: 'or', roomCode: 'Code', join: 'Join', start: 'Begin',
    redMove: 'Red to move', blackMove: 'Black to move', redThink: 'Red is thinking…', blackThink: 'Black is thinking…',
    redWins: 'Red Wins', blackWins: 'Black Wins', draw: 'Draw', check: 'Check!',
    mate: 'Checkmate', stall: 'No legal moves', resign: 'Resigned',
    views: ['Whole board', 'Behind the red general', 'On the river bank', 'Facing the black army'],
    watching: 'Watching', specHelp: 'Drag to turn · Scroll to zoom · Arrow keys work too · Esc to return', specHelpTouch: 'Drag to turn · Pinch to zoom', back: 'Back to the board', pickWatch: 'Choose any piece to watch', pickWatchTouch: 'Tap any piece to watch it', prevPiece: 'Previous piece', nextPiece: 'Next piece',
    rules: { king: 'Steps one point straight within the palace. The two generals may never face each other down an open file.', advisor: 'Steps one point diagonally, never leaving the palace.', elephant: 'Moves exactly two points diagonally. Cannot cross the river, and is stopped by a piece in between.', horse: 'One point straight, then one diagonally outward. Blocked by a piece directly beside it.', chariot: 'Moves any distance along a file or rank.', cannon: 'Moves like a chariot, but captures by leaping over exactly one piece.', pawn: 'Steps one point forward. Once across the river it may also step sideways.' },
    pieces: { king: ['General', 'General'], advisor: ['Advisor', 'Advisor'], elephant: ['Elephant', 'Elephant'], horse: ['Horse', 'Horse'], chariot: ['Chariot', 'Chariot'], cannon: ['Cannon', 'Cannon'], pawn: ['Soldier', 'Soldier'] },
    redSide: 'Red', blackSide: 'Black',
    vsLine: (lv, side) => `vs computer · ${lv} · you play ${side}`, localLine: 'Two players, one device',
    onlineLine: code => `Online · room <b>${code}</b>`, youPlay: s => `you play ${s}`, spectating: 'spectating',
    opp: 'opponent', oppOn: 'online', oppOff: 'offline', watchers: n => `${n} watching`, reconnecting: 'reconnecting…',
    rematch: 'Rematch', waiting: 'Waiting…', resignBtn: 'Resign', confirmResign: 'Confirm resign?',
    connecting: 'Connecting…', roomFull: 'Room is full — you will spectate', oppReady: 'Opponent is here — begin!', waitOpp: 'Waiting for an opponent to join…',
    copyLink: 'Copy link', copied: 'Copied', badCode: 'That room code doesn’t look right',
  },
  zh: {
    name1: '巫 師', name2: '象 棋', logo: '巫師象棋', logoSub: 'Sorcerer’s Xiangqi', docTitle: '巫師 · 象棋', loading: '石 兵 甦 醒 …', enter: '入 局',
    new: '新局', undo: '悔棋', view: '視角', spec: '觀', setup: '對局', soundOn: '聲: 開', soundOff: '聲: 關', lang: 'EN',
    tNew: '新局', tUndo: '悔棋', tView: '切換視角 (V)', tSpec: '近觀所選棋子 (F)', tSetup: '對局設定', tSound: '聲音', tLang: 'Switch to English',
    hint: '點選棋子再點落點 · 拖曳環視 · 滾輪縮放 · V 切換視角 · R 回到全局 · 按「觀」再點任一棋子近觀',
    hintTouch: '點選棋子再點落點 · 拖曳環視 · 雙指縮放 · 按「觀」再點任一棋子近觀',
    menuTitle: '對 局', opponent: '對手', vsAI: '電腦', local: '雙人同機', online: '線上對戰',
    level: '難度', lv1: '入門', lv2: '初級', lv3: '中級', lv4: '高級', lv5: '大師',
    side: '執子', red: '執紅 · 先手', black: '執黑 · 後手',
    camera: '鏡頭', swing: '隨行棋方轉向', fixed: '固定紅方',
    brightness: '亮度', dim: '昏暗', normal: '標準', bright: '明亮',
    language: '語言',
    room: '房間', create: '建立房間', or: '或', roomCode: '房號', join: '加入', start: '入 局',
    redMove: '紅 方 行 棋', blackMove: '黑 方 行 棋', redThink: '紅 方 思 考 …', blackThink: '黑 方 思 考 …',
    redWins: '紅 勝', blackWins: '黑 勝', draw: '和 棋', check: '將 軍',
    mate: '將 死', stall: '困 斃', resign: '認 輸',
    views: ['全局', '主帥身後', '河岸', '對陣黑軍'],
    watching: '觀', specHelp: '拖曳轉動 · 滾輪遠近 · 方向鍵亦可 · Esc 返回', specHelpTouch: '拖曳轉動 · 雙指遠近', back: '返回棋盤', pickWatch: '點選任一棋子觀看', pickWatchTouch: '點選任一棋子觀看', prevPiece: '上一枚', nextPiece: '下一枚',
    rules: { king: '在九宮內直行或橫行一步；雙方將帥不可在同一直線上照面。', advisor: '在九宮內斜行一步。', elephant: '斜走兩步（田字），不可過河；象眼被塞則不能走。', horse: '先直一步再斜一步（日字）；馬腳被絆則不能走。', chariot: '直行或橫行，步數不限。', cannon: '走法如車；吃子時須隔一子跳吃。', pawn: '未過河只能向前一步；過河後可向前或左右一步。' },
    pieces: { king: ['帥', '將'], advisor: ['仕', '士'], elephant: ['相', '象'], horse: ['傌', '馬'], chariot: ['俥', '車'], cannon: ['炮', '砲'], pawn: ['兵', '卒'] },
    redSide: '紅', blackSide: '黑',
    vsLine: (lv, side) => `人機 · ${lv} · 你執${side}`, localLine: '雙人同機',
    onlineLine: code => `線上 · 房號 <b>${code}</b>`, youPlay: s => `你執${s}`, spectating: '觀戰中',
    opp: '對手', oppOn: '在線', oppOff: '未連線', watchers: n => `觀眾 ${n}`, reconnecting: '重新連線…',
    rematch: '再戰', waiting: '等待…', resignBtn: '認輸', confirmResign: '確認認輸？',
    connecting: '連線中…', roomFull: '房間已滿，你將觀戰', oppReady: '對手已就位 — 入局！', waitOpp: '等待對手加入…',
    copyLink: '複製連結', copied: '已複製', badCode: '房號格式不對',
  },
};

let lang = 'en';
try { const s = localStorage.getItem('xq-lang'); if (s === 'zh' || s === 'en') lang = s; } catch {}
const listeners = [];

export const getLang = () => lang;
export const t = (key, ...a) => { const v = STR[lang][key] ?? STR.en[key]; return typeof v === 'function' ? v(...a) : v; };
export function setLang(l) {
  lang = l === 'zh' ? 'zh' : 'en';
  try { localStorage.setItem('xq-lang', lang); } catch {}
  applyStatic();
  for (const f of listeners) f(lang);
}
export const onLang = f => listeners.push(f);

// static markup: data-i18n="key" sets the text, data-i18n-title="key" the tooltip, data-i18n-ph="key" the placeholder
export function applyStatic() {
  document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en';
  document.documentElement.classList.toggle('en', lang === 'en');
  document.title = t('docTitle');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
}
