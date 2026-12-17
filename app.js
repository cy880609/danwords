/* ==================== 书词破 App ==================== */
'use strict';

const UNIT_PREFIX = '读写教程2';
const UNIT_NAMES = [1,2,3,4,5,6].map(n => UNIT_PREFIX + ' Unit ' + n);
// 老版本单元名 → 新版单元名，用于兼容已保存在本机的学习设置
const LEGACY_UNIT_MAP = Object.fromEntries([1,2,3,4,5,6].map(n => ['Unit ' + n, UNIT_PREFIX + ' Unit ' + n]));
const BUILTIN_WORDS = window.WORD_DATA.words.slice();
let WORDS = window.WORD_DATA.words;
const LS_KEY = 'danwords_v1';
const DAY = 86400000;
// 艾宾浩斯间隔（天）：不认识→10分钟, 有印象→1天, 认识→按等级递增
const INTERVALS = [1, 2, 4, 7, 15, 30, 60, 120];
const LEVEL_NAMES = ['新词','1天','2天','4天','7天','15天','30天','已掌握'];
const QUIZ_NAMES = {
  en2cn:'看词选义', cn2en:'看义选词', listen:'听音辨义',
  spell:'拼写测试', pic2word:'看图选词', word2pic:'看词选图', cloze:'例句填空'
};

const defaultState = () => ({
  settings: { dailyGoal: 20, reviewCap: 60, studyMode: 'quiz', rate: 0.9, sound: true, ttsMode: 'auto', simplify: false, units: UNIT_NAMES.slice(), remindOn: false, remindAt: '20:00', dark: false },
  coins: 0,
  // word -> {level, due, seen, correct, wrong, starred, last}
  prog: {},
  // 被「破」删除的词：word -> 时间戳（可从错题本恢复）
  broken: {},
  // 'YYYY-MM-DD' -> {learned:0, quiz:0, correct:0}
  history: {},
  lastStudyDate: '',
  // 已领取的成就 id -> 时间戳
  badges: {},
  // 累计统计
  stats: { bestStreak: 0, perfectQuiz: 0, totalQuiz: 0, chopCount: 0, pronounce: { good: 0, fair: 0, bad: 0 } },
  // 考试计划：{ name, examDate, total, goalSynced }
  plan: { name: '', examDate: '', total: 0, goalSynced: false },
  // 词汇量测试记录
  vtest: { history: [], best: 0, last: 0 },
  // 查词历史：{ word, at }
  lookup: [],
  // 小游戏记录：一站到底最高关、抢词最高分、对战战绩、消消练最佳、同义替换最高分
  games: { stand: 0, grab: 0, battle: { win: 0, lose: 0 }, match: 0, syno: 0 },
  // 铜板购：已兑换的装扮 id -> 时间戳
  shop: {},
  // 消耗型道具：{ makeup: 补签卡数量 }
  cards: { makeup: 0 },
  // 补签过的日期（YYYY-MM-DD），用来把断掉的那天补回连续打卡
  makeup: [],
  // 闯关地图：'单元名#关卡序号' -> { stars, best, at }
  levels: {},
  // 一起背：已加入的公开学习小组 id
  social: { groups: [] },
  // 本地最后修改时间（云端合并设置时用来判断谁更新）
  updatedAt: 0
});

let state = load();
let session = { queue: [], idx: 0, todayNew: 0,Reviewed:0 };
let quiz = { active:false, mode:'', list:[], idx:0, correct:0, answered:false };
let bookPage = 0, bookPageSize = 12;
let bookBatch = false, bookSelected = new Set(), bookVisible = [], bookPageSlice = [];

function load(){
  try{
    const raw = localStorage.getItem(LS_KEY);
    if(!raw) return defaultState();
    const s = JSON.parse(raw);
    const d = defaultState();
    s.settings = Object.assign(d.settings, s.settings||{});
    // 兼容旧版单元名：Unit N → 读写教程2 Unit N
    if(Array.isArray(s.settings.units)){
      s.settings.units = s.settings.units.map(u => LEGACY_UNIT_MAP[u] || u)
        .filter((u,i,a) => UNIT_NAMES.includes(u) && a.indexOf(u)===i);
      if(!s.settings.units.length) s.settings.units = UNIT_NAMES.slice();
    }
    s.prog = s.prog || {}; s.history = s.history || {};
    // 老版本没有 newDate / lastCountDate：按最后一次学习时间回填首次学习日
    Object.keys(s.prog).forEach(k=>{
      const p=s.prog[k]; if(!p) return;
      if(p.seen>0 && !p.newDate){
        const last=p.last?new Date(p.last):null;
        p.newDate = (last && !isNaN(last.getTime())) ? todayStr(last) : '2000-01-01';
      }
    });
    s.broken = s.broken || {};
    s.coins = s.coins || 0;
    s.badges = s.badges || {};
    s.stats = Object.assign({ bestStreak:0, perfectQuiz:0, totalQuiz:0, chopCount:0, pronounce:{good:0,fair:0,bad:0} }, s.stats||{});
    s.stats.pronounce = Object.assign({good:0,fair:0,bad:0}, s.stats.pronounce||{});
    s.plan = Object.assign({ name:'', examDate:'', total:0, goalSynced:false }, s.plan||{});
    s.vtest = Object.assign({ history:[], best:0, last:0 }, s.vtest||{});
    if(!Array.isArray(s.vtest.history)) s.vtest.history=[];
    s.lookup = Array.isArray(s.lookup) ? s.lookup : [];
    s.games = Object.assign({ stand:0, grab:0, battle:{win:0,lose:0}, match:0, syno:0 }, s.games||{});
    s.games.battle = Object.assign({win:0,lose:0}, s.games.battle||{});
    s.levels = s.levels || {};
    s.shop = s.shop || {};
    s.cards = Object.assign({ makeup:0 }, s.cards||{});
    s.cards.makeup = Math.max(0, Number(s.cards.makeup)||0);
    s.makeup = Array.isArray(s.makeup) ? s.makeup.filter(x=>typeof x==='string') : [];
    s.social = Object.assign({ groups:[] }, s.social||{});
    s.updatedAt = s.updatedAt||0;
    if(!Array.isArray(s.social.groups)) s.social.groups=[];
    s.social.groups=s.social.groups.map(Number).filter((x,i,a)=>Number.isFinite(x)&&x>0&&a.indexOf(x)===i).slice(0,5);
    return s;
  }catch(e){ return defaultState(); }
}
function save(){
  state.updatedAt=Date.now();
  localStorage.setItem(LS_KEY, JSON.stringify(state));
  if(Sync.logged){ clearTimeout(save._t); save._t=setTimeout(()=>Sync.upload(true),1500); }
}
// 重新计算可见词表（共享词库 + 我的词库）
function refreshWords(){
  const base = (window.WORD_DATA && window.WORD_DATA.words) || BUILTIN_WORDS;
  const mine = (typeof MyVocab !== 'undefined' && MyVocab.words) ? MyVocab.words : [];
  const seen = new Set(base.map(w => String(w.word || '').trim().toLowerCase()));
  const extra = mine.filter(w => !seen.has(String(w.word || '').trim().toLowerCase()));
  WORDS = base.concat(extra);
  if(typeof Levels!=='undefined') Levels.invalidate();
  App.renderHome(); App.renderSettings();
  const on = id => { const el=document.getElementById(id); return el && el.classList.contains('active'); };
  if(on('page-book')) App.renderBook();
  if(on('page-shelf')) App.renderShelf();
  if(on('page-profile')) App.renderProfile();
  if(on('page-mine')) MyVocab.render();
}
function todayStr(d=new Date()){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function getToday(){
  const k=todayStr();
  if(!state.history[k]) state.history[k]={learned:0,new:0,review:0,quiz:0,quizSets:0,correct:0,seconds:0,goalReward:false};
  const h=state.history[k];
  // 老版本 learned 混合了新学与复习；只在首次升级时继承，之后分开记录
  if(typeof h.new!=='number') h.new=h.learned||0;
  if(typeof h.review!=='number') h.review=0;
  if(typeof h.quizSets!=='number') h.quizSets=0;
  if(typeof h.seconds!=='number') h.seconds=0;
  if(typeof h.goalReward!=='boolean') h.goalReward=false;
  return h;
}
function todayNewCount(){ return getToday().new||0; }
function activeWords(){ return visibleWords().filter(w=>state.settings.units.includes(w.unit)); }
// 兼容传单词对象或单词字符串两种写法
function wkey(w){ return typeof w==='string' ? w : (w && (w.word || String(w))) || ''; }
function getProg(w){ return state.prog[wkey(w)] || null; }
function ensureProg(w){ const k=wkey(w); if(!state.prog[k]) state.prog[k]={level:0,due:0,seen:0,correct:0,wrong:0,starred:false,last:0}; return state.prog[k]; }
function isMastered(w){ const p=getProg(w); return !!(p && p.level>=7); }
// 「破」= 从词库彻底移除（可恢复）；与「已掌握」是两件事
function isBroken(w){ return !!state.broken[wkey(w)]; }
function visibleWords(){ return WORDS.filter(w=>!isBroken(w)); }
function breakWord(word){
  const k=String(word||'').trim(); if(!k) return;
  state.broken[k]=Date.now();
  state.stats.chopCount=(state.stats.chopCount||0)+1;
  save(); App.updateChrome();
  const refresh=()=>{
    const on=id=>{const el=document.getElementById(id);return el&&el.classList.contains('active');};
    if(on('page-shelf')) App.renderShelf();
    if(on('page-book')) App.renderBook();
    if(on('page-wrong')) App.renderWrong();
    if(on('page-unit')) App.renderUnitList();
    if(on('page-home')) App.renderHome();
    if(document.getElementById('detailModal').classList.contains('show')) Detail.close();
  };
  refresh();
  App.toast('已破：'+k+' 已移除', {label:'撤销', fn:()=>{ delete state.broken[k]; save(); refresh(); App.toast('已恢复'); }});
}
function restoreWord(word){
  delete state.broken[String(word||'').trim()]; save(); App.updateChrome();
  App.renderWrong();
  if(document.getElementById('page-unit').classList.contains('active')) App.renderUnitList();
  App.toast('已恢复');
}
function dueWords(){ const now=Date.now(); return activeWords().filter(w=>{const p=getProg(w); return p && p.seen>0 && p.due<=now && !isMastered(w);}); }
// 「新学」= 从没真正学过这个词。
// 注意：收藏 ☆ / 拼写练习 / 抽背会先建一条 prog 记录（seen 仍为 0），
// 如果这里只判断「有没有 prog」，被收藏过的词会同时从新学队列和复习队列消失 —— 永远学不到。
// 因此新学口径必须是「seen 为 0」，即还没被判定过一次。
function newWords(){ return activeWords().filter(w=>{ const p=getProg(w); return !p || !p.seen; }); }
function shuffle(a){ for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }
function sample(arr,n){ return shuffle(arr.slice()).slice(0,n); }
function escapeHtml(s){ return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

/* ==================== 学习计数：卡片 / 拼写 / 抽背 共用一套口径 ==================== */
// 规则：
//   1) 一个词「第一次被判定」的那天 = 它的新学日（p.newDate）
//   2) 判定发生在新学日当天  → 计「新学」
//   3) 判定发生在之后的某一天 → 计「复习」
//   4) 同一天内重复判定同一个词只计一次（p.lastCountDate），避免统计被重复拉高
// 这样卡片学习、拼写练习、AI 抽背三种入口的统计完全一致。
function countLearning(w){
  const p=ensureProg(w);
  const k=todayStr();
  const firstEver=!(p.seen>0);
  p.seen++; p.last=Date.now();
  if(!p.newDate) p.newDate=k;
  if(p.lastCountDate===k) return p;     // 今天已经计过，不重复计
  p.lastCountDate=k;
  const t=getToday();
  if(firstEver || p.newDate===k) t.new=(t.new||0)+1;
  else t.review=(t.review||0)+1;
  t.learned=(t.learned||0)+1;
  return p;
}
// 词是新学还是复习（用于卡片标签、今日词表分组）
function wordKind(w){
  const p=getProg(w);
  if(!p || !p.seen) return 'new';
  return (p.newDate||'')===todayStr() ? 'new' : 'review';
}

/* ==================== 学习会话持久化：中断可续学 ==================== */
const SESSION_KEY='shucizhan_session_v1';
const SESSION_TTL=4*3600*1000;   // 超过 4 小时的半截进度自动作废
function saveSession(){
  try{
    // 还没答任何一题时不值得提示"继续"，直接不存
    if(!session.queue || !session.queue.length || session.idx<1 || session.idx>=session.queue.length){ localStorage.removeItem(SESSION_KEY); return; }
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      at:Date.now(),
      queue:session.queue.map(w=>({word:w.word,meaning:w.meaning,phonetic:w.phonetic,unit:w.unit,definition:w.definition})),
      idx:session.idx,
      correctFirst:session.correctFirst||0,
      correctSet:session.correctSet||[],
      doneSet:session.doneSet||[],
      wrongList:session.wrongList||[],
      firstDone:session.firstDone||0,
      wrong:session.wrong||0,
      isReview:!!session.isReview,
      newSet:session.newSet||[],
      levelKey:session.levelKey||'',
      startTs:session.startTs||Date.now(),
      coins:session.coins||0
    }));
  }catch(e){}
}
function loadSession(){
  try{
    const raw=localStorage.getItem(SESSION_KEY); if(!raw) return null;
    const s=JSON.parse(raw);
    if(!s || !Array.isArray(s.queue) || !s.queue.length) return null;
    if(!s.at || Date.now()-s.at>SESSION_TTL){ localStorage.removeItem(SESSION_KEY); return null; }
    if(s.idx<1 || s.idx>=s.queue.length){ localStorage.removeItem(SESSION_KEY); return null; }
    return s;
  }catch(e){ return null; }
}
function clearSession(){ try{ localStorage.removeItem(SESSION_KEY); }catch(e){} }

/* ==================== 发音：在线 TTS + 浏览器本地双引擎 ==================== */
// 微信 / QQ / 华为 / 抖音等 App 内置浏览器普遍不支持 Web Speech API，
// 因此默认用在线 TTS（有道词典音频），本地语音作为离线兜底。
// ttsMode: auto（在线优先，失败转本地） / online / local
let voices = [];
let audioUnlocked = false;
let ttsAudio = null;
// 多个在线音源依次兜底：某个源在个别 App / 网络下被拦时自动换下一个
const TTS_ONLINE = [
  'https://dict.youdao.com/dictvoice?type=2&audio=',
  'https://dict.youdao.com/dictvoice?type=1&audio=',
  'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q='
];
let ttsSource = 0;

function loadVoices(){
  try{ voices = (speechSynthesis.getVoices()||[]).filter(v=>/en/i.test(v.lang)); }
  catch(e){ voices = []; }
}
if('speechSynthesis' in window){ loadVoices(); try{ speechSynthesis.onvoiceschanged = loadVoices; }catch(e){} }

// 移动端自动播放解锁：用 Web Audio 播放静音 buffer
function unlockAudio(){
  if(audioUnlocked) return;
  try{
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if(Ctx){
      const ctx = new Ctx();
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, 22050);
      src.connect(ctx.destination);
      src.start(0);
      if(ctx.state === 'suspended') ctx.resume();
    }
    audioUnlocked = true;
  }catch(e){}
  try{
    const wxReady = ()=>{ try{ WeixinJSBridge.invoke('getNetworkType', {}, ()=>{}); }catch(e){} };
    if(window.WeixinJSBridge) wxReady();
    else document.addEventListener('WeixinJSBridgeReady', wxReady, {once:true});
  }catch(e){}
}
['touchstart','click','keydown'].forEach(function(ev){
  document.addEventListener(ev, unlockAudio, {once:true, passive:true});
});

function speakOnline(word, rate, fallback){
  if(ttsAudio){ try{ ttsAudio.pause(); }catch(e){} }
  const start = ttsSource % TTS_ONLINE.length;
  const order = TTS_ONLINE.map((_,i)=>TTS_ONLINE[(start+i)%TTS_ONLINE.length]);
  let idx = 0, done = false;
  const finish = function(ok){
    if(done) return; done = true;
    if(ok) ttsSource = (start + idx - 1) % TTS_ONLINE.length;
    else if(fallback) fallback();
    else if(!audioUnlocked) App.toast('请先点一下屏幕，再播放发音');
    else App.toast('语音加载失败，请检查网络后重试');
  };
  const next = function(){
    if(done || idx >= order.length) return finish(false);
    const url = order[idx++] + encodeURIComponent(word);
    let settled = false;
    const fail = function(){ if(settled)return; settled=true; next(); };
    const a = new Audio(url);
    a.playbackRate = Math.max(0.5, Math.min(2, rate || 1));
    a.onerror = fail;
    a.onplaying = function(){ if(!settled){ settled=true; finish(true); } };
    try{ const p = a.play(); if(p && p.catch) p.catch(fail); }catch(e){ fail(); }
    ttsAudio = a;
  };
  next();
}

// 本地发音失败时也能回到在线音源，任何 App 都不会停在“不支持语音”上
function speakLocal(word, rate, fallback){
  const hasLocal = ('speechSynthesis' in window) && ('SpeechSynthesisUtterance' in window);
  if(!hasLocal){ if(fallback) fallback(); return; }
  let settled = false, started = false;
  const fail = function(){ if(settled || started)return; settled=true; if(fallback) fallback(); };
  try{
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.lang = 'en-US'; u.rate = rate || state.settings.rate; u.pitch = 1;
    const v = voices.find(v=>/en[-_]US/i.test(v.lang)) || voices[0];
    if(v) u.voice = v;
    u.onerror = fail;
    u.onstart = function(){ started=true; };
    speechSynthesis.speak(u);
    setTimeout(fail, 1200);
  }catch(e){ fail(); }
}

function speak(word, rate){
  if(!state.settings.sound) return;
  rate = rate || state.settings.rate;
  const mode = state.settings.ttsMode || 'auto';
  const hasLocal = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  const viaNet = ()=>speakOnline(word, rate, hasLocal ? ()=>speakLocal(word,rate) : null);
  if(mode === 'local' && hasLocal){ speakLocal(word, rate, ()=>speakOnline(word,rate)); return; }
  viaNet(); // auto / online：网络音频优先，兼容所有 App 内置浏览器
}

/* ==================== 词典增强：配图 + 例句 + 词源/同根/同义/英英/原声（走 /api/dict，本地缓存） ==================== */
const DICT_API = 'api/dict';
const DICT_CACHE_KEY = 'shucizhan_dict_v2';
const DICT_VER = 2;
const Dict = {
  mem: {},
  pending: {},
  load(){
    // 打包数据为所有入口提供同一份权威内容：任意页面点进同一个词，释义/例句/词根/拓展完全一致
    const base = (window.DICT_DATA && typeof window.DICT_DATA==='object') ? window.DICT_DATA : {};
    try{ this.mem = Object.assign({}, base, JSON.parse(localStorage.getItem(DICT_CACHE_KEY) || '{}') || {}); }
    catch(e){ this.mem = Object.assign({}, base); }
  },
  persist(){
    try{ localStorage.setItem(DICT_CACHE_KEY, JSON.stringify(this.mem)); }catch(e){}
  },
  get(word){
    if(!word) return null;
    return this.mem[String(word).toLowerCase()] || null;
  },
  hasPic(w){ const d=this.get(w && w.word ? w.word : w); return !!(d && d.pic); },
  // 取词典数据；已缓存直接回调，失败静默
  fetch(word, cb){
    const key=String(word||'').toLowerCase();
    if(!key) return;
    const hit=this.mem[key];
    if(hit){ if(cb) cb(hit); return; }
    if(this.pending[key]){ this.pending[key].push(cb); return; }
    this.pending[key]=[cb];
    const done=(d)=>{
      const list=this.pending[key]||[]; delete this.pending[key];
      list.forEach(f=>{ try{ f && f(d); }catch(e){} });
    };
    fetch(withShare(DICT_API+'?q='+encodeURIComponent(word)))
      .then(r=>r.json())
      .then(d=>{
        if(!d || !d.ok || d.v!==DICT_VER){ done(null); return; }
        const rec={
          v:DICT_VER, pic:d.pic||'', sentences:d.sentences||[],
          usphone:d.usphone||'', ukphone:d.ukphone||'',
          exam:d.exam||[], syno:d.syno||[], rels:d.rels||[],
          etym:d.etym||'', ee:d.ee||[], media:d.media||[], wfs:d.wfs||[],
          at:Date.now()
        };
        this.mem[key]=rec; this.persist(); done(rec);
      })
      .catch(()=>done(null));
  }
};

/* 原声例句播放器：同一时间只播一条 */
const MediaPlayer = {
  el: null,
  playing: '',
  toggle(url, btn){
    if(!url) return;
    if(!this.el){
      this.el=new Audio();
      this.el.preload='none';
      this.el.addEventListener('ended',()=>{ this.setBtn(this.playing,false); this.playing=''; });
      this.el.addEventListener('error',()=>{ this.setBtn(this.playing,false); this.playing=''; App.toast('原声音频加载失败'); });
    }
    if(this.playing===url && !this.el.paused){
      this.el.pause(); this.setBtn(url,false); this.playing=''; return;
    }
    if(this.playing && this.playing!==url) this.setBtn(this.playing,false);
    this.playing=url;
    this.el.src=url;
    this.setBtn(url,true);
    const p=this.el.play();
    if(p && p.catch) p.catch(()=>{ this.setBtn(url,false); this.playing=''; App.toast('点击后即可播放原声'); });
  },
  setBtn(url,on){
    document.querySelectorAll('[data-media="'+CSS.escape(url)+'"]').forEach(b=>b.classList.toggle('on',on));
  },
  stop(){
    if(this.el && !this.el.paused) this.el.pause();
    if(this.playing) this.setBtn(this.playing,false);
    this.playing='';
  }
};


/* ==================== 单词详情页 ==================== */
const Detail = {
  word: null,
  tab: 'mean',
  open(word){
    let w=typeof word==='string' ? WORDS.find(x=>x.word===word) : word;
    if(!w) return;
    this.word=w; this.tab='mean';
    MediaPlayer.stop();
    const m=document.getElementById('detailModal'); if(!m) return;
    m.classList.add('show');
    this.render();
    Dict.fetch(w.word, ()=>{ if(this.word===w) this.render(); });
  },
  close(){
    MediaPlayer.stop();
    const m=document.getElementById('detailModal'); if(m) m.classList.remove('show');
    this.word=null;
  },
  setTab(t){ this.tab=t; this.render(); },
  // 详情页里点同根词 / 同义词：词库里有就跳过去，没有就提示
  jump(word){
    const hit=WORDS.find(x=>String(x.word).toLowerCase()===String(word).toLowerCase());
    if(hit){ this.open(hit); return; }
    App.toast('「'+word+'」不在当前词库');
  },
  toggleStar(){
    const w=this.word; if(!w) return;
    const p=ensureProg(w.word); p.starred=!p.starred; save();
    this.render();
    const s=document.getElementById('fcStar');
    if(s && session.current && session.current.word===w.word) s.textContent=p.starred?'★':'☆';
    if(document.getElementById('page-book').classList.contains('active')) App.renderBook();
    App.toast(p.starred?'已加入收藏 ⭐':'已取消收藏');
  },
  // 直接把词标记为已掌握（破）
  chop(){
    const w=this.word; if(!w) return;
    const p=countLearning(w.word);
    p.level=7; p.due=Date.now()+INTERVALS[7]*DAY;
    state.coins=(state.coins||0)+3; save(); App.updateChrome();
    App.toast('已掌握！明天起不再出现');
    this.close();
    if(document.getElementById('page-book').classList.contains('active')) App.renderBook();
    if(document.getElementById('page-shelf').classList.contains('active')) App.renderShelf();
    if(document.getElementById('page-home').classList.contains('active')) App.renderHome();
    if(document.getElementById('page-wrong').classList.contains('active')) App.renderWrong();
  },
  // 详情页「破」：删除词条（可在错题本恢复）
  breakIt(){
    const w=this.word; if(!w) return;
    breakWord(w.word);
  },
  render(){
    const w=this.word; if(!w) return;
    const box=document.getElementById('detailBody'); if(!box) return;
    const p=getProg(w.word);
    const d=Dict.get(w.word);
    const lv=p?Math.min(7,p.level||0):0;
    const lvName=LEVEL_NAMES[lv];
    const dueTxt=!p||!p.seen ? '还没学过' : (isMastered(w.word) ? '已掌握，不再出现' : (p.due>Date.now() ? '下次复习 '+fmtAgo(p.due-Date.now()) : '现在就该复习'));
    const sents=(d&&d.sentences)||[];
    const media=(d&&d.media)||[];
    const rels=(d&&d.rels)||[];
    const syno=(d&&d.syno)||[];
    const ee=(d&&d.ee)||[];
    const exam=(d&&d.exam)||[];
    const wfs=(d&&d.wfs)||[];
    const etym=(d&&d.etym)||'';
    const inBook=x=>WORDS.some(y=>String(y.word).toLowerCase()===String(x).toLowerCase());

    const tabs=[
      {id:'mean', name:'释义'},
      {id:'sent', name:'例句'+(sents.length+media.length?' '+(sents.length+media.length):'')},
      {id:'root', name:'词根'+(rels.length?' '+rels.reduce((n,g)=>n+g.words.length,0):'')},
      {id:'more', name:'拓展'}
    ];
    const head=
      '<div class="dt-head">'+
        '<div class="dt-word">'+escapeHtml(w.word)+'</div>'+
        '<button class="dt-star'+(p&&p.starred?' on':'')+'" onclick="Detail.toggleStar()" aria-label="收藏">'+(p&&p.starred?'★':'☆')+'</button>'+
      '</div>'+
      '<div class="dt-phon">'+
        '<span>'+escapeHtml(w.phonetic||'')+'</span>'+
        (d&&d.usphone?'<span class="dt-ph2">美 '+escapeHtml(d.usphone)+'</span>':'')+
        '<button class="dt-speak" onclick="speak(\''+escapeHtml(w.word)+'\')">🔊 发音</button>'+
        '<button class="dt-speak" onclick="Speak.open(\''+escapeHtml(w.word)+'\')">🎤 跟读</button>'+
      '</div>'+
      '<div class="dt-tags">'+
        (w.pos?'<span class="dt-pos">'+escapeHtml(w.pos)+'</span>':'')+
        '<span class="dt-unit">'+escapeHtml(String(w.unit||'').replace(/^读写教程2 Unit /,'Unit '))+'</span>'+
        '<span class="dt-lv lv'+lv+'">'+lvName+'</span>'+
        exam.map(e=>'<span class="dt-exam">'+escapeHtml(e)+'</span>').join('')+
      '</div>'+
      (d&&d.pic?'<div class="dt-pic"><img src="'+escapeHtml(d.pic)+'" alt="" loading="lazy" onerror="this.parentNode.remove()"></div>':'')+
      '<div class="dt-tabs">'+tabs.map(t=>'<button class="dt-tab'+(this.tab===t.id?' on':'')+'" onclick="Detail.setTab(\''+t.id+'\')">'+escapeHtml(t.name)+'</button>').join('')+'</div>';

    let body='';
    if(this.tab==='mean'){
      body=
        '<div class="dt-mean">'+escapeHtml(w.meaning||'')+'</div>'+
        (w.definition?'<div class="dt-def">'+escapeHtml(w.definition)+'</div>':'')+
        (wfs.length?'<div class="dt-sec"><div class="dt-sec-t">词形变化</div><div class="dt-wfs">'+
          wfs.map(f=>'<span class="wf"><i>'+escapeHtml(f.name)+'</i>'+escapeHtml(f.value)+'</span>').join('')+'</div></div>':'')+
        (ee.length?'<div class="dt-sec"><div class="dt-sec-t">英英释义</div>'+
          ee.map(g=>'<div class="dt-ee"><span class="ee-pos">'+escapeHtml(g.pos)+'</span><div>'+
            g.defs.map(x=>'<p>'+escapeHtml(x)+'</p>').join('')+'</div></div>').join('')+'</div>':'')+
        (etym?'<div class="dt-sec"><div class="dt-sec-t">词源助记</div><div class="dt-etym">'+escapeHtml(etym).replace(/\n/g,'<br>')+'</div></div>':'')+
        '<div class="dt-sec"><div class="dt-sec-t">学习记录</div>'+
          '<div class="dt-stat">'+
            '<div><b>'+(p?p.seen||0:0)+'</b><span>见过</span></div>'+
            '<div><b>'+(p?p.correct||0:0)+'</b><span>答对</span></div>'+
            '<div><b>'+(p?p.wrong||0:0)+'</b><span>答错</span></div>'+
          '</div>'+
          '<div class="dt-due">'+dueTxt+'</div>'+
        '</div>';
    }else if(this.tab==='sent'){
      body=
        (media.length?'<div class="dt-sec"><div class="dt-sec-t">原声例句</div>'+
          media.map(m=>'<div class="dt-media">'+
            '<button class="media-btn" data-media="'+escapeHtml(m.audio)+'" onclick="MediaPlayer.toggle(\''+escapeHtml(m.audio)+'\',this)" aria-label="播放原声">▶</button>'+
            '<div class="media-txt"><div class="en">'+highlightWord(m.en,w.word)+'</div>'+
            '<div class="media-src">'+escapeHtml(m.source||'原声')+(m.dur?' · '+Math.max(1,Math.round(m.dur/1000))+' 秒':'')+'</div></div>'+
          '</div>').join('')+'</div>':'')+
        '<div class="dt-sec"><div class="dt-sec-t">双语例句</div>'+
          (sents.length
            ? sents.map(s=>'<div class="dt-sent"><div class="en">'+highlightWord(s.en,w.word)+'</div><div class="cn">'+escapeHtml(s.cn)+'</div></div>').join('')
            : '<div class="dt-empty">暂无例句</div>')+
        '</div>';
    }else if(this.tab==='root'){
      // 同根词优先；没有时用「词源构词 + 词形变化」兜底，尽量让每个词都有词根内容
      let root='';
      if(rels.length) root+=rels.map(g=>'<div class="dt-sec"><div class="dt-sec-t">'+escapeHtml(g.pos||'派生')+'</div><div class="dt-rels">'+
        g.words.map(x=>'<button class="rel-chip'+(inBook(x.word)?' inbook':'')+'" onclick="Detail.jump(\''+escapeHtml(x.word)+'\')">'+
          '<b>'+escapeHtml(x.word)+'</b><span>'+escapeHtml(x.tran)+'</span></button>').join('')+'</div></div>').join('');
      if(etym) root+='<div class="dt-sec"><div class="dt-sec-t">词源 / 构词</div><div class="dt-etym">'+escapeHtml(etym).replace(/\n/g,'<br>')+'</div></div>';
      if(wfs.length) root+='<div class="dt-sec"><div class="dt-sec-t">词形变化</div><div class="dt-wfs">'+
        wfs.map(f=>'<span class="wf"><i>'+escapeHtml(f.name)+'</i>'+escapeHtml(f.value)+'</span>').join('')+'</div></div>';
      body=root||'<div class="dt-empty pad">这个词没有同根词数据</div>';
    }else{
      // 拓展：同义词 + 英英释义 + 考试标签，保证每个词都有可看的内容
      let more='';
      if(syno.length) more+=syno.map(g=>'<div class="dt-sec"><div class="dt-sec-t">同义词</div><div class="dt-syno"><span class="ee-pos">'+escapeHtml(g.pos)+'</span><div>'+
        '<div class="syno-ws">'+g.words.map(x=>'<button class="syno-chip'+(inBook(x)?' inbook':'')+'" onclick="Detail.jump(\''+escapeHtml(x)+'\')">'+escapeHtml(x)+'</button>').join('')+'</div>'+
        (g.tran?'<div class="syno-tran">'+escapeHtml(g.tran)+'</div>':'')+'</div></div></div>').join('');
      if(ee.length) more+='<div class="dt-sec"><div class="dt-sec-t">英英释义</div>'+
        ee.map(g=>'<div class="dt-ee"><span class="ee-pos">'+escapeHtml(g.pos)+'</span><div>'+g.defs.map(x=>'<p>'+escapeHtml(x)+'</p>').join('')+'</div></div>').join('')+'</div>';
      if(exam.length) more+='<div class="dt-sec"><div class="dt-sec-t">考试范围</div><div class="dt-tags">'+exam.map(e=>'<span class="dt-exam">'+escapeHtml(e)+'</span>').join('')+'</div></div>';
      body=more||'<div class="dt-empty pad">这个词没有拓展数据</div>';
    }

    box.innerHTML=head+'<div class="dt-pane">'+body+'</div>'+
      '<div class="dt-actions">'+
        '<button class="btn btn-ghost" onclick="Detail.close()">关闭</button>'+
        '<button class="btn btn-chop" onclick="Detail.breakIt()">破</button>'+
      '</div>';
  }
};


function fmtAgo(ms){
  const m=Math.round(ms/60000);
  if(m<60) return m+' 分钟后';
  const h=Math.round(m/60);
  if(h<24) return h+' 小时后';
  return Math.round(h/24)+' 天后';
}
function highlightWord(sentence, word){
  const safe=escapeHtml(sentence);
  const w=String(word||'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  if(!w) return safe;
  try{ return safe.replace(new RegExp('('+w+'\\w*)','ig'),'<mark>$1</mark>'); }catch(e){ return safe; }
}

/* ==================== 成就系统：解锁条件 + 金币奖励 ==================== */
const BADGE_LIST = [
  { id:'first',     icon:'🌱', name:'第一破',     desc:'第一次学完一组单词',       coin:10,  prog:()=>[totalLearned(),1] },
  { id:'d7',        icon:'🔥', name:'七日连破',   desc:'连续打卡达到 7 天',          coin:30,  prog:()=>[App.calcStreak(),7] },
  { id:'d30',       icon:'👑', name:'月度常胜',   desc:'连续打卡达到 30 天',         coin:120, prog:()=>[Math.max(App.calcStreak(),state.stats.bestStreak||0),30] },
  { id:'c50',       icon:'⚔️', name:'破词新手',   desc:'累计攻破 50 个单词',         coin:20,  prog:()=>[masteredCount(),50] },
  { id:'c200',      icon:'🗡️', name:'破词高手',   desc:'累计攻破 200 个单词',        coin:60,  prog:()=>[masteredCount(),200] },
  { id:'c429',      icon:'🏆', name:'整本破完',   desc:'把当前词书全部破完',         coin:200, prog:()=>[masteredCount(),activeWords().length] },
  { id:'acc90',     icon:'🎯', name:'稳准狠',     desc:'总正确率达到 90%（至少 50 题）', coin:40, prog:()=>[totalAnswered()>=50?accRate():0,90] },
  { id:'perfect',   icon:'💎', name:'满分通关',   desc:'小测试拿到 100%',            coin:30,  prog:()=>[state.stats.perfectQuiz||0,1] },
  { id:'quiz10',    icon:'📝', name:'测试达人',   desc:'累计完成 10 组小测试',        coin:25,  prog:()=>[state.stats.totalQuiz||0,10] },
  { id:'wrong0',    icon:'🧹', name:'错题清零',   desc:'学满 30 词且错题本为空',      coin:35,  prog:()=>[totalLearned()>=30 && App.wrongWords().length===0 ? 1:0,1] },
  { id:'goal5',     icon:'📅', name:'五日达标',   desc:'累计 5 天完成每日目标',       coin:30,  prog:()=>[goalDays(),5] },
  { id:'goal20',    icon:'🌟', name:'坚持成习',   desc:'累计 20 天完成每日目标',      coin:80,  prog:()=>[goalDays(),20] }
];
function totalLearned(){ let n=0; Object.values(state.history).forEach(h=>{ n+=(h.learned||0)+(h.quiz||0); }); return n; }
function masteredCount(){ return visibleWords().filter(w=>isMastered(w)).length; }
function totalAnswered(){ let c=0,w=0; Object.values(state.prog).forEach(p=>{ c+=p.correct||0; w+=p.wrong||0; }); return c+w; }
function accRate(){ const t=totalAnswered(); return t?Math.round((t-(Object.values(state.prog).reduce((s,p)=>s+(p.wrong||0),0)))/t*100):0; }
function goalDays(){ return Object.values(state.history).filter(h=>(h.learned||0)>=state.settings.dailyGoal).length; }

const Badge = {
  // 算进度：{cur, max, done}
  eval(b){
    const [cur,max]=b.prog();
    const done = max>0 && cur>=max;
    return { cur:Math.min(cur,max), max:max, done:done, claimed:!!state.badges[b.id] };
  },
  unlocked(){ return BADGE_LIST.filter(b=>this.eval(b).done); },
  claimable(){ return BADGE_LIST.filter(b=>{ const e=this.eval(b); return e.done && !e.claimed; }); },
  // 有新成就时弹提示；返回是否弹了
  check(){
    state.stats.bestStreak=Math.max(state.stats.bestStreak||0, App.calcStreak());
    const news=this.claimable();
    if(!news.length) return 0;
    this.pending = news[0];
    const b=news[0], e=this.eval(b);
    const m=document.getElementById('badgeModal');
    if(!m) return 0;
    document.getElementById('badgeIcon').textContent=b.icon;
    document.getElementById('badgeName').textContent=b.name;
    document.getElementById('badgeDesc').textContent=b.desc;
    document.getElementById('badgeCoin').textContent='+'+b.coin;
    document.getElementById('badgeMore').textContent = news.length>1 ? ('还有 '+(news.length-1)+' 个成就待领取') : '';
    m.classList.add('show');
    return news.length;
  },
  claim(){
    const b=this.pending; if(!b) return;
    state.badges[b.id]=Date.now();
    state.coins=(state.coins||0)+b.coin;
    save(); App.updateChrome();
    const m=document.getElementById('badgeModal'); if(m) m.classList.remove('show');
    this.pending=null;
    App.toast('获得「'+b.name+'」 +'+b.coin+' 金币');
    if(document.getElementById('page-badge').classList.contains('active')) this.render();
    // 连续解锁：领完一个再查一次
    setTimeout(()=>this.check(),500);
  },
  render(){
    const box=document.getElementById('badgeList'); if(!box) return;
    const got=this.unlocked().length;
    const head=document.getElementById('badgeHead');
    if(head) head.textContent='已解锁 '+got+' / '+BADGE_LIST.length;
    const bar=document.getElementById('badgeBar'); if(bar) bar.style.strokeDashoffset=326.7*(1-got/BADGE_LIST.length);
    const bc=document.getElementById('badgeCoins'); if(bc) bc.textContent=App.coins();
    // 已达成未领取的排最前
    const sorted=BADGE_LIST.slice().sort((a,b)=>{
      const ea=this.eval(a), eb=this.eval(b);
      const ra = ea.claimed?2:(ea.done?0:1), rb = eb.claimed?2:(eb.done?0:1);
      return ra-rb;
    });
    box.innerHTML=sorted.map(b=>{
      const e=this.eval(b);
      const pct=e.max?Math.round(e.cur/e.max*100):0;
      let state_='', label='';
      if(e.claimed){ state_='claimed'; label='已领取'; }
      else if(e.done){ state_='ready'; label='点击领取 +'+b.coin; }
      else { label=e.cur+' / '+e.max; }
      return '<div class="badge-item '+state_+'"'+(e.done&&!e.claimed?' onclick="Badge.claimById(\''+b.id+'\')"':'')+'>'+
        '<div class="bd-icon">'+b.icon+'</div>'+
        '<div class="bd-main">'+
          '<div class="bd-name">'+escapeHtml(b.name)+'</div>'+
          '<div class="bd-desc">'+escapeHtml(b.desc)+'</div>'+
          '<div class="bd-bar"><div style="width:'+pct+'%"></div></div>'+
        '</div>'+
        '<div class="bd-right"><span class="bd-coin">🪙 '+b.coin+'</span><span class="bd-label">'+label+'</span></div>'+
      '</div>';
    }).join('');
  },
  claimById(id){
    const b=BADGE_LIST.find(x=>x.id===id); if(!b) return;
    const e=this.eval(b); if(!e.done || e.claimed) return;
    state.badges[b.id]=Date.now();
    state.coins=(state.coins||0)+b.coin;
    save(); App.updateChrome(); this.render();
    App.toast('获得「'+b.name+'」 +'+b.coin+' 金币');
  }
};

/* ==================== 学习报告分享卡（Canvas 生成图片） ==================== */
const ShareCard = {
  // 画一张 720x960 的报告图，返回 dataURL
  draw(){
    const W=720, H=960;
    const cv=document.createElement('canvas'); cv.width=W; cv.height=H;
    const g=cv.getContext('2d');
    // 背景渐变
    const bg=g.createLinearGradient(0,0,W,H);
    bg.addColorStop(0,'#2F6BFF'); bg.addColorStop(1,'#1741C7');
    g.fillStyle=bg; g.fillRect(0,0,W,H);
    // 装饰光斑
    g.fillStyle='rgba(255,255,255,.07)';
    g.beginPath(); g.arc(W-90,130,190,0,7); g.fill();
    g.beginPath(); g.arc(70,H-120,150,0,7); g.fill();

    // 白色主卡
    const r=36, cx=44, cy=250, cw=W-88, ch=H-330;
    g.fillStyle='#fff';
    this.rr(g,cx,cy,cw,ch,r); g.fill();

    // 标题
    g.fillStyle='#fff'; g.font='800 46px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillText('书词破',48,110);
    g.font='500 22px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillStyle='rgba(255,255,255,.82)';
    g.fillText('我的学习报告 · '+todayStr(),48,150);

    // 连续天数大数字
    const streak=App.calcStreak();
    g.fillStyle='#1741C7'; g.font='800 120px -apple-system,"Segoe UI",sans-serif';
    g.textAlign='center';
    g.fillText(String(streak),W/2,cy+150);
    g.font='700 26px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillStyle='#5B6B85';
    g.fillText('连续打卡天数',W/2,cy+192);

    // 分割线
    g.strokeStyle='#EEF2F8'; g.lineWidth=2;
    g.beginPath(); g.moveTo(cx+40,cy+232); g.lineTo(cx+cw-40,cy+232); g.stroke();

    // 三格统计
    const mastered=visibleWords().filter(w=>isMastered(w)).length;
    const days=Object.values(state.history).filter(h=>(h.learned||0)>0||(h.quiz||0)>0).length;
    const t=getToday();
    const cols=[
      {v:String(mastered), l:'已掌握单词'},
      {v:String(days), l:'学习天数'},
      {v:String(t.learned||0), l:'今日已学'}
    ];
    const colW=(cw-80)/3;
    cols.forEach((c,i)=>{
      const x=cx+40+colW*i+colW/2;
      g.fillStyle='#2F6BFF'; g.font='800 58px -apple-system,"Segoe UI",sans-serif';
      g.fillText(c.v,x,cy+320);
      g.fillStyle='#5B6B85'; g.font='500 22px -apple-system,"Segoe UI","PingFang SC",sans-serif';
      g.fillText(c.l,x,cy+358);
    });

    // 今日进度条
    const goal=state.settings.dailyGoal, done=Math.min(goal,t.learned||0);
    const bx=cx+40, by=cy+410, bw=cw-80, bh=20;
    g.fillStyle='#EEF2F8'; this.rr(g,bx,by,bw,bh,10); g.fill();
    if(done>0){ g.fillStyle='#FF9F1C'; this.rr(g,bx,by,Math.max(20,bw*done/goal),bh,10); g.fill(); }
    g.textAlign='left';
    g.fillStyle='#5B6B85'; g.font='500 20px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillText('今日目标 '+done+' / '+goal, bx, by+52);
    g.textAlign='right';
    g.fillStyle = done>=goal ? '#0E8A52' : '#B26A00';
    g.font='700 20px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillText(done>=goal?'已达标 ✓':'还差 '+(goal-done)+' 词', bx+bw, by+52);
    g.textAlign='left';

    // 底部成就徽章
    const got=Badge.unlocked();
    g.fillStyle='#5B6B85'; g.font='700 20px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillText('已解锁成就 '+got.length+' / '+BADGE_LIST.length, bx, by+110);
    let x=bx, y=by+130;
    got.slice(0,7).forEach(b=>{
      g.font='40px -apple-system,"Segoe UI Emoji","Segoe UI Symbol",sans-serif';
      g.fillText(b.icon,x,y+40);
      x+=58;
    });

    // 底部标语
    g.textAlign='center';
    g.fillStyle='rgba(255,255,255,.9)'; g.font='600 24px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillText('攻破每一个单词',W/2,H-84);
    g.fillStyle='rgba(255,255,255,.6)'; g.font='500 18px -apple-system,"Segoe UI","PingFang SC",sans-serif';
    g.fillText(location.host||'shucizhan',W/2,H-52);
    return cv.toDataURL('image/png');
  },
  rr(g,x,y,w,h,r){
    g.beginPath();
    g.moveTo(x+r,y); g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r);
    g.arcTo(x,y+h,x,y,r); g.arcTo(x,y,x+w,y,r); g.closePath();
  },
  open(){
    const m=document.getElementById('shareModal'); if(!m) return;
    const box=document.getElementById('shareBody');
    try{
      const url=this.draw();
      box.innerHTML='<img class="share-img" src="'+url+'" alt="学习报告">';
      this.url=url;
      m.classList.add('show');
    }catch(e){ App.toast('生成失败：'+e.message); }
  },
  close(){ const m=document.getElementById('shareModal'); if(m) m.classList.remove('show'); },
  save(){
    if(!this.url) return;
    const a=document.createElement('a'); a.href=this.url; a.download='书词破学习报告_'+todayStr()+'.png'; a.click();
    App.toast('图片已保存');
  },
  share(){
    if(!this.url) return;
    fetch(this.url).then(r=>r.blob()).then(blob=>{
      const file=new File([blob],'shucizhan.png',{type:'image/png'});
      if(navigator.canShare && navigator.canShare({files:[file]})){
        return navigator.share({files:[file],title:'书词破学习报告',text:'我今天在书词破破了 '+getToday().learned+' 个单词！'});
      }
      this.save();
    }).catch(()=>this.save());
  }
};

/* ==================== 每日复习提醒 ==================== */
const Remind = {
  timer: null,
  init(){
    this.timer=setInterval(()=>this.tick(),60000);
    setTimeout(()=>this.tick(),3000);
  },
  // 每天到点且今天还没学时提醒一次
  tick(){
    const s=state.settings;
    if(!s.remindOn || !s.remindAt) return;
    const now=new Date();
    const key='shucizhan_reminded_'+todayStr();
    if(localStorage.getItem(key)) return;
    // 到点之后打开应用也应该补提醒，而不是必须正好卡在那一分钟
    const parts=String(s.remindAt).split(':');
    const target=new Date(now.getFullYear(),now.getMonth(),now.getDate(),Number(parts[0])||0,Number(parts[1])||0,0,0);
    if(now.getTime()<target.getTime()) return;
    const t=getToday();
    if((t.learned||0)>0) return;
    localStorage.setItem(key,'1');
    const due=dueWords().length;
    const msg='今天还没攻词'+(due?'，有 '+due+' 个词待复习':'');
    this.fire(msg);
  },
  fire(msg){
    if('Notification' in window && Notification.permission==='granted'){
      try{ new Notification('书词破',{body:msg,icon:'icon-192.png'}); return; }catch(e){}
    }
    App.toast('⏰ '+msg);
  },
  async enable(){
    const s=state.settings;
    if(!('Notification' in window)){ App.toast('当前浏览器不支持系统通知，将只在应用内提醒'); s.remindOn=true; save(); this.render(); return; }
    let p=Notification.permission;
    if(p==='default'){ try{ p=await Notification.requestPermission(); }catch(e){ p='denied'; } }
    s.remindOn=true; save(); this.render();
    if(p==='granted'){ App.toast('提醒已开启，将于 '+s.remindAt+' 提醒你'); this.fire('提醒已开启，今天一起破几个词吧'); }
    else App.toast('通知权限未授予，将只在打开应用时提醒');
  },
  disable(){ state.settings.remindOn=false; save(); this.render(); App.toast('提醒已关闭'); },
  setTime(v){ state.settings.remindAt=v; save(); this.render(); },
  render(){
    const s=state.settings;
    const t=document.getElementById('remindTime'); if(t) t.value=s.remindAt||'20:00';
    const b=document.getElementById('remindToggle');
    if(b){ b.classList.toggle('on',!!s.remindOn); b.setAttribute('aria-pressed',s.remindOn?'true':'false'); }
    const n=document.getElementById('remindNote');
    if(n) n.textContent = s.remindOn ? ('每天 '+s.remindAt+' 提醒，当天已学则不再打扰') : '开启后每天定时提醒你来攻词';
  }
};

/* ==================== 拼写题：字母键盘（百词斩式点选填词） ==================== */
const Spell = {
  mode: 'tiles',   // tiles | keyboard
  picked: [],      // [{c, i}]
  len: 0,
  reset(len){
    this.picked=[]; this.len=len;
    this.mode = (typeof state!=='undefined' && state.settings && state.settings.spellKeyboard) ? 'keyboard' : 'tiles';
    this.render();
    if(this.mode==='keyboard'){
      const i=document.getElementById('spellInput');
      if(i){ i.style.display='block'; setTimeout(()=>i.focus(),40); }
      const ts=document.getElementById('spellTiles'); if(ts) ts.style.display='none';
      const st=document.getElementById('spellSlots'); if(st) st.style.display='none';
    }
  },
  value(){ return this.picked.map(p=>p.c).join(''); },
  pick(btn){
    if(quiz.answered) return;
    if(btn.classList.contains('used')) return;
    if(this.picked.length>=this.len) return;
    btn.classList.add('used');
    this.picked.push({c:btn.dataset.c, i:btn.dataset.i});
    this.render();
    // 填满自动提交
    if(this.picked.length===this.len) setTimeout(()=>App.checkSpell(),160);
  },
  back(){
    if(quiz.answered || !this.picked.length) return;
    const last=this.picked.pop();
    const t=document.querySelector('#spellTiles .tile[data-i="'+last.i+'"]');
    if(t) t.classList.remove('used');
    this.render();
  },
  clear(){
    if(quiz.answered) return;
    this.picked=[];
    document.querySelectorAll('#spellTiles .tile').forEach(t=>t.classList.remove('used'));
    this.render();
  },
  useKeyboard(){
    if(quiz.answered) return;
    this.mode='keyboard';
    const i=document.getElementById('spellInput');
    if(i){ i.style.display='block'; i.value=this.value(); setTimeout(()=>i.focus(),40); }
    const ts=document.getElementById('spellTiles'); if(ts) ts.style.display='none';
    const st=document.getElementById('spellSlots'); if(st) st.style.display='none';
    const tools=document.querySelector('.spell-tools');
    if(tools) tools.innerHTML='<button class="btn btn-ghost btn-sm" onclick="Spell.useTiles()">用字母键盘</button>';
  },
  useTiles(){
    if(quiz.answered) return;
    this.mode='tiles';
    const i=document.getElementById('spellInput'); if(i) i.style.display='none';
    const ts=document.getElementById('spellTiles'); if(ts) ts.style.display='';
    const st=document.getElementById('spellSlots'); if(st) st.style.display='';
    this.clear();
    const tools=document.querySelector('.spell-tools');
    if(tools) tools.innerHTML=
      '<button class="btn btn-ghost btn-sm" onclick="Spell.back()">⌫ 退格</button>'+
      '<button class="btn btn-ghost btn-sm" onclick="Spell.clear()">清空</button>'+
      '<button class="btn btn-ghost btn-sm" onclick="Spell.useKeyboard()">用键盘输入</button>';
  },
  render(){
    const box=document.getElementById('spellSlots'); if(!box) return;
    let html='';
    for(let i=0;i<this.len;i++){
      const p=this.picked[i];
      html+='<span class="slot'+(p?' filled':'')+(i===this.picked.length?' cursor':'')+'">'+(p?escapeHtml(p.c):'')+'</span>';
    }
    box.innerHTML=html;
  },
  // 提交后：标出对错，并显示正确拼写
  lock(ok, correct){
    const box=document.getElementById('spellSlots');
    if(!box) return;
    document.querySelectorAll('#spellTiles .tile').forEach(t=>t.classList.add('disabled'));
    const tools=document.querySelector('.spell-tools'); if(tools) tools.style.display='none';
    box.classList.toggle('wrong',!ok);
    if(!ok){
      const need=correct.split('');
      const have=this.value().toLowerCase().split('');
      let html='';
      for(let i=0;i<need.length;i++){
        html+='<span class="slot filled '+(have[i]===need[i]?'right':'bad')+'">'+escapeHtml(need[i])+'</span>';
      }
      box.innerHTML=html;
    }else{
      box.classList.add('right');
    }
  }
};

/* ==================== 每日一词：按日期固定选一个词，全天不变 ==================== */
const Daily = {
  word: null,
  // 用日期做种子，保证同一天所有人看到同一个词
  pick(){
    const pool=activeWords();
    if(!pool.length) return null;
    const d=new Date();
    const seed=d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();
    let x=seed;
    x=(x*9301+49297)%233280;
    return pool[x%pool.length];
  },
  render(){
    const box=document.getElementById('dailyCard'); if(!box) return;
    const w=this.word=this.pick();
    if(!w){ box.style.display='none'; return; }
    box.style.display='block';
    const d=new Date();
    const dateTxt=(d.getMonth()+1)+'月'+d.getDate()+'日';
    const html=
      '<div class="dw-top"><span class="dw-tag">📖 每日一词</span><span class="dw-date">'+dateTxt+'</span></div>'+
      '<div class="dw-word">'+escapeHtml(w.word)+'</div>'+
      '<div class="dw-phon">'+escapeHtml(w.phonetic||'')+
        '<button class="dw-speak" onclick="speak(\''+escapeHtml(w.word)+'\')">🔊</button></div>'+
      '<div class="dw-mean">'+escapeHtml(w.meaning||'')+'</div>'+
      '<div id="dwSent"></div>'+
      '<div class="dw-actions">'+
        '<button class="dw-btn" onclick="Daily.openDetail()">查看完整词条</button>'+
        '<button class="dw-btn primary" id="dwChop" onclick="Daily.breakIt()">破</button>'+
      '</div>';
    box.innerHTML=html;
    const p=getProg(w.word);
    if(isMastered(w.word)){
      const b=document.getElementById('dwChop');
      if(b){ b.textContent='已掌握 ✓'; b.classList.add('done'); b.disabled=true; }
    }
    Dict.fetch(w.word, rec=>{
      const el=document.getElementById('dwSent');
      if(!el || !rec || !rec.sentences || !rec.sentences.length) return;
      const s=rec.sentences[0];
      el.innerHTML='<div class="dw-sent"><div class="en">'+highlightWord(s.en,w.word)+'</div><div class="cn">'+escapeHtml(s.cn)+'</div></div>';
    });
  },
  openDetail(){ if(this.word) Detail.open(this.word); },
  chop(){
    const w=this.word; if(!w) return;
    Detail.word=w; Detail.chop();
    this.render();
  },
  breakIt(){
    const w=this.word; if(!w) return;
    breakWord(w.word);
    this.render();
  }
};

/* ==================== 记忆曲线：未来 14 天复习量预测 ==================== */
const Forecast = {
  render(){
    const box=document.getElementById('forecastBars'); if(!box) return;
    const now=new Date(); now.setHours(0,0,0,0);
    const days=new Array(14).fill(0);
    const overdue={n:0};
    activeWords().forEach(w=>{
      const p=getProg(w); if(!p||!p.seen||isMastered(w)) return;
      const dd=Math.floor((p.due-now.getTime())/DAY);
      if(dd<0) overdue.n++;
      else if(dd<14) days[dd]++;
    });
    const max=Math.max(1,...days,overdue.n);
    const labels=[];
    for(let i=0;i<14;i++){
      const d=new Date(now.getTime()+i*DAY);
      labels.push(i===0?'今天':(i===1?'明天':(d.getMonth()+1)+'/'+d.getDate()));
    }
    let html='';
    if(overdue.n){
      html+='<div class="fc-col overdue"><div class="fc-bar"><div style="height:'+(overdue.n/max*100)+'%"></div></div>'+
        '<span class="fc-num">'+overdue.n+'</span><span class="fc-lab">逾期</span></div>';
    }
    html+=days.map((n,i)=>
      '<div class="fc-col'+(n===0?' zero':'')+(i===0?' today':'')+'">'+
        '<div class="fc-bar"><div style="height:'+(n/max*100)+'%"></div></div>'+
        '<span class="fc-num">'+n+'</span>'+
        '<span class="fc-lab">'+labels[i]+'</span>'+
      '</div>').join('');
    box.innerHTML=html;
    const sum=days.reduce((a,b)=>a+b,0)+overdue.n;
    const note=document.getElementById('forecastNote');
    if(note) note.textContent = overdue.n ? ('有 '+overdue.n+' 个词已逾期，未来两周共 '+sum+' 次复习') : ('未来两周共 '+sum+' 次复习');
  }
};

/* ==================== 限时挑战：60 秒连击 PK ==================== */
const Rush = {
  sec: 60, left: 0, timer: null, combo: 0, best: 0, score: 0, total: 0, pool: [], cur: null, active: false,
  bestKey: 'shucizhan_rush_best',
  bestScore(){ try{ return Number(localStorage.getItem(this.bestKey))||0; }catch(e){ return 0; } },
  start(){
    const pool=activeWords().filter(w=>getProg(w)&&getProg(w).seen>0);
    const src=pool.length>=8?pool:activeWords();
    if(src.length<4){ App.toast('词库不足'); return; }
    this.pool=shuffle(src.slice());
    this.left=this.sec; this.combo=0; this.score=0; this.total=0; this.active=true; this.cur=null;
    document.getElementById('rushStart').style.display='none';
    document.getElementById('rushBody').style.display='block';
    document.getElementById('rushResult').style.display='none';
    this.tickUI();
    this.next();
    clearInterval(this.timer);
    this.timer=setInterval(()=>{
      this.left--;
      this.tickUI();
      if(this.left<=0){ this.finish(); }
    },1000);
  },
  tickUI(){
    const t=document.getElementById('rushTime'); if(t) t.textContent=this.left;
    const s=document.getElementById('rushScore'); if(s) s.textContent=this.score;
    const c=document.getElementById('rushCombo'); if(c){ c.textContent=this.combo>1?('连击 x'+this.combo):''; }
    const bar=document.getElementById('rushBar'); if(bar) bar.style.width=(this.left/this.sec*100)+'%';
    const box=document.getElementById('rushBody');
    if(box) box.classList.toggle('urgent',this.left<=10);
  },
  next(){
    if(!this.active) return;
    if(this.pool.length<4) this.pool=shuffle(activeWords().slice());
    const w=this.cur=this.pool.pop();
    const head=x=>String(x.meaning||x.definition||'').split('；')[0].trim();
    const correct=head(w);
    const ds=[];
    for(const x of shuffle(activeWords())){
      const c=head(x);
      if(c && c!==correct && ds.indexOf(c)<0) ds.push(c);
      if(ds.length>=3) break;
    }
    const answers=sample([correct].concat(ds));
    document.getElementById('rushWord').textContent=w.word;
    document.getElementById('rushOptions').innerHTML=answers.map((a,i)=>
      '<button class="opt" data-val="'+escapeHtml(a)+'" onclick="Rush.answer(this)">'+
      '<span class="opt-key">'+'ABCD'[i]+'</span><span>'+escapeHtml(a)+'</span></button>').join('');
    speak(w.word);
  },
  answer(btn){
    if(!this.active) return;
    const w=this.cur;
    const correct=String(w.meaning||'').split('；')[0].trim();
    const ok=btn.dataset.val===correct;
    this.total++;
    document.querySelectorAll('#rushOptions .opt').forEach(o=>{
      o.classList.add('disabled');
      if(o.dataset.val===correct) o.classList.add('correct');
    });
    if(ok){
      this.combo++;
      // 连击越高每题得分越多
      this.score+=10+Math.min(20,(this.combo-1)*5);
      if(this.combo>this.best) this.best=this.combo;
      const p=countLearning(w.word);
      p.correct++; p.streak=(p.streak||0)+1;
      if(p.streak>=2) p.wrong=0;
      if(p.level<7) p.level++;
      p.due=Date.now()+INTERVALS[Math.min(p.level,INTERVALS.length-1)]*DAY;
    }else{
      this.combo=0;
      const p=countLearning(w.word);
      p.wrong=(p.wrong||0)+1; p.streak=0;
      p.level=Math.max(0,(p.level||0)-1);
      p.due=Date.now()+60000;
    }
    const t=getToday(); t.quiz++; if(ok) t.correct++;
    this.tickUI();
    // 答对立刻跳下一题，答错停 450ms 让人看清正确答案
    if(ok) this.next();
    else setTimeout(()=>this.next(),450);
  },
  finish(){
    this.active=false;
    clearInterval(this.timer);
    document.getElementById('rushBody').style.display='none';
    const r=document.getElementById('rushResult'); r.style.display='block';
    const best=this.bestScore();
    const isNew=this.score>best;
    if(isNew){ try{ localStorage.setItem(this.bestKey,String(this.score)); }catch(e){} }
    const gain=Math.round(this.score/20);
    if(gain>0){ state.coins=(state.coins||0)+gain; save(); App.updateChrome(); }
    const acc=this.total?Math.round(this.best/1):0;
    r.innerHTML='<div class="rr-emoji">'+(this.score>=600?'🏆':this.score>=300?'🎉':'💪')+'</div>'+
      '<div class="rr-score">'+this.score+'</div>'+
      '<div class="rr-label">挑战得分'+(isNew?' · <b>新纪录！</b>':'')+'</div>'+
      '<div class="rr-grid">'+
        '<div><b>'+this.total+'</b><span>答题数</span></div>'+
        '<div><b>'+this.best+'</b><span>最高连击</span></div>'+
        '<div><b>'+Math.max(best,this.score)+'</b><span>历史最佳</span></div>'+
      '</div>'+
      (gain?'<div class="rr-coin">🪙 +'+gain+' 金币</div>':'')+
      '<div class="rr-actions">'+
        '<button class="btn btn-ghost" onclick="Rush.reset()">返回</button>'+
        '<button class="btn btn-primary" onclick="Rush.start()">再来一局</button>'+
      '</div>';
    // 让结算先显示一会儿，成就弹窗再来
    setTimeout(()=>Badge.check(),1600);
  },
  reset(){
    this.active=false; clearInterval(this.timer);
    document.getElementById('rushStart').style.display='block';
    document.getElementById('rushBody').style.display='none';
    document.getElementById('rushResult').style.display='none';
    const b=document.getElementById('rushBest');
    if(b) b.textContent=this.bestScore();
  },
  render(){
    const b=document.getElementById('rushBest'); if(b) b.textContent=this.bestScore();
  }
};

/* ==================== 考试计划：倒计时 + 倒推每日任务 ==================== */
const Plan = {
  data(){ return state.plan || (state.plan={name:'',examDate:'',total:0,goalSynced:false}); },
  daysLeft(){
    const d=this.data().examDate;
    if(!d) return -1;
    const t=new Date(d+'T23:59:59').getTime();
    return Math.ceil((t-Date.now())/DAY);
  },
  mastered(){ return visibleWords().filter(w=>isMastered(w)).length; },
  render(){
    const p=this.data();
    const card=document.getElementById('examCard');
    if(card){
      const left=this.daysLeft();
      if(!p.examDate || left<0){ card.style.display='none'; }
      else{
        card.style.display='';
        const done=this.mastered();
        const total=Math.max(1,p.total||visibleWords().length);
        const remain=Math.max(0,total-done);
        const perDay=left>0?Math.ceil(remain/left):remain;
        const pct=Math.min(100,Math.round(done/total*100));
        document.getElementById('examTitle').textContent=p.name||'考试倒计时';
        const dl=document.getElementById('examDateLabel'); if(dl) dl.textContent=p.examDate;
        document.getElementById('examDays').textContent=left===0?'今天':left;
        document.getElementById('examUnit').textContent=left===0?'就是今天':'天';
        document.getElementById('examStat').innerHTML='<b>'+done+'</b> / '+total+' 词 · 还剩 <b>'+remain+'</b> 词';
        document.getElementById('examPerDay').innerHTML=remain===0?'<span class="exam-done">计划已完成 🎉</span>':('每天需破 <b>'+perDay+'</b> 词');
        document.getElementById('examBar').style.width=pct+'%';
        document.getElementById('examPct').textContent=pct+'%';
        document.getElementById('examNote').textContent=p.goalSynced?'每日目标已按计划自动调整':'点「按计划设定目标」自动倒推每日任务';
        const btn=document.getElementById('examApply');
        if(btn){ btn.textContent=p.goalSynced?'目标已同步 ✓':'按计划设定目标'; btn.disabled=!!p.goalSynced||remain===0; }
      }
    }
    const info=document.getElementById('planInfo');
    if(info){
      if(!p.examDate){ info.innerHTML='<p class="muted">还没有设定考试日期。设好后首页会显示倒计时，并自动算出每天要破多少词。</p>'; }
      else{
        const left=this.daysLeft();
        info.innerHTML='<div class="plan-sum"><span>目标</span><b>'+escapeHtml(p.name||'考试')+'</b></div>'+
          '<div class="plan-sum"><span>日期</span><b>'+escapeHtml(p.examDate)+'</b></div>'+
          '<div class="plan-sum"><span>剩余</span><b>'+(left>=0?left+' 天':'已结束')+'</b></div>'+
          '<div class="plan-sum"><span>总词数</span><b>'+(p.total||visibleWords().length)+' 词</b></div>';
      }
    }
    const ed=document.getElementById('planExamDate'); if(ed && !ed.value) ed.value=p.examDate||'';
    const en=document.getElementById('planName'); if(en && !en.value) en.value=p.name||'';
    const et=document.getElementById('planTotal'); if(et && !et.value) et.value=p.total||visibleWords().length;
  },
  save(){
    const name=(document.getElementById('planName').value||'').trim().slice(0,20);
    const examDate=document.getElementById('planExamDate').value||'';
    const total=Math.max(1,parseInt(document.getElementById('planTotal').value,10)||visibleWords().length);
    Object.assign(this.data(),{name,examDate,total,goalSynced:false});
    save(); this.render(); App.renderSettings();
  },
  applyGoal(){
    const p=this.data(); const left=this.daysLeft();
    if(left<0){ App.toast('考试日期已过，请重新设置'); return; }
    const remain=Math.max(0,(p.total||visibleWords().length)-this.mastered());
    if(!remain){ App.toast('计划已完成，不用再赶进度'); return; }
    const goal=Math.max(5,Math.min(200,Math.ceil(remain/Math.max(1,left))));
    state.settings.dailyGoal=goal; p.goalSynced=true; save();
    App.renderSettings(); this.render(); App.toast('每日目标已设为 '+goal+' 词');
  },
  clear(){
    Object.assign(this.data(),{name:'',examDate:'',total:0,goalSynced:false});
    save(); this.render(); App.renderSettings(); App.toast('已清除考试计划');
  }
};

/* ==================== 学习统计：周趋势 + 正确率 + 时段分布 ==================== */
const Stats = {
  range: 7,
  setRange(n){ this.range=n; this.render(); },
  streak(){
    let n=0; const d=new Date();
    // 今天没学则从昨天开始算，不打断连续
    if(!(state.history[todayStr(d)]||{}).learned) d.setTime(d.getTime()-DAY);
    for(let i=0;i<400;i++){
      const h=state.history[todayStr(d)];
      if(h && h.learned>0){ n++; d.setTime(d.getTime()-DAY); } else break;
    }
    return n;
  },
  totals(){
    let learned=0,quiz=0,correct=0,days=0,newW=0,review=0,secs=0;
    Object.values(state.history).forEach(h=>{
      learned+=h.learned||0; quiz+=h.quiz||0; correct+=h.correct||0;
      if((h.learned||0)>0) days++;
      newW+=h.new||0; review+=h.review||0; secs+=h.seconds||0;
    });
    return {learned,quiz,correct,days,newW:newW,review:review,secs:secs,rate:quiz?Math.round(correct/quiz*100):0};
  },
  render(){
    const box=document.getElementById('statsBody'); if(!box) return;
    const n=this.range, t=this.totals(), days=[];
    for(let i=n-1;i>=0;i--){ const d=new Date(Date.now()-i*DAY); const k=todayStr(d); days.push({k,d,h:state.history[k]||{learned:0,quiz:0,correct:0}}); }
    const max=Math.max(10,...days.map(x=>(x.h.new||0)+(x.h.review||0)));
    const accs=days.map(x=>x.h.quiz?Math.round((x.h.correct||0)/x.h.quiz*100):null);
    const bars=days.map(x=>{
      const nv=x.h.new||0, rv=x.h.review||0, v=nv+rv;
      const hp=v?Math.max(3,Math.round(v/max*100)):2;
      const nh=v?Math.round(nv/v*100):0;
      const wd=['日','一','二','三','四','五','六'][x.d.getDay()];
      let inner='';
      if(v){
        if(rv) inner+='<i class="st-seg st-seg-rev" style="height:'+(100-nh)+'%"></i>';
        inner+='<i class="st-seg st-seg-new" style="height:'+nh+'%"></i>';
      }
      return '<div class="st-col"><div class="st-bar-wrap"><div class="st-bar'+(v?' has-seg':' zero')+'" style="height:'+hp+'%">'+inner+'</div>'+
        '<span class="st-val">'+(v||'')+'</span></div><span class="st-day">'+(n===7?wd:String(x.d.getMonth()+1)+'/'+x.d.getDate())+'</span></div>';
    }).join('');
    const pts=accs.map((a,i)=>a===null?null:{x:(i+.5)/n*100,y:100-a});
    let line='';
    if(pts.filter(Boolean).length>=2){
      const good=pts.filter(Boolean);
      line=good.map((p,i)=>(i?'L':'M')+p.x.toFixed(1)+' '+p.y.toFixed(1)).join(' ');
    }
    // 圆点用 HTML 绝对定位，避免 SVG preserveAspectRatio=none 把圆拉成椭圆
    const dots=pts.map((p,i)=>p?'<i class="st-dot" style="left:'+p.x.toFixed(1)+'%;top:'+p.y.toFixed(1)+'%" title="'+days[i].k+'：'+accs[i]+'%"></i>':'').join('');

    // 学习时段：按单词最近一次学习时间分桶
    const buckets=new Array(6).fill(0);
    Object.values(state.prog).forEach(p=>{
      if(!p.last) return;
      const h=new Date(p.last).getHours();
      const idx=h<6?0:h<10?1:h<14?2:h<18?3:h<22?4:5;
      buckets[idx]++;
    });
    const bmax=Math.max(1,...buckets);
    const timeBars=buckets.map((v,i)=>'<div class="st-time-col"><div class="st-time-bar" style="height:'+Math.max(3,Math.round(v/bmax*100))+'%"></div><span>'+['凌晨','早上','上午','下午','晚上','深夜'][i]+'</span><b>'+v+'</b></div>').join('');

    // 掌握阶段分布
    const lv=[0,0,0,0,0,0,0,0];
    visibleWords().forEach(w=>{ const p=getProg(w); lv[p&&p.level!=null?Math.min(7,p.level):0]++; });
    const lvMax=Math.max(1,...lv);
    const lvBars=lv.map((v,i)=>'<div class="st-lv-row"><span>'+LEVEL_NAMES[i]+'</span><div class="st-lv-track"><div style="width:'+Math.round(v/lvMax*100)+'%"></div></div><b>'+v+'</b></div>').join('');

    // 最难单词：错得最多的词，直接点开复盘
    const hard=Object.keys(state.prog).map(k=>({w:k,p:state.prog[k]}))
      .filter(x=>x.p&&(x.p.wrong||0)>0)
      .sort((a,b)=>(b.p.wrong||0)-(a.p.wrong||0)).slice(0,5);
    const hardHtml=hard.length? hard.map(x=>{
      const info=WORDS.filter(w=>w.word===x.w)[0];
      return '<div class="st-hard-row" onclick="Detail.open(\''+escapeHtml(x.w)+'\')">'+
        '<span class="shr-word">'+escapeHtml(x.w)+'</span>'+
        '<span class="shr-mean">'+escapeHtml(String((info&&info.meaning)||'').split('；')[0])+'</span>'+
        '<span class="shr-wrong">错 '+(x.p.wrong||0)+' 次</span></div>';
    }).join('') : '<div class="st-empty">还没有错词，保持住！</div>';

    box.innerHTML=
      '<div class="card st-card">'+
        '<div class="section-head"><h2>学习趋势</h2><div class="seg-tabs">'+
          '<button class="seg'+(n===7?' on':'')+'" onclick="Stats.setRange(7)">近 7 天</button>'+
          '<button class="seg'+(n===14?' on':'')+'" onclick="Stats.setRange(14)">近 14 天</button>'+
          '<button class="seg'+(n===30?' on':'')+'" onclick="Stats.setRange(30)">近 30 天</button>'+
        '</div></div>'+
        '<div class="st-chart">'+bars+'</div>'+
        '<div class="st-legend"><span><i class="lg-new"></i>新学</span><span><i class="lg-rev"></i>复习</span></div>'+
      '</div>'+
      '<div class="card st-card">'+
        '<div class="section-head"><h2>正确率走势</h2><span class="section-note">答题正确率 %</span></div>'+
        '<div class="st-line-wrap"><svg viewBox="0 0 100 100" preserveAspectRatio="none">'+
          '<line x1="0" y1="0" x2="100" y2="0" stroke="var(--line)" stroke-width="0.5"/>'+
          '<line x1="0" y1="50" x2="100" y2="50" stroke="var(--line)" stroke-width="0.4" stroke-dasharray="2 2"/>'+
          '<line x1="0" y1="100" x2="100" y2="100" stroke="var(--line)" stroke-width="0.5"/>'+
          (line?'<path d="'+line+'" fill="none" stroke="var(--blue)" stroke-width="1.5" vector-effect="non-scaling-stroke"/>':'')+
        '</svg>'+dots+'</div>'+
        (line?'':'<div class="st-empty">还没有答题记录，去做几道测试吧</div>')+
      '</div>'+
      '<div class="card st-card">'+
        '<div class="section-head"><h2>累计数据</h2><span class="section-note">从开始使用至今</span></div>'+
        '<div class="st-total">'+
          '<div><b>'+t.learned+'</b><span>累计学习单词</span></div>'+
          '<div><b>'+t.newW+'</b><span>累计新学</span></div>'+
          '<div><b>'+t.review+'</b><span>累计复习</span></div>'+
          '<div><b>'+t.quiz+'</b><span>累计答题</span></div>'+
          '<div><b>'+t.rate+'%</b><span>总正确率</span></div>'+
          '<div><b>'+Math.round(t.secs/60)+'′</b><span>累计时长</span></div>'+
          '<div><b>'+this.streak()+'</b><span>当前连续天数</span></div>'+
          '<div><b>'+(state.stats.bestStreak||this.streak())+'</b><span>最长连续</span></div>'+
          '<div><b>'+t.days+'</b><span>学习天数</span></div>'+
        '</div>'+
        '<button class="btn btn-ghost btn-sm st-share" onclick="ShareCard.open()">🖼 生成学习报告</button>'+
      '</div>'+
      '<div class="card st-card">'+
        '<div class="section-head"><h2>学习时段</h2><span class="section-note">按最近学习时间统计</span></div>'+
        '<div class="st-times">'+timeBars+'</div>'+
      '</div>'+
      '<div class="card st-card">'+
        '<div class="section-head"><h2>记忆阶段分布</h2><span class="section-note">共 '+WORDS.length+' 词</span></div>'+
        '<div class="st-lvs">'+lvBars+'</div>'+
      '</div>'+
      '<div class="card st-card">'+
        '<div class="section-head"><h2>最难单词</h2><span class="section-note">错得最多，先补它们</span></div>'+
        hardHtml+
        (hard.length?'<button class="btn btn-ghost btn-sm st-share" onclick="App.wrongDrill()">🔁 错题特训</button>':'')+
      '</div>';
  }
};

/* ==================== 跟读练习：语音识别打分 + 录音回放 + 自评 ==================== */
const Speak = {
  word:null, rec:null, recording:false, recorder:null, chunks:[], audioUrl:'', result:null,
  open(word){
    if(!word) return;
    this.word=word; this.result=null; this.audioUrl=''; this.chunks=[];
    const m=document.getElementById('speakModal'); if(!m) return;
    m.classList.add('show'); this.render();
  },
  close(){
    this.stopRec();
    if(this.recording){ try{ this.recorder.stop(); }catch(e){} }
    this.recording=false;
    const m=document.getElementById('speakModal'); if(m) m.classList.remove('show');
  },
  render(){
    const box=document.getElementById('speakBody'); if(!box || !this.word) return;
    const w=typeof this.word==='string'?WORDS.find(x=>x.word===this.word):this.word;
    const word=w?w.word:String(this.word);
    const phon=w?w.phonetic:'';
    const mean=w?String(w.meaning||'').split('；')[0]:'';
    const d=typeof Dict!=='undefined'?Dict.get(word):null;
    const hasSR=!!(window.SpeechRecognition||window.webkitSpeechRecognition);
    const hasRec=!!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    box.innerHTML=
      '<div class="sp-word">'+escapeHtml(word)+'</div>'+
      '<div class="sp-phon">'+escapeHtml(phon||'')+(d&&d.usphone?' · 美 '+escapeHtml(d.usphone):'')+'</div>'+
      '<div class="sp-mean">'+escapeHtml(mean)+'</div>'+
      '<button class="sp-play" onclick="Speak.play()">🔊 先听标准发音</button>'+
      '<div class="sp-status" id="spStatus">'+(hasSR?'点击「语音打分」，读出上面的单词':'当前浏览器不支持语音识别，可录音回放或自己评分')+'</div>'+
      '<div class="sp-score" id="spScore"></div>'+
      '<div class="sp-actions">'+
        (hasSR?'<button class="sp-btn primary" id="spRecBtn" onclick="Speak.recognize()">🎤 语音打分</button>':'')+
        (hasRec?'<button class="sp-btn" id="spRecordBtn" onclick="Speak.record()">⏺ 录音回放</button>':'')+
      '</div>'+
      '<div class="sp-replay" id="spReplay"></div>'+
      '<div class="sp-self"><span>自己评一下</span><div>'+
        '<button onclick="Speak.rate(\'good\')">😄 读得准</button>'+
        '<button onclick="Speak.rate(\'fair\')">🙂 还行</button>'+
        '<button onclick="Speak.rate(\'bad\')">😅 再练练</button>'+
      '</div></div>'+
      '<div class="sp-tip">发音练习不会计入复习计划，随时可以练</div>';
  },
  play(){ speak(this.word&&this.word.word?this.word.word:this.word); },
  target(){ return this.word&&this.word.word?this.word.word:String(this.word||''); },
  setStatus(t){ const e=document.getElementById('spStatus'); if(e) e.textContent=t; },
  similarity(a,b){
    const norm=s=>String(s||'').toLowerCase().replace(/[^a-z']/g,'');
    a=norm(a); b=norm(b);
    if(!a||!b) return 0;
    const m=a.length,n=b.length;
    const dp=Array.from({length:m+1},()=>new Array(n+1).fill(0));
    for(let i=0;i<=m;i++)dp[i][0]=i;
    for(let j=0;j<=n;j++)dp[0][j]=j;
    for(let i=1;i<=m;i++)for(let j=1;j<=n;j++)
      dp[i][j]=Math.min(dp[i-1][j]+1,dp[i][j-1]+1,dp[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
    return Math.max(0,Math.round((1-dp[m][n]/Math.max(m,n))*100));
  },
  stopRec(){ if(this.rec){ try{ this.rec.abort(); }catch(e){} this.rec=null; } },
  recognize(){
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SR){ this.setStatus('当前浏览器不支持语音识别'); return; }
    const target=this.word&&this.word.word?this.word.word:this.word;
    try{
      this.stopRec();
      const r=new SR();
      r.lang='en-US'; r.interimResults=false; r.maxAlternatives=5; r.continuous=false;
      r.onstart=()=>{ this.setStatus('正在听…请大声读出 '+target); this.btnState('spRecBtn','🎧 聆听中…',true); };
      r.onresult=e=>{
        const alts=[];
        for(let i=0;i<e.results[0].length;i++) alts.push(e.results[0][i].transcript);
        const best=alts.map(t=>({t,s:this.similarity(t,target)})).sort((a,b)=>b.s-a.s)[0];
        this.result=best; this.showScore(best,target);
      };
      r.onerror=e=>{ this.setStatus('识别失败（'+e.error+'），可以重试或自己评分'); };
      r.onend=()=>{ this.rec=null; this.btnState('spRecBtn','🎤 再试一次',false); };
      this.rec=r; r.start();
    }catch(e){ this.setStatus('无法启动识别：'+e.message); }
  },
  btnState(id,text,on){
    const b=document.getElementById(id); if(!b) return;
    b.textContent=text; b.classList.toggle('listening',!!on);
  },
  showScore(best,target){
    const s=best.s;
    const star=s>=90?5:s>=75?4:s>=60?3:s>=40?2:1;
    const msg=s>=90?'标准！':s>=75?'很接近了':s>=60?'再清晰一点':s>=40?'再练一遍':'没听清，试试慢一点';
    const box=document.getElementById('spScore');
    if(box) box.innerHTML='<div class="sp-num">'+s+'<small>分</small></div>'+
      '<div class="sp-stars">'+'★'.repeat(star)+'☆'.repeat(5-star)+'</div>'+
      '<div class="sp-heard">听到：'+escapeHtml(best.t||'—')+' · 目标：'+escapeHtml(target)+'</div>'+
      '<div class="sp-msg">'+msg+'</div>';
    this.setStatus('识别完成 · 再给自己评一下');
  },
  async record(){
    if(this.recording){
      if(this.recorder) this.recorder.stop();
      return;
    }
    if(!navigator.mediaDevices||!window.MediaRecorder){ this.setStatus('当前浏览器不支持录音'); return; }
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      this.chunks=[];
      const mr=new MediaRecorder(stream);
      mr.ondataavailable=e=>{ if(e.data && e.data.size) this.chunks.push(e.data); };
      mr.onstop=()=>{
        stream.getTracks().forEach(t=>t.stop());
        this.recording=false;
        if(this.audioUrl) URL.revokeObjectURL(this.audioUrl);
        const blob=new Blob(this.chunks,{type:mr.mimeType||'audio/webm'});
        this.audioUrl=URL.createObjectURL(blob);
        const box=document.getElementById('spReplay');
        if(box) box.innerHTML='<div class="sp-replay-t">你的发音</div><audio controls src="'+this.audioUrl+'"></audio>'+
          '<div class="sp-replay-btns"><button onclick="Speak.rate(\'good\')">😄 读得准</button><button onclick="Speak.rate(\'fair\')">🙂 还行</button><button onclick="Speak.rate(\'bad\')">😅 再练练</button></div>';
        this.setStatus('录好了，点播放听听，再给自己评分');
        this.btnState('spRecordBtn','⏺ 重新录音',false);
      };
      mr.start(); this.recorder=mr; this.recording=true;
      this.setStatus('正在录音…读完点「停止录音」');
      this.btnState('spRecordBtn','⏹ 停止录音',true);
    }catch(e){ this.setStatus('无法录音：'+(e.message||'权限被拒绝')); }
  },
  rateRecord(level){
    const p=ensureProg(this.word);
    p.spoken=(p.spoken||0)+1;
    const t=getToday(); t.speak=(t.speak||0)+1;
    state.stats.pronounce[level]=(state.stats.pronounce[level]||0)+1;
    save();
  },
  rate(level){
    this.rateRecord(level);
    this.setStatus(level==='good'?'很棒，发音清晰！':level==='fair'?'不错，再多读两遍':'没关系，再听一遍试试');
    const b=document.getElementById('spScore');
    if(b) b.insertAdjacentHTML('beforeend','<div class="sp-saved">已记入今天的练习 ✓</div>');
    if(typeof App!=='undefined') App.toast(level==='good'?'🎤 发音很棒！':level==='fair'?'🎤 继续加油':'🎤 多听几遍就好');
  }
};

/* ==================== 单词电台：连续朗读当前词表 ==================== */
const Radio = {
  mode:'today', list:[], idx:0, playing:false, timer:null, speed:1,
  build(){
    if(this.mode==='today') this.list=newWords().slice(0,Math.max(10,state.settings.dailyGoal));
    else if(this.mode==='due') this.list=dueWords();
    else this.list=activeWords().slice();
    if(!this.list.length) this.list=sample(activeWords(),20);
    this.idx=0;
  },
  setMode(m){ this.mode=m; this.pause(); this.build(); this.render(); },
  setSpeed(s){
    this.speed=s;
    document.querySelectorAll('[data-radio-speed]').forEach(b=>b.classList.toggle('active',Number(b.dataset.radioSpeed)===s));
    if(this.playing) this.say();
  },
  toggle(){ this.playing?this.pause():this.play(); },
  play(){
    if(!this.list.length) this.build();
    this.playing=true; this.say();
  },
  pause(){
    this.playing=false; clearTimeout(this.timer); this.timer=null;
    const b=document.getElementById('radioPlay'); if(b){ b.textContent='▶'; b.classList.remove('on'); }
    const st=document.getElementById('radioStage'); if(st) st.classList.remove('live');
  },
  say(){
    if(!this.list.length) return;
    const w=this.list[this.idx];
    this.render();
    clearTimeout(this.timer);
    speak(wkey(w));
    const ms=Math.max(1300,(String(wkey(w)).length*140+1000)/this.speed);
    this.timer=setTimeout(()=>{ if(this.playing) this.autoNext(); },ms);
  },
  autoNext(){
    this.idx++;
    if(this.idx>=this.list.length){
      const lp=document.getElementById('radioLoop');
      if(!lp || !lp.checked){ this.idx=this.list.length-1; this.pause(); this.render(); return; }
      this.idx=0;
    }
    this.say();
  },
  next(){ if(!this.list.length)return; this.idx=(this.idx+1)%this.list.length; this.playing?this.say():this.render(); },
  prev(){ if(!this.list.length)return; this.idx=(this.idx-1+this.list.length)%this.list.length; this.playing?this.say():this.render(); },
  render(){
    document.querySelectorAll('[data-radio-set]').forEach(b=>b.classList.toggle('active',b.dataset.radioSet===this.mode));
    document.querySelectorAll('[data-radio-speed]').forEach(b=>b.classList.toggle('active',Number(b.dataset.radioSpeed)===this.speed));
    const st=document.getElementById('radioStage'); if(!st) return;
    if(!this.list.length){
      st.innerHTML='<div class="rc-empty">这个词表暂时是空的<br><small>去学几个词再来收听吧</small></div>';
    }else{
      const w=this.list[this.idx];
      const word=wkey(w);
      const d=typeof Dict!=='undefined'?Dict.get(word):null;
      st.classList.toggle('live',this.playing);
      st.innerHTML='<div class="rc-idx">'+String(this.idx+1).padStart(2,'0')+' / '+String(this.list.length).padStart(2,'0')+'</div>'+
        '<div class="rc-word">'+escapeHtml(word)+'</div>'+
        '<div class="rc-phon">'+escapeHtml(w.phonetic||(d&&d.usphone?d.usphone:''))+'</div>'+
        '<div class="rc-mean">'+escapeHtml(w.meaning||'')+'</div>'+
        '<button class="rc-replay" onclick="Radio.say()">🔊 再读一遍</button>';
    }
    const bar=document.getElementById('radioBar');
    if(bar) bar.style.width=(this.list.length?((this.idx+1)/this.list.length*100):0)+'%';
    const meta=document.getElementById('radioMeta');
    if(meta) meta.textContent=this.list.length?(this.playing?'正在播放 · ':'已暂停 · ')+this.modeName()+' '+this.list.length+' 词':'';
    const b=document.getElementById('radioPlay');
    if(b){ b.textContent=this.playing?'❚❚':'▶'; b.classList.toggle('on',this.playing); }
  },
  modeName(){ return {today:'今日新词',due:'待复习',all:'全部单词'}[this.mode]||this.mode; }
};

/* ==================== App 控制器 ==================== */
const App = {
  toast(msg, action){
    const t=document.getElementById('toast'); if(!t) return;
    t.innerHTML='<span>'+escapeHtml(msg)+'</span>';
    if(action && action.label){
      const b=document.createElement('button');
      b.className='toast-act'; b.textContent=action.label;
      b.onclick=e=>{ e.stopPropagation(); t.classList.remove('show'); try{action.fn();}catch(_){} };
      t.appendChild(b);
    }
    t.classList.add('show');
    clearTimeout(t._t); t._t=setTimeout(()=>t.classList.remove('show'), action?4200:2200);
  },
  coins(){ return state.coins||0; },
  updateChrome(){
    const s=document.getElementById('topStreak'); if(s) s.textContent=this.calcStreak();
    const c=document.getElementById('topCoins'); if(c) c.textContent=this.coins();
  },
  go(page){
    if(page==='learn') page='home';
    const el=document.getElementById('page-'+page);
    if(!el) return;
    // 离开挑战页时停掉计时器
    if(Rush.active && page!=='rush'){ Rush.active=false; clearInterval(Rush.timer); }
    if(Radio.playing && page!=='radio') Radio.pause();
    document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
    el.classList.add('active');
    const tabMap={home:'home',study:'home',quiz:'home',review:'review',shelf:'shelf',book:'shelf',mine:'shelf',unit:'shelf',
      profile:'profile',settings:'profile',sync:'profile',content:'profile',wrong:'home',badge:'profile',rush:'home',stats:'profile',radio:'home',vtest:'profile',
      word:'word',lookup:'lookup',arena:'arena',together:'together',shop:'shop',fav:'shelf',map:'shelf'};
    const cur=tabMap[page]||'';
    document.querySelectorAll('.tabbar button').forEach(b=>b.classList.toggle('active', b.dataset.page===cur));
    if(page==='word') this.renderWordHome();
    if(page==='home') this.renderHome();
    if(page==='lookup') Lookup.render();
    if(page==='arena') this.renderArena();
    if(page==='together') this.renderTogether();
    if(page==='shop') Shop.render();
    if(page==='review') this.renderReview();
    if(page==='shelf') this.renderShelf();
    if(page==='unit') this.renderUnitList();
    if(page==='profile') this.renderProfile();
    if(page==='book') this.renderBook();
    if(page==='map'){ Levels.invalidate(); Levels.render(); }
    if(page==='fav') this.renderFav();
    if(page==='wrong') this.renderWrong();
    if(page==='badge') Badge.render();
    if(page==='stats') Stats.render();
    if(page==='radio'){ if(!Radio.list.length) Radio.build(); Radio.render(); }
    if(page==='rush') Rush.render();
    if(page==='vtest'){ VTest.render(); const mv=document.getElementById('miVtest'); if(mv) mv.textContent=state.vtest.best?('历史最佳 '+state.vtest.best+' 词'):'分级抽样，估算你的词汇量'; }
    if(page==='settings') this.renderSettings();
    if(page==='quiz') this.renderQuizInfo();
    if(page==='sync') Sync.render();
    if(page==='content') Content.render();
    if(page==='mine'){ MyVocab.render(); MyVocab.pull(); }
    window.scrollTo({top:0});
  },
  toggleSound(){
    state.settings.sound=!state.settings.sound; save();
    document.getElementById('soundToggle').classList.toggle('off',!state.settings.sound);
    this.toast(state.settings.sound?'🔊 发音已开启':'🔇 发音已关闭');
  },
  // 夜间模式：跟随系统 / 开 / 关 三态
  applyTheme(){
    const mode=state.settings.theme||'auto';
    let dark=false;
    if(mode==='dark') dark=true;
    else if(mode==='light') dark=false;
    else dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark',dark);
    const meta=document.querySelector('meta[name="theme-color"]');
    if(meta) meta.setAttribute('content',dark?'#0E1420':'#3D7EFF');
    const b=document.getElementById('themeToggle');
    if(b) b.textContent = mode==='dark'?'🌙':(mode==='light'?'☀️':'🌗');
    // 恢复铜板购兑换的皮肤
    const skin=state.shop&&(state.shop.theme_violet?'theme_violet':(state.shop.theme_green?'theme_green':''));
    document.documentElement.dataset.skin=skin||'';
    return dark;
  },
  cycleTheme(){
    const order=['auto','light','dark'];
    const cur=state.settings.theme||'auto';
    const next=order[(order.indexOf(cur)+1)%order.length];
    this.setTheme(next);
  },
  setTheme(mode){
    state.settings.theme=mode; save();
    this.applyTheme(); this.renderSettings();
    this.toast(mode==='dark'?'🌙 夜间模式':(mode==='light'?'☀️ 日间模式':'🌗 跟随系统'));
  },
  dateLabel(){
    const d=new Date(), w=['周日','周一','周二','周三','周四','周五','周六'][d.getDay()];
    return (d.getMonth()+1)+'月'+d.getDate()+'日 '+w;
  },

  /* ---------- 首页 ---------- */
  renderHome(){
    const aw=activeWords();
    const today=getToday();
    const learned=todayNewCount(), goal=state.settings.dailyGoal;
    const due=dueWords().length;
    const left=Math.max(0,goal-learned);

    document.getElementById('helloDate').textContent=this.dateLabel();
    document.getElementById('heroTitle').textContent = learned>=goal
      ? '今天的目标完成了，真稳 🎉'
      : (learned>0 ? '还剩 '+left+' 个词，继续' : '今天，破下 '+left+' 个单词');
    document.getElementById('planNew').textContent=left;
    document.getElementById('planDue').textContent=due;
    document.getElementById('ringNum').textContent=learned;
    document.getElementById('ringGoal').textContent='/ '+goal;
    document.getElementById('ringFg').style.strokeDashoffset=326.7*(1-Math.min(1,learned/goal));
    const sb=document.getElementById('startBtn');
    if(sb){ const sp=sb.querySelector('span'); if(sp) sp.textContent = learned>=goal?'再学一组':'开始学习'; }
    document.getElementById('qDue').textContent=due+' 词待复习';
    // 复习配额独立展示：到期多少 / 今日还能复习多少
    const qcap=this.reviewCap();
    if(qcap>0){
      const qleft=Math.max(0,qcap-(today.review||0));
      document.getElementById('qDue').textContent=due+' 词待复习 · 今日额度 '+qleft;
    }
    document.getElementById('qBook').textContent=visibleWords().length+' 词';
    const sub=document.getElementById('brandSub');
    if(sub) sub.textContent='读写教程2 · '+aw.length+' 词';
    this.renderCalendar();
    this.updateChrome();
    this.renderResume();
    this.renderTodayList();
    Daily.render();
    Plan.render();
    Tasks.render();
    const rb=document.getElementById('rushBestHome'); if(rb) rb.textContent=Rush.bestScore();
  },
  renderCalendar(){
    const box=document.getElementById('calendar'); if(!box) return;
    const now=new Date(), y=now.getFullYear(), m=now.getMonth();
    const startPad=(new Date(y,m,1).getDay()+6)%7;   // 周一为第一列
    const days=new Date(y,m+1,0).getDate();
    const today=todayStr();
    const brk=this.breakDay();
    let html='', done=0;
    for(let i=0;i<startPad;i++) html+='<div class="cal-cell blank"></div>';
    for(let d=1;d<=days;d++){
      const k=todayStr(new Date(y,m,d));
      const has=this.hasLearned(k);
      const isMakeup=this.isMakeup(k);
      const isToday=k===today;
      const isFuture=new Date(y,m,d).getTime()>new Date(y,m,now.getDate()).getTime();
      if(has) done++;
      const canMakeup=(k===brk);
      html+='<div class="cal-cell'+(has?' done':'')+(isMakeup?' makeup':'')+(isToday?' today':'')+
        (isFuture&&!has?' future':'')+(canMakeup?' can-makeup':'')+
        '" onclick="App.tapDay(\''+k+')"'+'>'+d+'</div>';
    }
    box.innerHTML=html;
    const meta=document.getElementById('calMeta'); if(meta) meta.textContent='本月 '+done+' 天';
    const st=document.getElementById('calStreak'); if(st) st.textContent=this.calcStreak();
    // 补签区
    const mk=document.getElementById('calMakeup');
    if(mk){
      const n=this.makeupCards();
      if(brk){
        mk.style.display='flex';
        mk.innerHTML='<span class="cm-txt">'+brk.slice(5).replace('-','/')+' 断签了</span>'+
          '<button class="btn btn-primary btn-sm" onclick="App.useMakeup(\''+brk+'\')"'+(n>0?'':' disabled')+'>补签'+(n>0?'（剩 '+n+' 张）':'（无卡）')+'</button>';
      }else{
        mk.style.display='flex';
        mk.innerHTML='<span class="cm-txt">连续打卡没断</span><span class="cm-cards">🪙 补签卡 ×'+n+'</span>';
      }
    }
  },
  // 点日历上的某一天：如果是断签的那天且有卡，就直接补签
  tapDay(k){
    if(this.isMakeup(k)){ this.toast(k.slice(5)+' 已经补过签了'); return; }
    if(this.hasLearned(k)){ this.toast(k.slice(5)+' 当天有学习记录'); return; }
    if(k>=todayStr()){ this.toast('还没到那一天'); return; }
    if(k!==this.breakDay()){ this.toast('只能补签断掉的那一天（'+this.breakDay().slice(5)+'）'); return; }
    this.useMakeup(k);
  },

  /* ---------- 学习（测验式卡片） ---------- */
  startStudy(forceReview){
    let queue;
    if(forceReview){
      // 复习配额独立于新学目标：每天最多复习 reviewCap 个词
      const cap=this.reviewCap();
      const doneToday=getToday().review||0;
      const left=Math.max(0,cap-doneToday);
      if(!left){ this.toast('今日复习额度已用完（'+cap+' 词），明天再来'); return; }
      queue=shuffle(dueWords()).slice(0,Math.min(left,30));
      if(!queue.length){ this.toast('暂时没有需要复习的单词'); return; }
    }else{
      const goal=state.settings.dailyGoal;
      const doneToday=todayNewCount();
      // 新学目标只按「新学」计；到期复习最多占目标的 40%，两者互不挤占
      const due=shuffle(dueWords()).slice(0,Math.ceil(goal*0.4));
      const remain=doneToday>=goal ? goal : Math.max(0,goal-doneToday);
      const nw=shuffle(newWords()).slice(0,remain);
      queue=shuffle(due.concat(nw));
      if(!queue.length){ this.toast('这本词书的词都学过了，去复习巩固吧'); this.go('review'); return; }
    }
    this.startWordSession(queue,!!forceReview);
  },
  // 每日复习上限
  reviewCap(){ return Math.max(0,state.settings.reviewCap||0); },
  // 今日剩余可复习数量
  reviewLeft(){ return Math.max(0,this.reviewCap()-(getToday().review||0)); },
  // 用指定词表开一组学习
  startWordSession(list,isReview,opts){
    opts=opts||{};
    if(!list||!list.length){ this.toast('没有可练习的单词'); return; }
    // 关卡学习按词书原序推进，不打乱
    const queue=opts.keepOrder?list.slice():shuffle(list.slice());
    session={queue:queue, idx:0, correctFirst:0, correctSet:[], doneSet:[], firstDone:0, wrong:0, isReview:!!isReview, startTs:Date.now(), answered:false, coins:0, wrongList:[], levelKey:opts.levelKey||'', newSet:list.filter(w=>wordKind(w)==='new').map(w=>w.word)};
    document.getElementById('doneWrap').classList.remove('show');
    this.bindSwipe();
    this.go('study');
    this.showCard();
    saveSession();
  },
  // 闯关：开始某一关
  startLevel(key){
    const L=Levels.list().find(x=>x.key===key);
    if(!L){ this.toast('这一关已经不在当前词书里'); return; }
    if(!Levels.unlocked(key)){ this.toast('这一关还没解锁'); return; }
    const words=L.words.map(w=>WORDS.filter(x=>x.word===w.word)[0]).filter(Boolean);
    if(!words.length){ this.toast('这一关的词都不在当前词书里了'); return; }
    this.startWordSession(words,false,{ keepOrder:true, levelKey:key });
  },
  showCard(){
    const total=session.queue.length;
    if(session.idx>=total){ this.finishStudy(); return; }
    const w=session.queue[session.idx];
    session.current=w; session.answered=false; session.flipped=false;

    document.getElementById('studyBar').style.width=(session.idx/total*100)+'%';
    document.getElementById('studyDone').textContent=session.idx;
    document.getElementById('studyTotal').textContent=total;
    document.getElementById('fcWord').textContent=w.word;
    document.getElementById('fcLetter').textContent=(w.word||'W').charAt(0).toUpperCase();
    document.getElementById('fcPhonetic').textContent=w.phonetic||'';
    document.getElementById('fcUnit').textContent=(w.unit||'').replace(UNIT_PREFIX+' ','');
    const kindEl=document.getElementById('fcKind');
    if(kindEl){
      const isNew=session.isReview?false:(session.newSet||[]).indexOf(w.word)>=0;
      kindEl.textContent=isNew?'新词':'复习';
      kindEl.className='wc-kind '+(isNew?'k-new':'k-rev');
    }
    const p=getProg(w.word);
    document.getElementById('fcStar').textContent=(p&&p.starred)?'★':'☆';

    const card=document.getElementById('wordCard');
    card.style.animation='none'; void card.offsetWidth; card.style.animation='';
    card.classList.remove('fly-left','fly-right','dragging','flipped');
    const inner=document.getElementById('wcInner');
    if(inner) inner.style.transform='';
    card.style.transform='';
    const old=card.querySelector('.chop'); if(old) old.remove();
    this.resetSwipe();

    const read=this.readMode();
    const askB=document.getElementById('askBlock');
    const readB=document.getElementById('readBlock');
    if(askB) askB.style.display=read?'none':'block';
    if(readB) readB.classList.toggle('show',read);
    const mb=document.getElementById('studyModeBtn');
    if(mb) mb.textContent=read?'认读':'闯关';
    const ab=document.getElementById('answerBlock');
    ab.classList.remove('show'); ab.innerHTML='';
    document.getElementById('studyFoot').innerHTML='';
    if(!read) this.renderOptions(w);
    this.renderPic(w);
    this.renderCardBack(w);
    this.speakCurrent();
    this.prefetch(session.idx+1);
  },
  // 认读模式：先自己回忆，再翻卡对照；认识/不认识直接走记忆曲线
  readMode(){ return state.settings.studyMode==='read'; },
  toggleStudyMode(){
    const next=this.readMode()?'quiz':'read';
    state.settings.studyMode=next; save();
    this.toast(next?'已切换到认读模式：先回忆，再翻卡':'已切换到闯关模式：选释义');
    if(session.current) this.showCard();
  },
  // 翻卡
  flipCard(){
    if(!session.current) return;
    const card=document.getElementById('wordCard');
    if(!card) return;
    const on=card.classList.toggle('flipped');
    session.flipped=on;
    if(on) speak(session.current.word);
  },
  // 认读模式下的自评
  readJudge(known){
    if(session.answered||!session.current) return;
    session.answered=true;
    const w=session.current;
    const card=document.getElementById('wordCard');
    if(card && !card.classList.contains('flipped')) this.flipCard();
    this.grade(w, !!known);
    this.showAnswer(w, !!known);
  },
  // 卡片背面：中文释义 + 例句 + 词根，和详情页同源
  renderCardBack(w){
    const box=document.getElementById('wcBack'); if(!box) return;
    const d=Dict.get(w.word);
    const sents=(d&&d.sentences)||[];
    const rels=(d&&d.rels)||[];
    const etym=(d&&d.etym)||'';
    const rootTxt=(rels.length && rels[0].words && rels[0].words.length)
      ? rels[0].pos+' '+rels[0].words.slice(0,4).map(x=>x.word).join(' / ')
      : '';
    const fill=()=>{
      const d2=Dict.get(w.word);
      const s2=(d2&&d2.sentences)||[];
      const r2=(d2&&d2.rels)||[];
      const e2=(d2&&d2.etym)||'';
      const rt=(r2.length && r2[0].words && r2[0].words.length)
        ? r2[0].pos+' '+r2[0].words.slice(0,4).map(x=>x.word).join(' / ')
        : '';
      const box2=document.getElementById('wcBack'); if(!box2) return;
      box2.innerHTML=
        '<div class="wcb-head"><b>'+escapeHtml(w.word)+'</b><span>'+escapeHtml(w.phonetic||'')+'</span>'+
          '<button class="wcb-speak" onclick="event.stopPropagation();speak(\''+escapeHtml(w.word)+'\')">🔊</button></div>'+
        '<div class="wcb-mean">'+escapeHtml(w.meaning||'')+'</div>'+
        (w.definition?'<div class="wcb-def">'+escapeHtml(w.definition)+'</div>':'')+
        (s2.length?'<div class="wcb-sent"><div class="en">'+highlightWord(s2[0].en,w.word)+'</div><div class="cn">'+escapeHtml(s2[0].cn)+'</div></div>':'')+
        ((rt||e2)?'<div class="wcb-root">📖 '+(rt||escapeHtml(e2))+'</div>':'')+
        '<div class="wcb-foot">点卡片翻回正面</div>';
    };
    fill();
    if(!sents.length) Dict.fetch(w.word, fill);
  },
  // 卡片配图：先看缓存，没有就静默去取
  renderPic(w){
    const box=document.getElementById('fcPic'); if(!box) return;
    const d=Dict.get(w.word);
    if(d && d.pic){
      box.innerHTML='<img src="'+escapeHtml(d.pic)+'" alt="" onerror="this.parentNode.innerHTML=\'\';this.parentNode.classList.remove(\'show\')">';
      box.classList.add('show');
    }else{
      box.innerHTML=''; box.classList.remove('show');
      Dict.fetch(w.word, rec=>{
        if(!rec||!rec.pic) return;
        if(!session.current || session.current.word!==w.word) return;
        box.innerHTML='<img src="'+escapeHtml(rec.pic)+'" alt="" onerror="this.parentNode.innerHTML=\'\';this.parentNode.classList.remove(\'show\')">';
        box.classList.add('show');
      });
    }
  },
  // 预取后面几张卡的图和例句，滑动时不卡
  prefetch(from){
    for(let i=from;i<Math.min(from+3,session.queue.length);i++){
      const w=session.queue[i]; if(w) Dict.fetch(w.word);
    }
  },
  renderOptions(w){
    const box=document.getElementById('studyOptions'); if(!box) return;
    const head=x=>String(x.meaning||x.definition||'').split('；')[0].trim();
    const correct=head(w);
    const pool=activeWords().filter(x=>x.word!==w.word);
    const ds=[];
    for(const x of shuffle(pool)){
      const c=head(x);
      if(c&&c!==correct&&ds.indexOf(c)<0) ds.push(c);
      if(ds.length>=3) break;
    }
    const answers=sample([correct].concat(ds)).filter(a=>a);
    box.innerHTML=answers.map((a,i)=>'<button class="opt" data-val="'+escapeHtml(a)+'" onclick="App.answer(this)">'+
      '<span class="opt-key">'+'ABCD'[i]+'</span><span>'+escapeHtml(a)+'</span></button>').join('');
  },
  answer(btn){
    if(session.answered||!session.current) return;
    session.answered=true;
    const w=session.current;
    const correct=String(w.meaning||'').split('；')[0].trim();
    const chosen=btn.dataset.val;
    const ok=chosen===correct;

    document.querySelectorAll('#studyOptions .opt').forEach(o=>{
      o.classList.add('disabled');
      if(o.dataset.val===correct) o.classList.add('correct');
      else if(o!==btn) o.classList.add('dim');
    });
    if(!ok) btn.classList.add('wrong');

    this.grade(w, ok);
    this.showAnswer(w, ok);
  },
  // 统一计分：闯关模式与认读模式共用一套记忆曲线与统计口径
  grade(w, ok){
    const p=ensureProg(w.word);
    const firstPass=session.doneSet.indexOf(w.word)<0;
    // 学习计数统一走 countLearning：新学 / 复习按首次学习日判定，同日不重复计
    if(firstPass) countLearning(w.word);
    else { p.seen++; p.last=Date.now(); }
    if(firstPass){
      session.doneSet.push(w.word); session.firstDone++;
    }
    if(ok){
      p.correct++; p.level=Math.min(7,(p.level||0)+1);
      p.streak=(p.streak||0)+1;
      if(p.streak>=2) p.wrong=0;
      p.due=Date.now()+INTERVALS[Math.min(p.level,INTERVALS.length-1)]*DAY;
      if(session.correctSet.indexOf(w.word)<0) session.correctSet.push(w.word);
      if(firstPass) session.correctFirst++;
      else{ const wi=session.wrongList.indexOf(w.word); if(wi>=0) session.wrongList.splice(wi,1); }
    }else{
      p.wrong=(p.wrong||0)+1; p.streak=0; p.level=0; p.due=Date.now()+10*60000;
      if(firstPass){
        session.wrong++;
        if(session.wrongList.indexOf(w.word)<0) session.wrongList.push(w.word);
        // 答错的词隔一张卡再考一次，当场巩固
        const at=Math.min(session.queue.length,session.idx+2);
        session.queue.splice(at,0,w);
      }else if(session.wrongList.indexOf(w.word)<0) session.wrongList.push(w.word);
    }
    const gain=ok?(firstPass?5:2):1;
    session.coins+=gain; state.coins=this.coins()+gain;
    session.retest=!firstPass;
    // 闯关模式：逐词记录本关掌握情况（一个词只要答对过就算掌握）
    if(session.levelKey) Levels.markResult(session.levelKey,w.word,ok);
    save(); saveSession(); this.updateChrome();
    if(ok) this.stamp();
  },
  stamp(){
    const card=document.getElementById('wordCard'); if(!card) return;
    const el=document.createElement('div');
    el.className='chop'; el.textContent='破';
    card.appendChild(el);
    setTimeout(()=>{
      el.style.transition='opacity .3s, transform .3s';
      el.style.opacity='0';
      setTimeout(()=>el.remove(),340);
    },820);
  },
  showAnswer(w, ok){
    const box=document.getElementById('answerBlock');
    const d=Dict.get(w.word);
    const sents=(d&&d.sentences)||[];
    const fill=()=>{
      const d2=Dict.get(w.word);
      const s2=(d2&&d2.sentences)||[];
      const sp=document.getElementById('ansSent');
      if(!sp) return;
      sp.innerHTML=s2.length
        ? '<div class="ans-sent"><div class="en">'+highlightWord(s2[0].en,w.word)+'</div><div class="cn">'+escapeHtml(s2[0].cn)+'</div></div>'
        : '';
    };
    box.innerHTML=
      '<div class="ans-verdict '+(ok?'ok':'no')+'">'+(ok?(session.retest?'✓ 记住了':'✓ 破！'):'✗ 再记一次')+'</div>'+
      '<div class="ans-card">'+
        '<div class="ans-word"><b>'+escapeHtml(w.word)+'</b>'+
          '<span>'+escapeHtml(w.phonetic||'')+'</span>'+
          (w.pos?'<span class="ans-pos">'+escapeHtml(w.pos)+'</span>':'')+'</div>'+
        '<div class="ans-mean">'+escapeHtml(w.meaning||'')+'</div>'+
        (w.definition?'<div class="ans-def">'+escapeHtml(w.definition)+'</div>':'')+
        '<div id="ansSent"></div>'+
        '<div class="ans-links"><button class="ans-more" onclick="Speak.open(\''+escapeHtml(w.word)+'\')">🎤 跟读练习</button>'+
        '<button class="ans-more" onclick="Detail.open(\''+escapeHtml(w.word)+'\')">查看完整词条 →</button></div>'+
      '</div>';
    box.classList.add('show');
    fill();
    if(!sents.length) Dict.fetch(w.word, fill);
    const last=session.idx+1>=session.queue.length;
    document.getElementById('studyFoot').innerHTML=
      '<button class="btn btn-primary" onclick="App.nextCard()">'+(last?'完成学习':'继续')+'</button>';
    try{ box.scrollIntoView({behavior:'smooth',block:'center'}); }catch(e){}
  },
  nextCard(){
    session.idx++;
    document.getElementById('studyBar').style.width=(session.idx/session.queue.length*100)+'%';
    document.getElementById('studyDone').textContent=Math.min(session.idx,session.queue.length);
    saveSession();
    if(session.idx>=session.queue.length){ this.finishStudy(); return; }
    this.showCard();
  },
  finishStudy(){
    clearSession();
    const n=session.firstDone||session.queue.length;
    const acc=n?Math.round(session.correctFirst/n*100):0;
    const cost=Date.now()-(session.startTs||Date.now());
    const mins=Math.max(1,Math.round(cost/60000));
    const t=getToday(); t.seconds=(t.seconds||0)+Math.round(cost/1000);
    document.getElementById('doneBadge').textContent = acc>=90?'🏆':acc>=70?'🎉':'💪';
    document.getElementById('doneTitle').textContent = acc>=90?'太强了，几乎全破':acc>=70?'这组学得不错':'继续加油，明天再来';
    document.getElementById('doneCount').textContent=session.correctSet.length;
    document.getElementById('doneAcc').textContent=acc+'%';
    document.getElementById('doneTime').textContent=mins+'′';
    document.getElementById('doneCoin').textContent=session.coins;
    document.getElementById('studyBar').style.width='100%';
    document.getElementById('studyDone').textContent=n;
    document.getElementById('doneWrap').classList.add('show');
    this.renderDoneWrong();
    if(session.levelKey) this.renderLevelDone(session.levelKey,Levels.accuracy(session.levelKey,(Levels.list().find(x=>x.key===session.levelKey)||{}).words||[]));
    else { const dl=document.getElementById('doneLevel'); if(dl){ dl.innerHTML=''; dl.classList.remove('show'); } const da=document.querySelector('#doneWrap .done-actions'); if(da) da.style.display=''; }
    save(); this.updateChrome();
    Tasks.check();
    StudyGroup.push();
    setTimeout(()=>Badge.check(),900);
  },
  // 结算面板里的错词复盘：这一组没答对的词可以直接再练
  renderDoneWrong(){
    const box=document.getElementById('doneReview'); if(!box) return;
    const names=(session.wrongList||[]);
    if(!names.length){ box.innerHTML=''; box.classList.remove('show'); return; }
    box.classList.add('show');
    const items=names.map(w=>{
      const full=activeWords().filter(x=>x.word===w)[0]||{word:w,meaning:''};
      return '<button class="drw-item" onclick="Detail.open(\''+escapeHtml(w)+'\')">'+escapeHtml(w)+
        '<span>'+escapeHtml(String(full.meaning||'').split('；')[0])+'</span></button>';
    }).join('');
    box.innerHTML='<div class="drw-head">🎯 这组有 '+names.length+' 个词没记住，点开就能复习</div>'+
      '<div class="drw-list">'+items+'</div>'+
      '<button class="btn btn-ghost btn-sm drw-retry" onclick="App.retryWrong()">🔁 只练这 '+names.length+' 个错词</button>';
  },
  retryWrong(){
    const names=(session.wrongList||[]).slice();
    if(!names.length){ this.toast('这组全部答对，没有错词'); return; }
    const list=activeWords().filter(w=>names.indexOf(w.word)>=0);
    if(!list.length){ this.toast('这些词已不在当前词书里'); return; }
    this.startWordSession(list,true);
  },
  /* ---------- 闯关结算 ---------- */
  renderLevelDone(key,acc){
    const box=document.getElementById('doneLevel'); if(!box) return;
    const stars=Levels.settle(key,acc);
    const no=Levels.noOf(key);
    const txt='★'.repeat(stars)+'☆'.repeat(3-stars);
    const passed=stars>=1;
    const next=Levels.nextKey(key);
    const nextOpen=next?Levels.unlocked(next):false;
    const weak=Levels.weakWords(key);
    const total=(Levels.list().find(x=>x.key===key)||{words:[]}).words.length;
    box.classList.add('show');
    box.innerHTML=
      '<div class="dl-head"><b>第 '+no+' 关</b><span>'+(passed?(stars>=3?'完美通关！':'通关成功'):'正确率不够，再打一次拿星')+'</span></div>'+
      '<div class="dl-stars'+(stars>=3?' gold':'')+'">'+txt+'</div>'+
      '<div class="dl-note">本关掌握 '+(total-weak.length)+'/'+total+' 词 · 正确率 '+acc+'% · 星级只升不降</div>'+
      (weak.length?'<div class="dl-weak">还有 '+weak.length+' 个词没答对：'+weak.slice(0,6).map(w=>escapeHtml(w.word)).join('、')+(weak.length>6?' 等':'')+'</div>':'')+
      '<div class="dl-acts">'+
        (weak.length?'<button class="btn btn-primary" onclick="App.retryLevelWrong()">只重打错词（'+weak.length+'）</button>':'')+
        (next&&nextOpen?'<button class="btn btn-primary" onclick="App.nextLevel()">下一关 ›</button>':'')+
        '<button class="btn btn-ghost" onclick="App.retryLevel()">重打本关</button>'+
        '<button class="btn btn-ghost" onclick="App.go(\'map\')">回到地图</button>'+
      '</div>';
    const da=document.querySelector('#doneWrap .done-actions');
    if(da) da.style.display='none';
  },
  // 只重打本关没答对的词，掌握率会跟着涨
  retryLevelWrong(){
    const key=session.levelKey; if(!key){ this.toast('这不是闯关模式'); return; }
    const L=Levels.list().find(x=>x.key===key);
    if(!L){ this.toast('这一关已经不在当前词书里'); return; }
    const det=(Levels.rec(key).detail)||{};
    const weak=L.words.filter(w=>det[w.word]!==true);
    if(!weak.length){ this.toast('这一关的词你全答对过了'); return; }
    const list=weak.map(w=>WORDS.filter(x=>x.word===w.word)[0]).filter(Boolean);
    if(!list.length){ this.toast('这些词已不在当前词书里'); return; }
    this.startWordSession(list,false,{ keepOrder:true, levelKey:key });
  },
  nextLevel(){
    const key=session.levelKey; if(!key) return;
    const next=Levels.nextKey(key);
    if(!next){ this.toast('这是最后一关，全部通关了！'); this.go('map'); return; }
    if(!Levels.unlocked(next)){ this.toast('下一关还没解锁，先把这一单元打完'); this.go('map'); return; }
    this.startLevel(next);
  },
  retryLevel(){
    const key=session.levelKey; if(!key) return;
    this.startLevel(key);
  },
  exitStudy(){
    const done=document.getElementById('doneWrap').classList.contains('show');
    if(session.idx>0 && !done){
      // 中途退出不再丢弃：进度存下来，首页可以「继续上次学习」
      saveSession();
      this.toast('已保存进度，首页可以继续这一组');
    }else if(!done){
      clearSession();
    }
    document.getElementById('doneWrap').classList.remove('show');
    this.go('home');
  },
  /* ---------- 学习会话续学 ---------- */
  resumeInfo(){
    const s=loadSession();
    if(!s) return null;
    const total=s.queue.length, done=Math.min(s.idx,total);
    return { total, done, left:Math.max(0,total-done), at:s.at, words:s.queue.slice(s.idx, s.idx+3).map(w=>w.word) };
  },
  resumeSession(){
    const s=loadSession();
    if(!s){ this.toast('没有可继续的学习进度'); return; }
    const queue=s.queue.map(x=>{
      const real=WORDS.filter(w=>w.word===x.word)[0];
      return real||x;
    });
    session={
      queue:queue, idx:s.idx,
      correctFirst:s.correctFirst||0, correctSet:s.correctSet||[], doneSet:s.doneSet||[],
      firstDone:s.firstDone||0, wrong:s.wrong||0, isReview:!!s.isReview,
      startTs:s.startTs||Date.now(), answered:false, coins:s.coins||0, wrongList:s.wrongList||[],
      newSet:s.newSet||[], levelKey:s.levelKey||''
    };
    document.getElementById('doneWrap').classList.remove('show');
    this.bindSwipe();
    this.go('study');
    this.showCard();
    this.toast('已继续上次的学习进度');
  },
  discardSession(){
    if(!confirm('放弃这一组未完成的学习，重新开始？')) return;
    clearSession();
    session={queue:[],idx:0,current:null};
    this.renderHome();
    this.renderWordResume();
    this.toast('已放弃本组进度');
  },
  renderResume(){
    const box=document.getElementById('resumeCard');
    if(!box) return;
    const info=this.resumeInfo();
    if(!info){ box.style.display='none'; box.innerHTML=''; return; }
    box.style.display='block';
    const pct=info.total?Math.round(info.done/info.total*100):0;
    const mins=Math.max(1,Math.round((Date.now()-info.at)/60000));
    box.innerHTML=
      '<div class="rs-main">'+
        '<div class="rs-head"><b>继续上次学习</b><span>'+info.done+' / '+info.total+' 词</span></div>'+
        '<div class="rs-bar"><i style="width:'+pct+'%"></i></div>'+
        '<div class="rs-meta">'+escapeHtml(info.words.join('、')||'')+' · '+mins+' 分钟前中断</div>'+
        '<div class="rs-btns">'+
          '<button class="btn btn-primary btn-sm" onclick="App.resumeSession()">▶ 继续学习</button>'+
          '<button class="btn btn-ghost btn-sm" onclick="App.discardSession()">放弃</button>'+
        '</div>'+
      '</div>';
  },
  /* ---------- 今日词表：今天到底要学哪些词 ---------- */
  todayPlan(){
    const goal=state.settings.dailyGoal||20;
    const remain=Math.max(0,goal-todayNewCount());
    const nw=newWords().slice(0,remain);
    const cap=this.reviewCap();
    const rvLeft=Math.max(0,cap-(getToday().review||0));
    const rv=cap>0 ? dueWords().slice(0,Math.min(rvLeft,30)) : [];
    return {nw:nw, rv:rv};
  },
  renderTodayList(){
    const card=document.getElementById('todayListCard');
    const nb=document.getElementById('tlNew'), rb=document.getElementById('tlRev');
    const note=document.getElementById('todayListNote');
    if(!card||!nb||!rb) return;
    const p=this.todayPlan();
    const item=w=>'<button class="tl-item" onclick="Detail.open(\''+escapeHtml(w.word)+'\')">'+
      '<b>'+escapeHtml(w.word)+'</b><span>'+escapeHtml(String(w.meaning||'').split('；')[0])+'</span></button>';
    nb.innerHTML=p.nw.length?p.nw.map(item).join(''):'<div class="tl-empty">今天的词都学完啦 🎉</div>';
    rb.innerHTML=p.rv.length?p.rv.map(item).join(''):'<div class="tl-empty">暂时没有需要复习的词</div>';
    if(note) note.textContent='新学 '+p.nw.length+' · 复习 '+p.rv.length;
  },
  toggleTodayList(){
    const card=document.getElementById('todayListCard');
    if(!card) return;
    const open=card.style.display==='none';
    card.style.display=open?'block':'none';
    if(open) this.renderTodayList();
    const btn=document.getElementById('planListBtn');
    if(btn) btn.textContent=open?'收起今日词表 ▴':'今日词表 ▾';
  },
  // 从词云首页进入今日词表
  openTodayList(){
    this.go('home');
    window.setTimeout(()=>{
      const card=document.getElementById('todayListCard');
      if(card && card.style.display==='none') this.toggleTodayList();
      const btn=document.getElementById('planListBtn');
      if(btn) btn.textContent='收起今日词表 ▴';
      if(card && card.scrollIntoView) card.scrollIntoView({behavior:'smooth',block:'start'});
    },240);
  },
  speakCurrent(){ if(session.current) speak(session.current.word); },
  currentWord(){ return session.current ? session.current.word : ''; },

  /* ---------- 手势滑动：右滑「认识」左滑「不认识」 ---------- */
  swipeBound: false,
  bindSwipe(){
    if(this.swipeBound) return;
    const card=document.getElementById('wordCard'); if(!card) return;
    this.swipeBound=true;
    // 点击卡片翻面（两种模式都可偷看释义）；拖拽后不触发
    card.addEventListener('click',(e)=>{
      if(e.target.closest('button')) return;
      if(this._swiped) { this._swiped=false; return; }
      this.flipCard();
    });
    let sx=0, sy=0, dx=0, active=false, pid=null;
    const TH=90;
    const setHint=(d)=>{
      const l=document.getElementById('swipeHintL'), r=document.getElementById('swipeHintR');
      if(l) l.style.opacity = d<-20 ? Math.min(1,(-d-20)/60) : 0;
      if(r) r.style.opacity = d>20 ? Math.min(1,(d-20)/60) : 0;
    };
    const start=(x,y,id)=>{
      if(session.answered || !session.current) return;
      active=true; sx=x; sy=y; dx=0; pid=id;
      card.classList.add('dragging');
    };
    const move=(x,y,ev)=>{
      if(!active) return;
      dx=x-sx;
      if(Math.abs(dx)<8 && Math.abs(y-sy)<8) return;
      if(ev && ev.cancelable) ev.preventDefault();
      const rot=dx/18;
      card.style.transform='translate('+dx+'px,'+(y-sy)*0.25+'px) rotate('+rot+'deg)';
      setHint(dx);
    };
    const end=()=>{
      if(!active) return;
      active=false;
      card.classList.remove('dragging');
      setHint(0);
      if(dx>TH){ this._swiped=true; this.swipeRight(); }
      else if(dx<-TH){ this._swiped=true; this.swipeLeft(); }
      else { card.style.transform=''; }
      dx=0;
    };
    card.addEventListener('touchstart',e=>{ const t=e.touches[0]; start(t.clientX,t.clientY,t.identifier); },{passive:true});
    card.addEventListener('touchmove',e=>{ const t=e.touches[0]; move(t.clientX,t.clientY,e); },{passive:false});
    card.addEventListener('touchend',end);
    card.addEventListener('touchcancel',()=>{ active=false; card.classList.remove('dragging'); card.style.transform=''; setHint(0); });
    card.addEventListener('mousedown',e=>{ if(e.target.closest('button')) return; start(e.clientX,e.clientY,'m'); });
    window.addEventListener('mousemove',e=>{ if(active && pid==='m') move(e.clientX,e.clientY,null); });
    window.addEventListener('mouseup',()=>{ if(active && pid==='m') end(); });
  },
  resetSwipe(){
    const l=document.getElementById('swipeHintL'), r=document.getElementById('swipeHintR');
    if(l) l.style.opacity=0;
    if(r) r.style.opacity=0;
  },
  // 右滑：认识，直接按答对处理
  swipeRight(){
    if(session.answered||!session.current) return;
    const card=document.getElementById('wordCard');
    if(this.readMode()){
      if(card){ card.classList.add('fly-right'); setTimeout(()=>card.classList.remove('fly-right'),260); }
      this.readJudge(true);
      return;
    }
    const btn=document.querySelector('#studyOptions .opt.correct') ||
      Array.from(document.querySelectorAll('#studyOptions .opt')).find(o=>o.dataset.val===String(session.current.meaning||'').split('；')[0].trim());
    if(card){ card.classList.add('fly-right'); setTimeout(()=>card.classList.remove('fly-right'),260); }
    if(btn) this.answer(btn);
  },
  // 左滑：不认识，直接看答案并按答错处理
  swipeLeft(){
    if(session.answered||!session.current) return;
    const card=document.getElementById('wordCard');
    if(this.readMode()){
      if(card){ card.classList.add('fly-left'); setTimeout(()=>card.classList.remove('fly-left'),260); }
      this.readJudge(false);
      return;
    }
    const w=session.current;
    const correct=String(w.meaning||'').split('；')[0].trim();
    const btn=Array.from(document.querySelectorAll('#studyOptions .opt')).find(o=>o.dataset.val!==correct);
    if(card){ card.classList.add('fly-left'); setTimeout(()=>card.classList.remove('fly-left'),260); }
    if(btn) this.answer(btn);
  },
  toggleStar(){
    if(!session.current) return;
    const p=ensureProg(session.current.word); p.starred=!p.starred; save();
    document.getElementById('fcStar').textContent=p.starred?'★':'☆';
    this.toast(p.starred?'已加入收藏 ⭐':'已取消收藏');
  },
  // 蓝色卡片上的「破」：直接从词库移除，可撤销
  breakCurrent(){
    const w=session.current; if(!w) return;
    const word=w.word;
    const idx=session.idx;
    breakWord(word);
    // 从当前队列里也移除，卡片自然前进
    session.queue=session.queue.filter(x=>x.word!==word);
    if(idx>=session.queue.length) session.idx=0;
    else session.idx=idx;
    session.total=session.queue.length;
    if(session.queue.length){ this.showCard(); }
    else{ document.getElementById('doneWrap').classList.add('show'); }
  },

  /* ---------- 复习 ---------- */
  renderReview(){
    const due=dueWords();
    const now=Date.now();
    const soon=activeWords().filter(w=>{const p=getProg(w);return p&&p.due>now&&p.due<=now+DAY&&!isMastered(w);});
    const mastered=activeWords().filter(w=>isMastered(w)).length;
    let c=0,w2=0;
    Object.keys(state.prog).forEach(k=>{const p=state.prog[k]; c+=p.correct||0; w2+=p.wrong||0;});
    document.getElementById('reviewDue').textContent=due.length;
    document.getElementById('reviewSoon').textContent=soon.length;
    document.getElementById('reviewMastered').textContent=mastered;
    document.getElementById('reviewRate').textContent=(c+w2?Math.round(c/(c+w2)*100):0)+'%';
    // 复习额度条：让「复习上限」看得见
    const qbox=document.getElementById('reviewQuota');
    if(qbox){
      const cap=this.reviewCap();
      const used=getToday().review||0;
      if(cap===0){
        qbox.innerHTML='<span class="rq-note">🔓 每日复习上限已关闭，随时可以复习到期词</span>';
      }else{
        const pct=Math.min(100,Math.round(used/cap*100));
        const left=Math.max(0,cap-used);
        qbox.innerHTML='<div class="rq-top"><b>今日复习额度</b><span>'+used+' / '+cap+' 词</span></div>'+
          '<div class="rq-bar"><i style="width:'+pct+'%"></i></div>'+
          '<div class="rq-note">'+(left>0?('今天还能复习 <b>'+left+'</b> 个词'):'今日额度已用完，明天继续 🔒')+'</div>';
      }
    }
    const counts=new Array(8).fill(0);
    activeWords().forEach(w=>{const p=getProg(w); if(p&&p.seen) counts[Math.min(7,p.level)]++;});
    const max=Math.max(1,...counts);
    document.getElementById('levelBars').innerHTML=LEVEL_NAMES.map((nm,i)=>
      '<div class="level-row"><span class="lname">'+nm+'</span><div class="lbar"><div style="width:'+(counts[i]/max*100)+'%"></div></div><span class="lnum">'+counts[i]+'</span></div>').join('');
    document.getElementById('tomorrowList').innerHTML=soon.length
      ? soon.slice(0,30).map(w=>'<span class="mini-chip"><b>'+escapeHtml(w.word)+'</b> '+escapeHtml(String(w.meaning).split('；')[0])+'</span>').join('')
      : '<span class="muted">明天暂时没有到期的词</span>';
    Forecast.render();
  },
  startReview(){ this.startStudy(true); },

  /* ---------- 词书 ---------- */
  renderShelf(){
    const aw=activeWords();
    const mastered=aw.filter(w=>isMastered(w)).length;
    const pct=aw.length?Math.round(mastered/aw.length*100):0;
    const meta=document.getElementById('shelfMeta');
    if(meta) meta.textContent=visibleWords().length+' 词 · '+UNIT_NAMES.length+' 个单元';
    const bar=document.getElementById('shelfBar'); if(bar) bar.style.width=pct+'%';
    const p1=document.getElementById('shelfPct'); if(p1) p1.textContent='已掌握 '+pct+'%';
    const p2=document.getElementById('shelfLeft'); if(p2) p2.textContent='剩余 '+(aw.length-mastered)+' 词';
    const box=document.getElementById('unitList');
    if(box){
      box.innerHTML=UNIT_NAMES.map((u,i)=>{
        const list=visibleWords().filter(w=>w.unit===u);
        const m=list.filter(w=>isMastered(w)).length;
        const on=state.settings.units.indexOf(u)>=0;
        const up=list.length?Math.round(m/list.length*100):0;
        const open=this.openUnit===u;
        return '<div class="unit-row'+(on?'':' off')+(open?' open':'')+'">'+
          '<div class="unit-head" onclick="App.openUnitList(\''+escapeHtml(u)+'\')">'+
            '<div class="unit-badge">U'+(i+1)+'</div>'+
            '<div class="unit-main">'+
              '<div class="unit-name">'+escapeHtml(u)+'</div>'+
              '<div class="unit-sub">'+list.length+' 词 · 已掌握 '+m+' · 点开看全部单词</div>'+
              '<div class="unit-prog"><div style="width:'+up+'%"></div></div>'+
            '</div>'+
            '<span class="unit-chev" onclick="event.stopPropagation();App.toggleUnit(\''+escapeHtml(u)+'\')">'+(open?'▾':'▸')+'</span>'+
            '<div class="switch'+(on?' on':'')+'" onclick="event.stopPropagation();App.setUnit(\''+escapeHtml(u)+'\','+(!on)+')"></div>'+
          '</div>'+
          (open
            ? '<div class="unit-body">'+
                '<div class="unit-chips">'+
                  list.map(w=>{
                    const p=getProg(w);
                    const st=isMastered(w)?'mastered':(p&&p.seen>0?'learning':'new');
                    return '<button class="u-chip '+st+'" onclick="Detail.open(\''+escapeHtml(w.word)+'\')">'+escapeHtml(w.word)+'</button>';
                  }).join('')+
                '</div>'+
                '<div class="unit-actions">'+
                  '<button class="btn btn-ghost btn-sm" onclick="App.studyUnit(\''+escapeHtml(u)+'\')">只学这个单元</button>'+
                  '<button class="btn btn-ghost btn-sm" onclick="App.quizUnit(\''+escapeHtml(u)+'\')">测这个单元</button>'+
                '</div>'+
              '</div>'
            : '')+
        '</div>';
      }).join('');
    }
    const mc=document.getElementById('shelfMyCount');
    if(mc) mc.textContent=((typeof MyVocab!=='undefined'&&MyVocab.words)?MyVocab.words.length:0)+' 词';
  },
  /* ---------- 词书：整本书 / 每个单元的词表页 ---------- */
  unitKey: '',
  unitFilter: 'all',
  unitQuery: '',
  unitBaseList(){
    const key=this.unitKey||'ALL';
    return key==='ALL' ? visibleWords() : visibleWords().filter(w=>w.unit===key);
  },
  unitList(){
    const q=String(this.unitQuery||'').toLowerCase().trim();
    const f=this.unitFilter||'all';
    return this.unitBaseList().filter(w=>{
      const p=getProg(w);
      if(f==='new' && p && p.seen>0) return false;
      if(f==='learning' && (!p || !p.seen || isMastered(w))) return false;
      if(f==='mastered' && !isMastered(w)) return false;
      if(f==='starred' && !(p&&p.starred)) return false;
      if(q){
        const hay=(w.word+' '+(w.phonetic||'')+' '+(w.meaning||'')).toLowerCase();
        if(hay.indexOf(q)<0) return false;
      }
      return true;
    });
  },
  setUnitFilter(f){
    this.unitFilter=f; this.renderUnitList();
  },
  setUnitQuery(q){
    this.unitQuery=q;
    const c=document.getElementById('unitSearchClear'); if(c) c.classList.toggle('show',!!q);
    this.renderUnitList();
  },
  clearUnitQuery(){
    this.unitQuery='';
    const el=document.getElementById('unitSearch'); if(el) el.value='';
    const c=document.getElementById('unitSearchClear'); if(c) c.classList.remove('show');
    this.renderUnitList();
  },
  openUnitList(key){
    const k=key||'ALL';
    this.unitKey=k;
    this.go('unit');
  },
  restoreWord(word){ restoreWord(word); },
  breakIt(word){ breakWord(word); },
  unitBack(){
    if(this.unitKey && this.unitKey!=='ALL') this.openUnitList('ALL');
    else this.go('shelf');
  },
  toggleSimplify(){
    state.settings.simplify=!state.settings.simplify;
    save(); this.renderUnitList();
    this.toast(state.settings.simplify?'已全部展开简化释义':'已全部收起释义');
  },
  // 单个单词独立展开/收起简化释义；顶部开关仍可一键全部展开
  meanOpen:{},
  uwMeanHtml(w){
    const word=w.word;
    const show=!!state.settings.simplify || !!this.meanOpen[word];
    if(!show){
      return '<button type="button" class="uw-hidden" onclick="App.toggleWordMean(\''+escapeHtml(word)+'\')">点这里看简化释义</button>';
    }
    const full=String(w.meaning||'');
    const first=full.split(/[；;]/)[0].trim()||full;
    const collapse=state.settings.simplify?'':'<button type="button" class="uw-collapse" onclick="App.toggleWordMean(\''+escapeHtml(word)+'\')">收起</button>';
    return '<div class="uw-mean">'+escapeHtml(first)+'</div>'+collapse;
  },
  toggleWordMean(word){
    this.meanOpen[word]=!this.meanOpen[word];
    const card=Array.from(document.querySelectorAll('#unitWordGrid .uw-card')).find(c=>c.dataset.word===word);
    const w=visibleWords().find(x=>x.word===word);
    if(card&&w){
      const mid=card.querySelector('.uw-mid');
      if(mid) mid.innerHTML=this.uwMeanHtml(w);
    }
  },
  unitStar(word){
    const p=ensureProg(word); p.starred=!p.starred; save();
    const b=document.querySelector('#unitWordGrid .uw-card[data-word="'+CSS.escape(word)+'"] .uw-star');
    if(b){ b.textContent=p.starred?'★':'☆'; b.classList.toggle('on',!!p.starred); }
    this.toast(p.starred?'已收藏到生词本 ⭐':'已从生词本取消');
  },
  // 词表页：每个单词独立控制简化释义（取第一个义项）
  renderUnitList(){
    const box=document.getElementById('unitWordGrid'); if(!box) return;
    const key=this.unitKey||'ALL';
    const base=this.unitBaseList();
    const list=this.unitList();
    const title=document.getElementById('unitListTitle');
    const sub=document.getElementById('unitListSub');
    if(title) title.textContent=key==='ALL'?'读写教程2':String(key).replace(UNIT_PREFIX+' ','');
    if(sub) sub.textContent='筛选后 '+list.length+' 词 · 共 '+base.length+' 词';
    const cnt=document.getElementById('unitListCount'); if(cnt) cnt.textContent=list.length+' 词';
    const sw=document.getElementById('ulSimplifySwitch'); if(sw) sw.classList.toggle('on',!!state.settings.simplify);
    const fc={all:base.length,new:0,learning:0,mastered:0,starred:0};
    base.forEach(w=>{
      const p=getProg(w);
      if(!p||!p.seen) fc.new++;
      if(p&&p.seen&&!isMastered(w)) fc.learning++;
      if(isMastered(w)) fc.mastered++;
      if(p&&p.starred) fc.starred++;
    });
    Object.keys(fc).forEach(k=>{const el=document.getElementById('uf'+k.charAt(0).toUpperCase()+k.slice(1));if(el)el.textContent=fc[k];});
    document.querySelectorAll('#unitFilters .seg').forEach(t=>t.classList.toggle('on',t.dataset.filter===this.unitFilter));
    const clear=document.getElementById('unitSearchClear'); if(clear) clear.classList.toggle('show',!!this.unitQuery);
    if(!list.length){
      box.innerHTML='<div class="ul-empty"><div class="ue-emoji">🔎</div><b>没有符合条件的单词</b><span>换个筛选条件或搜索词试试</span></div>';
      return;
    }

    box.innerHTML=list.map(w=>{
      const d=Dict.get(w.word);
      const pic=d&&d.pic;
      const p=getProg(w);
      // 左侧一竖列单词（带小图 / 音标），中间简化中文释义，最右收藏·破·详
      return '<article class="uw-card" data-word="'+escapeHtml(w.word)+'">'+
        '<div class="uw-left" onclick="Detail.open(\''+escapeHtml(w.word)+'\')" title="点单词看完整词条">'+
          '<div class="uw-thumb">'+
            (pic?'<img src="'+escapeHtml(pic)+'" alt="" loading="lazy" onerror="this.style.display=\'none\'">':'')+
            '<span class="uw-letter">'+escapeHtml((w.word||'W').charAt(0).toUpperCase())+'</span>'+
          '</div>'+
          '<div class="uw-leftinfo">'+
            '<div class="uw-row"><b class="uw-word">'+escapeHtml(w.word)+'</b>'+
              '<button class="uw-speak" onclick="event.stopPropagation();speak(\''+escapeHtml(w.word)+'\')" aria-label="发音">🔊</button></div>'+
            '<div class="uw-phon">'+escapeHtml(w.phonetic||'')+'</div>'+
          '</div>'+
        '</div>'+
        '<div class="uw-mid">'+this.uwMeanHtml(w)+'</div>'+
        '<div class="uw-acts">'+
          '<button class="uw-act uw-star'+(p&&p.starred?' on':'')+'" onclick="App.unitStar(\''+escapeHtml(w.word)+'\')">'+(p&&p.starred?'★':'☆')+'<small>收藏</small></button>'+
          '<button class="uw-act uw-break" onclick="breakWord(\''+escapeHtml(w.word)+'\')">破</button>'+
          '<button class="uw-act uw-detail" onclick="Detail.open(\''+escapeHtml(w.word)+'\')">详</button>'+
        '</div>'+
      '</article>';
    }).join('');
    // 静默补齐缺失配图：所有入口共用同一份 Dict 缓存
    list.forEach(w=>{ if(!(Dict.get(w.word)||{}).pic) Dict.fetch(w.word, ()=>{}); });
  },
  studyUnitList(){
    const list=this.unitList().filter(w=>state.settings.units.includes(w.unit));
    if(!list.length){ this.toast('这一组没有可学的词'); return; }
    const due=shuffle(list.filter(w=>{const p=getProg(w);return p&&p.seen>0&&p.due<=Date.now()&&!isMastered(w);})).slice(0,10);
    const nw=shuffle(list.filter(w=>!getProg(w))).slice(0,Math.max(5,state.settings.dailyGoal-due.length));
    const queue=shuffle(due.concat(nw));
    if(!queue.length){ this.toast('这一组的词都学过了'); return; }
    this.startQueue(queue);
  },
  startQueue(queue){
    session={queue:queue, idx:0, correct:0, wrong:0, isReview:false, startTs:Date.now(), answered:false, coins:0};
    document.getElementById('doneWrap').classList.remove('show');
    this.bindSwipe(); this.go('study'); this.showCard();
  },
  openUnit: '',
  toggleUnit(u){
    this.openUnit = this.openUnit===u ? '' : u;
    this.renderShelf();
  },
  // 只学某个单元：临时把学习范围收窄到这个单元
  studyUnit(u){
    const list=visibleWords().filter(w=>w.unit===u);
    if(!list.length){ this.toast('这个单元没有单词'); return; }
    const due=shuffle(list.filter(w=>{const p=getProg(w);return p&&p.seen>0&&p.due<=Date.now()&&!isMastered(w);})).slice(0,10);
    const nw=shuffle(list.filter(w=>!getProg(w))).slice(0,Math.max(5,state.settings.dailyGoal-due.length));
    const queue=shuffle(due.concat(nw));
    if(!queue.length){ this.toast('这个单元的词都学过了'); return; }
    session={queue:queue, idx:0, correct:0, wrong:0, isReview:false, startTs:Date.now(), answered:false, coins:0};
    document.getElementById('doneWrap').classList.remove('show');
    this.bindSwipe();
    this.go('study');
    this.showCard();
  },
  quizUnit(u){
    const list=visibleWords().filter(w=>w.unit===u);
    if(list.length<4){ this.toast('这个单元单词不足 4 个'); return; }
    this.go('quiz');
    this.startQuiz('en2cn', sample(list, Math.min(10,list.length)));
  },

  /* ---------- 我的 ---------- */
  renderProfile(){
    const aw=activeWords();
    const days=Object.values(state.history).filter(h=>(h.learned||0)>0||(h.quiz||0)>0).length;
    const streak=this.calcStreak();
    let week=0; const now=new Date();
    for(let i=0;i<7;i++){const d=new Date(now.getTime()-i*DAY);const h=state.history[todayStr(d)];if(h)week+=(h.learned||0)+(h.quiz||0);}
    let pc=0,pw=0;
    Object.keys(state.prog).forEach(k=>{const p=state.prog[k];pc+=p.correct||0;pw+=p.wrong||0;});
    const rate=(pc+pw)?Math.round(pc/(pc+pw)*100):0;
    document.getElementById('statDays').textContent=days;
    document.getElementById('statStreak').textContent=streak;
    document.getElementById('statMastered').textContent=aw.filter(w=>isMastered(w)).length;
    document.getElementById('statRate').textContent=rate+'%';
    document.getElementById('statWeek').textContent='本周 '+week+' 次';
    const sub=document.getElementById('profileSub');
    if(sub) sub.textContent=getToday().learned>0?('今天已学 '+getToday().learned+' 词，继续保持'):'今天还没开始学习';
    const ms=document.getElementById('miSync');
    if(ms) ms.textContent=Sync.logged?('已连接 · 自动同步'):'未登录 · 点击登录开启';
    const got=Badge.unlocked().length;
    const mb=document.getElementById('miBadge');    if(mb){
      const ready=Badge.claimable().length;
      mb.textContent = ready ? ('🎁 '+ready+' 个成就可以领取') : ('已解锁 '+got+' / '+BADGE_LIST.length);
    }
    const mf=document.getElementById('miFav');
    if(mf){
      const fn=this.favWords().length;
      mf.textContent = fn ? ('收藏了 '+fn+' 个词，可专练') : '收藏的词集中复习';
    }
    const bc=document.getElementById('badgeCoins'); if(bc) bc.textContent=this.coins();
    const bh=document.getElementById('badgeHead'); if(bh) bh.textContent='已解锁 '+got+' / '+BADGE_LIST.length;
    const bb=document.getElementById('badgeBar'); if(bb) bb.style.strokeDashoffset=326.7*(1-got/BADGE_LIST.length);
    this.renderHeatmap();
    this.updateChrome();
  },
  renderStats(){ this.renderProfile(); },
  renderHeatmap(){
    const box=document.getElementById('heatmap'); if(!box) return;
    const end=new Date(); end.setHours(0,0,0,0);
    const start=new Date(end.getTime()-83*DAY);
    start.setTime(start.getTime()-start.getDay()*DAY);
    let html='';
    const cur=new Date(start);
    while(cur<=end){
      html+='<div class="heat-col">';
      for(let i=0;i<7;i++){
        const k=todayStr(cur);
        const h=state.history[k];
        const n=h?((h.learned||0)+(h.quiz||0)):0;
        const lv=n===0?0:n<5?1:n<10?2:n<20?3:4;
        html+='<div class="heat-cell l'+lv+'" title="'+k+'：'+n+' 次学习"></div>';
        cur.setTime(cur.getTime()+DAY);
      }
      html+='</div>';
    }
    box.innerHTML=html;
  },

  /* ---------- 单词本 ---------- */
  getSearchHistory(){ try{ return JSON.parse(localStorage.getItem('shucizhan_search_history')||'[]')||[]; }catch(e){ return []; } },
  onSearch(v){
    clearTimeout(this._shT);
    const k=String(v||'').trim();
    if(k.length>=2){
      this._shT=setTimeout(()=>{
        const h=this.getSearchHistory();
        const next=[k].concat(h.filter(x=>x!==k)).slice(0,8);
        try{ localStorage.setItem('shucizhan_search_history',JSON.stringify(next)); }catch(e){}
        const sh=document.getElementById('searchHistory'); if(sh) this.renderBook();
      },700);
    }
    this.renderBook();
  },
  setSearch(k){ const el=document.getElementById('searchInput'); if(el){ el.value=k; this.renderBook(); } },
  clearSearchHistory(){ try{ localStorage.removeItem('shucizhan_search_history'); }catch(e){} this.renderBook(); },
  renderBook(){
    const kw=(document.getElementById('searchInput').value||'').toLowerCase().trim();
    const filter=document.getElementById('bookFilter').value;
    const unit=document.getElementById('bookUnit').value;
    let list=visibleWords().filter(w=>{
      if(unit!=='all'&&w.unit!==unit)return false;
      if(kw && !(w.word.toLowerCase().includes(kw)||String(w.meaning).toLowerCase().includes(kw)||String(w.definition||'').toLowerCase().includes(kw)))return false;
      const p=getProg(w.word);
      if(filter==='starred')return p&&p.starred;
      if(filter==='mastered')return isMastered(w.word);
      if(filter==='learning')return p&&p.seen>0&&!isMastered(w.word);
      if(filter==='new')return !p;
      return true;
    });
    document.getElementById('bookCount').textContent='共 '+list.length+' 词';
    const pages=Math.max(1,Math.ceil(list.length/bookPageSize));
    if(bookPage>=pages)bookPage=pages-1;
    const slice=list.slice(bookPage*bookPageSize,(bookPage+1)*bookPageSize);
    bookVisible=list; bookPageSlice=slice;
    document.getElementById('wordList').innerHTML=slice.length?slice.map(w=>{
      const p=getProg(w.word);
      let status='new',stxt='未学习';
      if(p&&p.seen>0){ if(isMastered(w.word)){status='mastered';stxt='已掌握';}else{status='learning';stxt='学习中';} }
      const key=escapeHtml(w.word);
      const batch=bookBatch
        ? '<span class="wi-check'+(bookSelected.has(w.word)?' on':'')+'" onclick="event.stopPropagation();App.batchPick(\''+key+'\')">'+(bookSelected.has(w.word)?'✓':'')+'</span>'
        : '<span class="wi-star '+(p&&p.starred?'on':'')+'" onclick="event.stopPropagation();App.starWord(\''+key+'\')">'+(p&&p.starred?'★':'☆')+'</span>';
      return '<div class="word-item'+(bookBatch?' batching':'')+'" onclick="'+(bookBatch?'App.batchPick(\''+key+'\')':'Detail.open(\''+key+'\')')+'">'+
        batch+
        '<div class="wi-main"><div class="wi-word">'+escapeHtml(w.word)+'<span class="wi-phonetic">'+escapeHtml(w.phonetic||'')+'</span></div><div class="wi-meaning">'+escapeHtml(w.meaning||'')+'</div></div>'+
        '<span class="wi-unit">'+escapeHtml(String(w.unit||'').replace(/^读写教程2 Unit /,'U'))+'</span><span class="wi-status '+status+'">'+stxt+'</span>'+
        '<span class="wi-speak" onclick="event.stopPropagation();speak(\''+key+'\')">🔊</span>'+
      '</div>';
    }).join(''):'<div class="card" style="text-align:center;color:var(--muted)">没有找到符合条件的单词</div>';
    const bm=document.getElementById('bookManageBtn');
    if(bm){ bm.textContent=bookBatch?'退出批量':'批量管理'; bm.classList.toggle('active',bookBatch); }
    const bar=document.getElementById('batchBar');
    if(bar) bar.style.display=bookBatch?'flex':'none';
    if(bookBatch){ const bc=document.getElementById('batchCount'); if(bc) bc.textContent='已选 '+bookSelected.size+' 词'; }
    let pg='';
    pg+='<button '+(bookPage===0?'disabled':'')+' onclick="App.bookGo('+(bookPage-1)+')">←</button>';
    for(let i=0;i<pages;i++){
      if(pages>9 && i>1 && i<pages-2 && Math.abs(i-bookPage)>1){ if(i===2||i===pages-3)pg+='<button disabled>…</button>'; continue; }
      pg+='<button class="'+(i===bookPage?'active':'')+'" onclick="App.bookGo('+i+')">'+(i+1)+'</button>';
    }
    pg+='<button '+(bookPage===pages-1?'disabled':'')+' onclick="App.bookGo('+(bookPage+1)+')">→</button>';
    document.getElementById('pagination').innerHTML=pg;
    const sh=document.getElementById('searchHistory');
    if(sh){
      const hist=this.getSearchHistory();
      sh.style.display=(!kw && hist.length)?'flex':'none';
      if(hist.length) sh.innerHTML='<span>最近搜过</span>'+hist.map(k=>'<button data-k="'+escapeHtml(k)+'" onclick="App.setSearch(this.dataset.k)">'+escapeHtml(k)+'</button>').join('')+
        '<button class="sh-clear" onclick="App.clearSearchHistory()">清除</button>';
    }
  },
  bookGo(p){ bookPage=p; this.renderBook(); window.scrollTo({top:0,behavior:'smooth'}); },
  starWord(w){ const p=ensureProg(w); p.starred=!p.starred; save(); this.renderBook(); },

  /* ---------- 生词本 ---------- */
  favWords(){
    return visibleWords().filter(w=>{ const p=getProg(w); return p && p.starred; });
  },
  setFavTab(t){ this.favTab=t; this.renderFav(); },
  renderFav(){
    const box=document.getElementById('favList'); if(!box) return;
    const all=this.favWords();
    const tab=this.favTab||'all';
    const list=all.filter(w=>{
      if(tab==='mastered') return isMastered(w.word);
      if(tab==='learning') return !isMastered(w.word);
      return true;
    });
    const mastered=all.filter(w=>isMastered(w.word)).length;
    const c=document.getElementById('favCount'); if(c) c.textContent=all.length;
    const sub=document.getElementById('favSub');
    if(sub) sub.textContent = all.length
      ? ('已掌握 '+mastered+' 词 · 未掌握 '+(all.length-mastered)+' 词')
      : '在词表或学习卡上点 ☆ 收藏，词就会出现在这里';
    const a=document.getElementById('ftAll'); if(a) a.textContent=all.length;
    const l=document.getElementById('ftLearning'); if(l) l.textContent=all.length-mastered;
    const m=document.getElementById('ftMastered'); if(m) m.textContent=mastered;
    const btn=document.getElementById('favStudyBtn');
    if(btn){ btn.style.display=all.length?'':'none'; }
    document.querySelectorAll('#favTabs .seg').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));

    if(!all.length){
      box.innerHTML='<div class="fav-empty"><div class="fe-ico">⭐</div><b>生词本还是空的</b>'+
        '<p class="muted">在单词本或学习卡上点 ☆ 就能收藏，收藏的词会集中在这里，方便随时专练。</p>'+
        '<button class="btn btn-primary btn-sm" onclick="App.go(\'book\')">去单词本看看</button></div>';
      return;
    }
    if(!list.length){
      box.innerHTML='<div class="fav-empty"><div class="fe-ico">🎉</div><b>这一组已经全部掌握</b><p class="muted">换个分组看看，或者去复习其他词。</p></div>';
      return;
    }
    box.innerHTML=list.map(w=>{
      const p=getProg(w.word);
      const done=isMastered(w.word);
      const key=escapeHtml(w.word);
      const mean=escapeHtml(String(w.meaning||'').split('；')[0]);
      return '<div class="fav-item" onclick="Detail.open(\''+key+'\')">'+
        '<div class="fi-main"><div class="fi-word">'+escapeHtml(w.word)+
          '<span class="fi-phon">'+escapeHtml(w.phonetic||'')+'</span></div>'+
          '<div class="fi-mean">'+mean+'</div>'+
          '<div class="fi-meta"><span class="fi-unit">'+escapeHtml(String(w.unit||'').replace(/^读写教程2 Unit /,'U'))+'</span>'+
          '<span class="fi-status '+(done?'done':'')+'">'+(done?'已掌握':(p&&p.seen>0?'学习中':'未学习'))+'</span>'+
          (p&&p.wrong?'<span class="fi-wrong">错 '+(p.wrong||0)+' 次</span>':'')+'</div></div>'+
        '<div class="fi-acts">'+
          '<button class="fi-speak" onclick="event.stopPropagation();speak(\''+key+'\')">🔊</button>'+
          '<button class="fi-star on" onclick="event.stopPropagation();App.unstarFav(\''+key+'\')">★</button>'+
        '</div></div>';
    }).join('');
  },
  unstarFav(w){
    const p=ensureProg(w); p.starred=false; save();
    this.toast('已从生词本移除');
    this.renderFav();
    if(document.getElementById('page-book').classList.contains('active')) this.renderBook();
  },
  // 只练收藏的词
  studyFav(){
    const list=this.favWords();
    if(!list.length){ this.toast('生词本还是空的，先收藏几个词吧'); return; }
    this.startWordSession(list,true);
  },

  /* ---------- 单词本批量操作 ---------- */
  toggleBatch(){ bookBatch=!bookBatch; if(!bookBatch) bookSelected.clear(); this.renderBook(); },
  batchPick(w){
    if(bookSelected.has(w)) bookSelected.delete(w); else bookSelected.add(w);
    this.renderBook();
  },
  batchSelectPage(){
    const all=bookPageSlice.every(w=>bookSelected.has(w.word));
    bookPageSlice.forEach(w=>{ if(all) bookSelected.delete(w.word); else bookSelected.add(w.word); });
    this.renderBook();
  },
  batchClear(){ bookSelected.clear(); this.renderBook(); },
  batchStar(on){
    if(!bookSelected.size){ this.toast('先选几个单词'); return; }
    let n=0;
    bookSelected.forEach(w=>{ const p=ensureProg(w); if(p.starred!==on){ p.starred=on; n++; } });
    save(); this.renderBook(); this.toast((on?'已收藏 ':'已取消收藏 ')+n+' 词');
  },
  batchChop(){
    if(!bookSelected.size){ this.toast('先选几个单词'); return; }
    let n=0;
    bookSelected.forEach(w=>{
      const p=ensureProg(w);
      if(p.level>=7) return;
      countLearning(w);
      p.level=7; p.due=Date.now()+INTERVALS[7]*DAY;
      n++;
    });
    state.coins=(state.coins||0)+n*3;
    state.stats.chopCount=(state.stats.chopCount||0)+n;
    save(); this.updateChrome(); this.renderBook();
    this.toast('破了 '+n+' 词 · 🪙 +'+(n*3));
    Badge.check();
  },
  batchQuiz(){
    if(!bookSelected.size){ this.toast('先选几个单词'); return; }
    const list=visibleWords().filter(w=>bookSelected.has(w.word));
    if(list.length<4){ this.toast('至少选 4 个单词'); return; }
    this.startQuiz('en2cn',list);
  },
  exportCsv(list,label){
    if(!list || !list.length){ this.toast('没有可导出的单词'); return; }
    const cell=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
    const rows=[['Word','Meaning','Phonetic','Unit','Status','Starred'].map(cell).join(',')];
    list.forEach(w=>{
      const p=getProg(w);
      const status=!p?'未学习':(p.level>=7?'已掌握':'学习中');
      rows.push([w.word,w.meaning,w.phonetic,w.unit,status,p&&p.starred?'★':''].map(cell).join(','));
    });
    const blob=new Blob(['\ufeff'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
    a.download='书词破单词表_'+(label||todayStr())+'.csv'; a.click();
    this.toast('已导出 '+list.length+' 词，可直接导入 Anki');
  },
  batchExport(){
    const list=visibleWords().filter(w=>bookSelected.has(w.word));
    this.exportCsv(list,'已选'+list.length+'词');
  },

  /* ---------- 统计 ---------- */
  // 某天算「打卡」：有学习记录，或用补签卡补过
  hasLearned(d){
    const h=state.history[d];
    if(h&&((h.learned||0)>0||(h.quiz||0)>0)) return true;
    return this.isMakeup(d);
  },
  makeupDates(){ return Array.isArray(state.makeup)?state.makeup:[]; },
  isMakeup(d){ return this.makeupDates().indexOf(d)>=0; },
  makeupCards(){ return (state.cards&&state.cards.makeup)||0; },
  // 当前连续段之前断掉的那天（补签只能补这一天）
  breakDay(){
    const d=new Date();
    if(!this.hasLearned(todayStr(d))) d.setTime(d.getTime()-DAY);
    let guard=0;
    while(this.hasLearned(todayStr(d)) && guard++<400) d.setTime(d.getTime()-DAY);
    const bd=todayStr(d);
    return bd<todayStr() ? bd : '';
  },
  // 用补签卡把断掉的那天补回来
  useMakeup(dateStr){
    if(!dateStr) { this.toast('没有可补签的日子'); return false; }
    if(this.hasLearned(dateStr)){ this.toast('这一天已经有学习记录了'); return false; }
    if(this.makeupCards()<=0){ this.toast('没有补签卡，去商城兑换一张'); return false; }
    if(dateStr!==this.breakDay()){ this.toast('只能补签断掉的那一天'); return false; }
    state.cards.makeup=this.makeupCards()-1;
    state.makeup=this.makeupDates().concat([dateStr]);
    save();
    this.renderCalendar();
    this.updateChrome();
    this.toast('已补签 '+dateStr.slice(5)+'，连续打卡继续了');
    return true;
  },
  calcStreak(){
    let streak=0; const d=new Date();
    if(!this.hasLearned(todayStr(d))) d.setTime(d.getTime()-DAY);
    while(true){
      if(this.hasLearned(todayStr(d))){ streak++; d.setTime(d.getTime()-DAY); }
      else break;
    }
    return streak;
  },

  /* ---------- 错题本 / 已攻词 ---------- */
  wrongTab: 'wrong',
  // 错题：答错过且还没掌握的词
  wrongWords(){
    return activeWords().filter(w=>{
      const p=getProg(w); return p && (p.wrong||0)>0 && !isMastered(w);
    }).sort((a,b)=>(getProg(b).wrong||0)-(getProg(a).wrong||0));
  },
  choppedWords(){
    return activeWords().filter(w=>isMastered(w))
      .sort((a,b)=>(getProg(b).last||0)-(getProg(a).last||0));
  },
  switchWrongTab(tab){
    this.wrongTab=tab;
    document.querySelectorAll('#wrongTabs .seg').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));
    this.renderWrong();
  },
  renderWrong(){
    const wrong=this.wrongWords(), chopped=this.choppedWords();
    const broken=Object.keys(state.broken||{}).map(k=>WORDS.find(w=>wkey(w)===k)).filter(Boolean);
    const n=document.getElementById('wrongCount'); if(n) n.textContent=wrong.length;
    const tw=document.getElementById('tabWrongN'); if(tw) tw.textContent=wrong.length;
    const tc=document.getElementById('tabChopN'); if(tc) tc.textContent=chopped.length;
    const tb=document.getElementById('tabBrokenN'); if(tb) tb.textContent=broken.length;
    const qw=document.getElementById('qWrong'); if(qw) qw.textContent=wrong.length+' 词';
    const mw=document.getElementById('miWrong'); if(mw) mw.textContent=wrong.length?('还有 '+wrong.length+' 个词没攻克'):'答错的词集中再练';

    const tab=this.wrongTab||'wrong';
    const list=tab==='wrong'?wrong:(tab==='broken'?broken:chopped);
    const tt=document.getElementById('wrongTitle');
    const ts=document.getElementById('wrongSub');
    if(tt) tt.textContent = tab==='wrong' ? '错题本' : (tab==='broken'?'已破的词':'已掌握的词');
    if(ts) ts.textContent = tab==='wrong' ? '答错过的词都在这里，可以专门再练一遍'
      : (tab==='broken'?'这些词被你「破」掉了，已从词库移除':'这些词已掌握，不会再出现在学习队列里');
    const tip=document.getElementById('wrongTip');
    if(tip){
      tip.innerHTML = tab==='wrong'
        ? '这些词你答错过。连续答对会把它们移出错题本；点「错题特训」可以只练它们。'
        : (tab==='broken'?'点右侧「恢复」即可把词放回词库。':'已掌握的词不会再出现在学习队列里。如果想重新学，点右侧的「复活」。');
    }
    const box=document.getElementById('wrongList'); if(!box) return;
    if(!list.length){
      box.innerHTML='<div class="card wrong-empty">'+
        (tab==='wrong'
          ? '<div class="we-emoji">🎉</div><b>错题本是空的</b><span>答错的词会自动收进这里</span>'
          : (tab==='broken'
            ? '<div class="we-emoji">💥</div><b>还没有破掉任何词</b><span>在卡片或词表里点「破」即可移除</span>'
            : '<div class="we-emoji">⚔️</div><b>还没有掌握的词</b><span>学习答对后会收进这里</span>'))+
        '</div>';
      return;
    }
    box.innerHTML=list.slice(0,200).map(w=>{
      const p=getProg(w)||{};
      const right=tab==='wrong'
        ? '<span class="wi-wrong">错 '+(p.wrong||0)+' 次</span>'
        : (tab==='broken'
          ? '<button class="wi-revive" onclick="event.stopPropagation();App.restoreWord(\''+escapeHtml(w.word)+'\')">恢复</button>'
          : '<button class="wi-revive" onclick="event.stopPropagation();App.reviveWord(\''+escapeHtml(w.word)+'\')">复活</button>');
      return '<div class="word-item" onclick="Detail.open(\''+escapeHtml(w.word)+'\')">'+
        '<span class="wi-star '+(p&&p.starred?'on':'')+'" onclick="event.stopPropagation();App.starWord(\''+escapeHtml(w.word)+'\')">'+(p&&p.starred?'★':'☆')+'</span>'+
        '<div class="wi-main"><div class="wi-word">'+escapeHtml(w.word)+'<span class="wi-phonetic">'+escapeHtml(w.phonetic||'')+'</span></div><div class="wi-meaning">'+escapeHtml(w.meaning||'')+'</div></div>'+
        right+
        '<span class="wi-speak" onclick="event.stopPropagation();speak(\''+escapeHtml(w.word)+'\')">🔊</span>'+
      '</div>';
    }).join('');
  },
  // 复活：把已破的词放回学习队列
  reviveWord(word){
    const p=ensureProg(word);
    p.level=3; p.due=Date.now(); p.wrong=(p.wrong||0)+1;
    save(); this.toast('已放回复习队列');
    this.renderWrong();
  },
  // 错题特训：只练错题
  startWrongDrill(){
    const wrong=this.wrongWords();
    if(wrong.length<4){ this.toast('错题不足 4 个，先去学习吧'); return; }
    this.startQuiz('en2cn', sample(wrong, Math.min(10,wrong.length)));
  },

  /* ---------- 小测试 ---------- */
  startQuiz(mode, customList){
    const pool=activeWords().filter(w=>getProg(w)&&getProg(w).seen>0);
    const hasCustom=!!(customList&&customList.length);
    const source = hasCustom ? customList : (pool.length>=8 ? pool : activeWords());
    if(source.length<(hasCustom?1:4)){
      this.toast(hasCustom?'没有可练习的单词':'词库不足，至少需要 4 个单词'); return;
    }
    if(mode==='pic2word'||mode==='word2pic'){
      this.buildPicQuiz(mode, source);
      return;
    }
    if(mode==='cloze'){
      this.buildClozeQuiz(source);
      return;
    }
    this.launchQuiz(mode, sample(source,Math.min(10,source.length)));
  },
  // 例句填空：预取例句，凑够 10 个有例句的词再开始
  buildClozeQuiz(source){
    const need=10;
    const hasSent=w=>{ const d=Dict.get(w.word); return !!(d && d.sentences && d.sentences.length); };
    const cached=()=>source.filter(hasSent);
    if(cached().length>=need){ this.launchQuiz('cloze', sample(cached(),need)); return; }
    this.toast('正在加载例句…');
    const cands=shuffle(source.slice()).slice(0,40);
    let left=cands.length, fired=false;
    const settle=()=>{
      if(fired) return;
      const ok=cached();
      if(ok.length>=need){ fired=true; this.launchQuiz('cloze', sample(ok,need)); return; }
      if(left>0) return;
      fired=true;
      if(ok.length>=4){ this.launchQuiz('cloze', sample(ok,ok.length)); }
      else { this.toast('可用例句不足，已切换为「看义选词」'); this.launchQuiz('cn2en', sample(source,Math.min(10,source.length))); }
    };
    if(!left){ settle(); return; }
    cands.forEach(w=>{ Dict.fetch(w.word, ()=>{ left--; settle(); }); });
    settle();
  },
  launchQuiz(mode, list, picPool){
    quiz={active:true,mode:mode,list:list,idx:0,correct:0,answered:false,picPool:picPool||[]};
    document.getElementById('quizModes').style.display='none';
    const qi=document.getElementById('quizInfo'); if(qi) qi.style.display='none';
    document.getElementById('quizBody').style.display='block';
    document.getElementById('quizResult').style.display='none';
    this.showQuestion();
  },
  // 图片题：从大池子里并发预取，凑够 10 个有图的词再开始
  buildPicQuiz(mode, source){
    const need=10;
    const cached=()=>source.filter(w=>{const d=Dict.get(w.word); return d&&d.pic;});
    if(cached().length>=need){ this.launchQuiz(mode, sample(cached(),need), cached()); return; }
    this.toast('正在加载图片…');
    const cands=shuffle(source.slice()).slice(0,40);
    let left=cands.length, fired=false;
    const settle=()=>{
      if(fired) return;
      const ok=cached();
      if(ok.length>=need){ fired=true; this.launchQuiz(mode, sample(ok,need), ok); return; }
      if(left>0) return;
      fired=true;
      if(ok.length>=4){ this.launchQuiz(mode, sample(ok,ok.length), ok); }
      else { this.toast('可用图片不足，已切换为「看词选义」'); this.launchQuiz('en2cn', sample(source,Math.min(10,source.length))); }
    };
    if(!left){ settle(); return; }
    cands.forEach(w=>{
      Dict.fetch(w.word, ()=>{ left--; settle(); });
    });
    settle();
  },
  // 批量预取图片，全部结束回调
  preloadPics(list, cb){
    let left=list.length;
    if(!left){ cb(false); return; }
    list.forEach(w=>{
      Dict.fetch(w.word, ()=>{ left--; if(left===0) cb(true); });
    });
  },
  renderQuizInfo(){
    const box=document.getElementById('quizInfo'); if(!box) return;
    const lq=state.lastQuiz;
    if(lq&&lq.at){
      const d=new Date(lq.at);
      box.innerHTML='<div class="qi-row"><span class="qi-label">上次成绩</span>'+
        '<b class="qi-score">'+lq.pct+'%</b>'+
        '<span class="qi-meta">'+escapeHtml(QUIZ_NAMES[lq.mode]||'')+' · '+lq.total+' 题 · '+(d.getMonth()+1)+'/'+d.getDate()+'</span></div>'+
        '<div class="qi-hint">答错的词会自动进错题本，间隔也会缩短。</div>';
    }else{
      box.innerHTML='<div class="qi-row"><span class="qi-label">怎么用</span>'+
        '<span class="qi-meta">每组 10 题，约 2 分钟</span></div>'+
        '<div class="qi-hint">建议顺序：看词选义 → 看义选词 → 看图选词 → 看词选图 → 听音辨义 → 例句填空 → 拼写测试，由易到难。</div>';
    }
  },
  quitQuiz(){
    quiz.active=false;
    document.getElementById('quizModes').style.display='grid';
    const qi=document.getElementById('quizInfo'); if(qi){ qi.style.display=''; this.renderQuizInfo(); }
    document.getElementById('quizBody').style.display='none';
    document.getElementById('quizResult').style.display='none';
  },
  showQuestion(){
    const w=quiz.list[quiz.idx]; quiz.answered=false; quiz.current=w;
    const mode=quiz.mode;
    document.getElementById('quizBadge').textContent=QUIZ_NAMES[mode]||mode;
    document.getElementById('quizIdx').textContent=quiz.idx+1;
    document.getElementById('quizTotal').textContent=quiz.list.length;
    document.getElementById('quizBar').style.width=(quiz.idx/quiz.list.length*100)+'%';
    document.getElementById('quizFeedback').innerHTML='';
    document.getElementById('quizFeedback').className='quiz-feedback';
    const q=document.getElementById('quizQuestion');
    const opts=document.getElementById('quizOptions');
    const footer=document.getElementById('quizFooter');
    opts.className='quiz-options';

    if(mode==='spell'){
      q.className='quiz-question cn';
      q.innerHTML=escapeHtml(String(w.meaning).split('；')[0])+'<span class="q-pos">'+escapeHtml(w.pos||'')+' · '+escapeHtml(w.phonetic||'')+'</span>';
      const letters=String(w.word).replace(/[^a-zA-Z]/g,'');
      const hint=letters? letters.charAt(0)+' '.repeat(Math.max(0,letters.length-2))+letters.charAt(letters.length-1):'';
      // 字母键盘：打乱的字母块，点选填入；不想用键盘可以点「用键盘输入」
      const tiles=shuffle(letters.split('').concat(sample('abcdefghijklmnopqrstuvwxyz'.split('').filter(c=>letters.indexOf(c)<0), Math.min(4,Math.max(2,10-letters.length)))));
      opts.innerHTML=
        '<div class="spell-slots" id="spellSlots"></div>'+
        '<div class="spell-hint">'+escapeHtml(hint)+'</div>'+
        '<div class="spell-tiles" id="spellTiles">'+
          tiles.map((c,i)=>'<button class="tile" data-c="'+escapeHtml(c)+'" data-i="'+i+'" onclick="Spell.pick(this)">'+escapeHtml(c)+'</button>').join('')+
        '</div>'+
        '<div class="spell-tools">'+
          '<button class="btn btn-ghost btn-sm" onclick="Spell.back()">⌫ 退格</button>'+
          '<button class="btn btn-ghost btn-sm" onclick="Spell.clear()">清空</button>'+
          '<button class="btn btn-ghost btn-sm" onclick="Spell.useKeyboard()">用键盘输入</button>'+
        '</div>'+
        '<input id="spellInput" class="spell-input" placeholder="输入单词后按回车" autocomplete="off" autocapitalize="off" style="display:none">';
      footer.innerHTML='<button class="btn btn-primary" onclick="App.checkSpell()">提交答案</button>';
      Spell.reset(letters.length);
      setTimeout(()=>{const i=document.getElementById('spellInput'); if(i){i.onkeydown=e=>{if(e.key==='Enter')App.checkSpell();};}},50);
      return;
    }
    if(mode==='listen'){
      q.className='quiz-question';
      q.innerHTML='<button class="listen-btn" onclick="App.replayQuizWord()">🔊 点击播放发音</button>';
      setTimeout(()=>speak(w.word),150);
    }else if(mode==='cloze'){
      const d=Dict.get(w.word);
      const s=(d&&d.sentences&&d.sentences[0])||null;
      if(!s){ q.className='quiz-question'; q.textContent=w.word; }
      else{
        const re=new RegExp('('+String(w.word).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\w*)','i');
        const blanked=s.en.replace(re,'<span class="q-blank">______</span>');
        q.className='quiz-question cloze';
        q.innerHTML='<div class="q-sent">'+blanked+'</div>'+
          '<div class="q-cn">'+escapeHtml(s.cn)+'</div>'+
          '<div class="q-hint">选出空缺的单词</div>';
      }
    }else if(mode==='en2cn'){
      q.className='quiz-question'; q.textContent=w.word;
    }else if(mode==='pic2word'){
      const d=Dict.get(w.word);
      q.className='quiz-question pic';
      q.innerHTML='<img class="q-pic" src="'+escapeHtml(d?d.pic:'')+'" alt="">'+
        '<div class="q-hint">看图，选出对应的单词</div>';
      speak(w.word);
    }else{
      q.className='quiz-question cn'; q.innerHTML=escapeHtml(String(w.meaning).split('；')[0])+'<span class="q-pos">'+escapeHtml(w.pos||'')+'</span>';
    }

    // 看词选图：四个选项都是图片
    if(mode==='word2pic'){
      q.className='quiz-question'; q.innerHTML=escapeHtml(w.word)+'<div class="q-hint">选出这个词对应的图片</div>';
      speak(w.word);
      const cand=quiz.list.concat(quiz.picPool||[]);
      const seen={}; const withPic=[];
      for(const x of cand){
        if(seen[x.word]||x.word===w.word) continue;
        const d=Dict.get(x.word); if(!d||!d.pic) continue;
        seen[x.word]=1; withPic.push(x);
      }
      const distractors=sample(withPic,3);
      const answers=sample([w].concat(distractors));
      opts.className='quiz-options pics';
      opts.innerHTML=answers.map((a,i)=>{
        const d=Dict.get(a.word);
        return '<button class="opt opt-pic" data-val="'+escapeHtml(a.word)+'" onclick="App.checkOpt(this)">'+
          '<img src="'+escapeHtml(d?d.pic:'')+'" alt=""><span class="opt-key">'+'ABCD'[i]+'</span></button>';
      }).join('');
      footer.innerHTML='';
      return;
    }

    const head = x => String(x.meaning||'').split('；')[0].trim();
    const textMode = (mode==='en2cn'||mode==='listen');
    const correctAns = textMode ? head(w) : w.word;
    const pool = activeWords().filter(x=>x.word!==w.word);
    const distractors=[];
    for(const x of shuffle(pool)){
      const cand = textMode ? head(x) : x.word;
      if(cand && cand!==correctAns && distractors.indexOf(cand)<0) distractors.push(cand);
      if(distractors.length>=3) break;
    }
    const answers=sample([correctAns].concat(distractors));
    opts.innerHTML=answers.map((a,i)=>'<button class="opt" data-val="'+escapeHtml(a)+'" onclick="App.checkOpt(this)"><span class="opt-key">'+'ABCD'[i]+'</span><span>'+escapeHtml(a)+'</span></button>').join('');
    footer.innerHTML='';
  },
  replayQuizWord(){ if(quiz.current) speak(quiz.current.word); },
  quizCorrect(){
    const w=quiz.current, mode=quiz.mode;
    return (mode==='en2cn'||mode==='listen') ? String(w.meaning||'').split('；')[0].trim() : w.word;
  },
  checkOpt(btn){
    if(quiz.answered) return; quiz.answered=true;
    const w=quiz.current;
    const correctAns=this.quizCorrect();
    const chosen=btn.dataset.val;
    const ok=chosen===correctAns;
    document.querySelectorAll('#quizOptions .opt').forEach(o=>{
      o.classList.add('disabled');
      if(o.dataset.val===correctAns) o.classList.add('correct');
      else if(o!==btn) o.classList.add('dim');
    });
    if(!ok) btn.classList.add('wrong');
    this.feedback(ok,w);
  },
  checkSpell(){
    if(quiz.answered) return; quiz.answered=true;
    const w=quiz.current;
    const input=document.getElementById('spellInput');
    const val=Spell.mode==='tiles'
      ? Spell.value().toLowerCase()
      : (input&&input.value||'').trim().toLowerCase();
    const ok=val===String(w.word).toLowerCase();
    if(input){ input.style.borderColor=ok?'var(--green)':'var(--red)'; input.disabled=true; }
    Spell.lock(ok, String(w.word).toLowerCase());
    this.feedback(ok,w);
  },
  feedback(ok,w){
    const p=countLearning(w.word);
    if(ok){
      quiz.correct++; p.correct++;
      if(p.level<7) p.level++;
      p.streak=(p.streak||0)+1;
      // 连续答对 2 次就从错题本移出
      if(p.streak>=2) p.wrong=0;
    }else{
      p.wrong=(p.wrong||0)+1; p.streak=0;
      p.level=Math.max(0,p.level-1);
    }
    p.due=ok?Date.now()+INTERVALS[Math.min(p.level,INTERVALS.length-1)]*DAY:Date.now()+60000;
    const t=getToday(); t.quiz++; if(ok)t.correct++;
    const gain=ok?3:0;
    if(gain) state.coins=this.coins()+gain;
    save(); this.updateChrome();
    const fb=document.getElementById('quizFeedback');
    fb.className='quiz-feedback '+(ok?'good':'bad');
    fb.innerHTML=(ok?'✓ 回答正确！':'✗ 回答错误，已加入错题本')+'<span class="fb-detail">'+escapeHtml(w.word)+' '+escapeHtml(w.phonetic||'')+' — '+escapeHtml(w.meaning||'')+'</span>';
    document.getElementById('quizFooter').innerHTML='<button class="btn btn-primary" onclick="App.nextQuestion()">'+(quiz.idx===quiz.list.length-1?'查看结果 →':'下一题 →')+'</button>';
    speak(w.word);
  },
  nextQuestion(){
    quiz.idx++;
    if(quiz.idx>=quiz.list.length){ this.showQuizResult(); }
    else this.showQuestion();
  },
  showQuizResult(){
    document.getElementById('quizBody').style.display='none';
    const r=document.getElementById('quizResult'); r.style.display='block';
    const pct=Math.round(quiz.correct/quiz.list.length*100);
    const emoji=pct>=90?'🏆':pct>=70?'👍':pct>=50?'💪':'📚';
    r.innerHTML='<div style="font-size:46px">'+emoji+'</div><div class="score">'+pct+'%</div>'+
      '<h3>'+(pct>=90?'太厉害了！':pct>=70?'表现不错！':pct>=50?'继续加油！':'还需要多练习')+'</h3>'+
      '<div class="result-detail">答对 '+quiz.correct+' / '+quiz.list.length+' 题 · 已计入学习统计</div>'+
      '<div><button class="btn btn-ghost" onclick="App.quitQuiz()">返回</button>'+
      '<button class="btn btn-primary" onclick="App.startQuiz(\''+quiz.mode+'\')">再来一组</button></div>';
    state.lastQuiz={mode:quiz.mode,pct:pct,total:quiz.list.length,at:Date.now()};
    state.stats.totalQuiz=(state.stats.totalQuiz||0)+1;
    if(pct===100) state.stats.perfectQuiz=(state.stats.perfectQuiz||0)+1;
    const tq=getToday(); tq.quizSets=(tq.quizSets||0)+1;
    save();
    quiz.active=false;
    Tasks.check();
    StudyGroup.push();
    setTimeout(()=>Badge.check(),700);
  },

  /* ---------- 设置 ---------- */
  renderSettings(){
    document.getElementById('goalValue').textContent=state.settings.dailyGoal;
    const rc=document.getElementById('reviewCapValue');
    if(rc) rc.textContent=state.settings.reviewCap;
    const rn=document.getElementById('reviewCapNote');
    if(rn) rn.textContent = state.settings.reviewCap===0
      ? '已关闭复习上限 · 随时可复习到期词'
      : ('今日已复习 '+(getToday().review||0)+' / '+state.settings.reviewCap+' 词');
    document.querySelectorAll('[data-study-mode]').forEach(b=>b.classList.toggle('active',b.dataset.studyMode===(state.settings.studyMode||'quiz')));
    document.getElementById('rateValue').textContent=Number(state.settings.rate).toFixed(1);
    document.querySelectorAll('[data-tts-mode]').forEach(b=>b.classList.toggle('active',b.dataset.ttsMode===(state.settings.ttsMode||'auto')));
    const st=document.getElementById('soundToggle'); if(st) st.classList.toggle('off',!state.settings.sound);
    document.querySelectorAll('[data-theme-mode]').forEach(b=>b.classList.toggle('active',b.dataset.themeMode===(state.settings.theme||'auto')));
    Remind.render();
    document.getElementById('unitChecks').innerHTML=UNIT_NAMES.map(u=>
      '<label class="unit-check"><input type="checkbox" value="'+u+'" '+(state.settings.units.indexOf(u)>=0?'checked':'')+' onchange="App.setUnit(\''+u+'\',this.checked)">'+u+'</label>').join('');
    const bu=document.getElementById('bookUnit');
    if(bu) bu.innerHTML='<option value="all">所有单元</option>'+UNIT_NAMES.map(u=>'<option value="'+u+'">'+u+'</option>').join('');
    Plan.render();
  },
  setUnit(u,on){
    const i=state.settings.units.indexOf(u);
    if(on&&i<0) state.settings.units.push(u);
    if(!on&&i>=0){
      if(state.settings.units.length<=1){ this.toast('至少保留一个单元'); this.renderSettings(); this.renderShelf(); return; }
      state.settings.units.splice(i,1);
    }
    save(); this.renderShelf(); this.renderSettings(); this.renderHome();
  },
  changeGoal(d){ state.settings.dailyGoal=Math.max(5,Math.min(100,state.settings.dailyGoal+d)); Plan.data().goalSynced=false; save(); this.renderSettings(); this.renderHome(); },
  changeReviewCap(d){
    const cap=Math.max(0,Math.min(300,state.settings.reviewCap+d));
    state.settings.reviewCap=cap; save();
    this.renderSettings(); this.renderHome();
    this.toast(cap===0?'已关闭每日复习上限':'每日复习上限设为 '+cap+' 词');
  },
  setStudyMode(m){
    state.settings.studyMode=(m==='read'?'read':'quiz'); save();
    this.renderSettings();
    this.toast(m==='read'?'认读模式：先回忆，再翻卡对照':'闯关模式：选出正确释义');
    if(session && session.current && document.getElementById('page-study').classList.contains('active')) this.showCard();
  },
  changeRate(d){ state.settings.rate=Math.max(0.5,Math.min(1.5,Math.round((state.settings.rate+d)*10)/10)); save(); this.renderSettings(); speak('hello'); },
  setTtsMode(mode){ state.settings.ttsMode=mode; save(); this.renderSettings(); this.toast(mode==='auto'?'自动选择发音方式':(mode==='online'?'使用在线发音':'使用本地发音')); speak('hello'); },
  exportData(){
    const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
    a.download='书词破学习数据_'+todayStr()+'.json'; a.click();
    this.toast('学习数据已导出');
  },
  importData(input){
    const f=input.files && input.files[0]; if(!f) return;
    const reader=new FileReader();
    reader.onload=()=>{
      let d;
      try{ d=JSON.parse(String(reader.result)); }catch(e){ this.toast('文件不是有效的 JSON'); input.value=''; return; }
      if(!d || (!d.prog && !d.history)){ this.toast('这不是书词破的学习数据'); input.value=''; return; }
      const np=Object.keys(d.prog||{}).length, nh=Object.keys(d.history||{}).length;
      if(!confirm('将导入 '+np+' 个单词进度、'+nh+' 天学习记录，与现有数据合并（取较新/较大值）。继续吗？')){ input.value=''; return; }
      const pick=(a,b)=>Math.max(a||0,b||0);
      for(const [w,pv] of Object.entries(d.prog||{})){
        const cur=state.prog[w];
        if(!cur){ state.prog[w]=pv; }
        else{
          cur.level=pick(cur.level,pv.level); cur.due=pick(cur.due,pv.due);
          cur.seen=pick(cur.seen,pv.seen); cur.correct=pick(cur.correct,pv.correct);
          cur.wrong=pick(cur.wrong,pv.wrong); cur.starred=!!(cur.starred||pv.starred);
          cur.last=pick(cur.last,pv.last); cur.spoken=pick(cur.spoken,pv.spoken);
        }
      }
      for(const [k,hv] of Object.entries(d.history||{})){
        const cur=state.history[k];
        if(!cur){ state.history[k]=hv; }
        else{ cur.learned=pick(cur.learned,hv.learned); cur.quiz=pick(cur.quiz,hv.quiz); cur.correct=pick(cur.correct,hv.correct); cur.speak=pick(cur.speak,hv.speak); }
      }
      state.coins=pick(state.coins,d.coins);
      state.badges=Object.assign({},d.badges||{},state.badges||{});
      const cs=d.stats||{};
      Object.keys(state.stats).forEach(k=>{
        if(k==='pronounce'){ const cp=cs.pronounce||{}; Object.keys(state.stats.pronounce).forEach(x=>state.stats.pronounce[x]=pick(state.stats.pronounce[x],cp[x])); }
        else state.stats[k]=pick(state.stats[k],cs[k]);
      });
      if(d.plan && (d.plan.examDate||'')>(state.plan.examDate||'')) state.plan=Object.assign({},state.plan,d.plan);
      if((d.lastStudyDate||'')>(state.lastStudyDate||'')) state.lastStudyDate=d.lastStudyDate;
      save(); this.renderHome(); this.renderProfile(); this.renderSettings();
      this.toast('已导入 '+np+' 词进度、'+nh+' 天记录');
      input.value='';
    };
    reader.onerror=()=>{ this.toast('读取文件失败'); input.value=''; };
    reader.readAsText(f);
  },
  resetData(){
    if(!confirm('确定要清空所有学习记录吗？此操作不可恢复！'))return;
    state=defaultState(); save(); this.go('profile'); this.toast('学习数据已清空');
  }
};

/* ==================== 云同步（WorkBuddy 账号 + 云数据库） ==================== */
// withShare 仍供词典代理等旧接口使用
function withShare(url){
  const sc = new URLSearchParams(location.search).get('sharecode');
  if(!sc) return url;
  return url + (url.indexOf('?')>=0 ? '&' : '?') + 'sharecode=' + encodeURIComponent(sc);
}

const Sync = {
  busy: false,
  lastSync: 0,
  get logged(){ return !!(Cloud.session && Cloud.ready); },

  chip(status, text){
    const c=document.getElementById('syncChip');
    const i=document.getElementById('syncIcon'), t=document.getElementById('syncText');
    if(!c)return;
    c.className='sync-chip'+(status?' '+status:'');
    if(i)i.textContent = status==='synced'?'✅':status==='error'?'⚠️':status==='busy'?'🔄':'☁️';
    if(t)t.textContent = text || (this.logged?'已同步':'云同步');
  },
  msg(text, ok){
    const el=document.getElementById('syncMsg');
    if(el){ el.textContent=text||''; el.className='login-msg'+(ok?' ok':''); }
  },
  status(text){
    const el=document.getElementById('syncStatus');
    if(el) el.textContent=text||'';
  },

  render(){
    const logged=document.getElementById('syncLoggedIn');
    const out=document.getElementById('syncLoggedOut');
    const mi=document.getElementById('miSync');
    if(mi) mi.textContent = this.logged ? '已连接 · 进度自动上云' : '未登录 · 点击登录开启';
    if(!logged||!out)return;
    if(this.logged){
      logged.style.display='block'; out.style.display='none';
      const u=Cloud.user();
      const w=document.getElementById('syncWelcome'); if(w) w.textContent='你好，'+(u?u.name:'学习者');
      const c=document.getElementById('syncCodeShow'); if(c) c.textContent=u?u.name:'已登录';
      this.chip('synced');
      this.status(this.lastSync ? ('最近同步：'+new Date(this.lastSync).toLocaleString()) : '云端已连接，学习中会自动保存');
    }else{
      logged.style.display='none'; out.style.display='block';
      this.chip();
      if(Cloud.initError) this.msg(Cloud.initError);
    }
  },

  login(){ return Cloud.signIn(); },

  // 把云端数据合并进本地 state（保留原有合并策略）
  applyCloud(cloudData){
    if(!cloudData)return;
    const pick=(a,b)=>Math.max(a||0,b||0);
    const pickS=(a,b)=>(!a?b:(!b?a:(a>b?a:b)));
    for(const [w,pv] of Object.entries(cloudData.prog||{})){
      const cur=state.prog[w];
      if(!cur){ state.prog[w]=pv; }
      else{
        cur.level=pick(cur.level,pv.level); cur.due=pick(cur.due,pv.due);
        cur.seen=pick(cur.seen,pv.seen); cur.correct=pick(cur.correct,pv.correct);
        cur.wrong=pick(cur.wrong,pv.wrong); cur.starred=!!(cur.starred||pv.starred);
        cur.last=pick(cur.last,pv.last);
        cur.newDate=pickS(cur.newDate,pv.newDate);
        cur.lastCountDate=pickS(cur.lastCountDate,pv.lastCountDate);
      }
    }
    for(const [d,hv] of Object.entries(cloudData.history||{})){
      const cur=state.history[d];
      if(!cur){ state.history[d]=hv; }
      else{
        cur.learned=pick(cur.learned,hv.learned); cur.quiz=pick(cur.quiz,hv.quiz); cur.correct=pick(cur.correct,hv.correct);
        cur.new=pick(cur.new,hv.new); cur.review=pick(cur.review,hv.review);
        cur.quizSets=pick(cur.quizSets,hv.quizSets); cur.seconds=pick(cur.seconds,hv.seconds);
        cur.goalReward=!!(cur.goalReward||hv.goalReward);
      }
    }
    // 设置项按时间戳合并：谁改得晚谁赢，避免多端互相覆盖
    const cloudAt=cloudData.updatedAt||0, localAt=state.updatedAt||0;
    if(cloudAt>localAt && cloudData.settings) state.settings=Object.assign({},state.settings,cloudData.settings);
    state.updatedAt=Math.max(cloudAt,localAt);
    if((cloudData.lastStudyDate||'')>(state.lastStudyDate||'')) state.lastStudyDate=cloudData.lastStudyDate;
    state.badges=Object.assign({},cloudData.badges||{},state.badges||{});
    const cs=cloudData.stats||{};
    Object.keys(state.stats).forEach(k=>{ state.stats[k]=Math.max(state.stats[k]||0, cs[k]||0); });
    if(cloudData.plan && (cloudData.plan.examDate||'')>(state.plan.examDate||'')) state.plan=Object.assign({},state.plan,cloudData.plan);
    if(cloudData.vtest){
      const cv=cloudData.vtest;
      state.vtest.best=Math.max(state.vtest.best||0, cv.best||0);
      if((cv.last||0)>(state.vtest.last||0)) state.vtest.last=cv.last;
      const seen=new Set((state.vtest.history||[]).map(x=>x.at));
      (cv.history||[]).forEach(x=>{ if(!seen.has(x.at)) state.vtest.history.push(x); });
    }
    if(Array.isArray(cloudData.lookup)){
      const seen=new Set(state.lookup.map(x=>x.word));
      cloudData.lookup.forEach(x=>{ if(!seen.has(x.word)) state.lookup.push(x); });
    }
    if(cloudData.games){
      state.games.stand=Math.max(state.games.stand||0,cloudData.games.stand||0);
      state.games.grab=Math.max(state.games.grab||0,cloudData.games.grab||0);
      state.games.match=Math.max(state.games.match||0,cloudData.games.match||0);
      state.games.battle.win=Math.max(state.games.battle.win||0,(cloudData.games.battle||{}).win||0);
      state.games.battle.lose=Math.max(state.games.battle.lose||0,(cloudData.games.battle||{}).lose||0);
      state.games.syno=Math.max(state.games.syno||0,cloudData.games.syno||0);
    }
    // 闯关星级：每关取星数与最佳正确率的最大值，多端合并不丢星
    for(const [k,lv] of Object.entries(cloudData.levels||{})){
      const cur=state.levels[k]||{stars:0,best:0,at:0,detail:{}};
      // 逐词掌握情况：任一端答对过就算掌握
      const det=Object.assign({}, cur.detail||{});
      Object.entries(lv.detail||{}).forEach(([w,v])=>{
        if(v===true) det[w]=true;
        else if(det[w]!==true) det[w]=false;
      });
      state.levels[k]={
        stars:Math.max(cur.stars||0,lv.stars||0),
        best:Math.max(cur.best||0,lv.best||0),
        at:Math.max(cur.at||0,lv.at||0),
        detail:det
      };
    }
    // 补签卡数量取大；补签过的日期取并集
    state.cards=Object.assign({ makeup:0 }, state.cards||{});
    state.cards.makeup=Math.max(state.cards.makeup||0, (cloudData.cards&&cloudData.cards.makeup)||0);
    if(Array.isArray(cloudData.makeup)){
      const set=new Set(state.makeup||[]);
      cloudData.makeup.forEach(d=>set.add(d));
      state.makeup=Array.from(set);
    }
    state.broken=Object.assign({},cloudData.broken||{},state.broken||{});
    state.shop=Object.assign({},cloudData.shop||{},state.shop||{});
    if(Array.isArray(cloudData.social&&cloudData.social.groups)){
      const set=new Set(state.social.groups||[]);
      cloudData.social.groups.forEach(g=>set.add(Number(g)));
      state.social.groups=Array.from(set);
    }
    state.coins=Math.max(state.coins||0, (cloudData.coins||0));
    localStorage.setItem(LS_KEY, JSON.stringify(state));
    App.renderHome(); App.renderSettings();
  },

  async upload(silent, force){
    if(!this.logged || this.busy)return;
    this.busy=true;
    if(!silent) this.chip('busy');
    try{
      await Cloud.saveProgress(state);
      this.lastSync=Date.now();
      this.chip('synced');
      this.status('最近同步：'+new Date(this.lastSync).toLocaleString());
      if(!silent) App.toast('进度已保存到云端');
    }catch(e){
      this.chip('error');
      if(!silent) App.toast('上传失败：'+Cloud.errText(e));
    }finally{ this.busy=false; }
  },

  async download(){
    if(!this.logged || this.busy)return;
    this.busy=true; this.chip('busy');
    try{
      const row=await Cloud.loadProgress();
      if(row && row.data){
        this.applyCloud(row.data);
        this.lastSync=Date.now();
        this.chip('synced');
        this.status('最近同步：'+new Date(this.lastSync).toLocaleString());
        App.toast('已从云端恢复进度');
      }else{
        App.toast('云端暂无进度，可先上传本机进度');
      }
    }catch(e){
      this.chip('error'); App.toast('下载失败：'+Cloud.errText(e));
    }finally{ this.busy=false; }
  },

  async logout(){
    if(!confirm('退出后本机进度仍保留，但不再自动同步。确定吗？'))return;
    await Cloud.signOut();
    this.lastSync=0;
    this.render();
    App.toast('已退出云同步');
  },

  // 静默同步：拉取云端并与本机合并，再把合并结果写回
  async syncSilent(){
    if(!this.logged || this.busy) return;
    this.busy=true;
    try{
      const row=await Cloud.loadProgress();
      if(row && row.data) this.applyCloud(row.data);
      await Cloud.saveProgress(state);
      this.lastSync=Date.now();
      this.chip('synced');
      this.status('最近同步：'+new Date(this.lastSync).toLocaleString());
    }catch(e){ this.chip('error'); }
    finally{ this.busy=false; }
  },

  init(){
    this.render();
    if(!this.logged) return;
    this.chip('busy');
    window.setTimeout(()=>this.syncSilent(), 300);
    window.setInterval(()=>{ if(!document.hidden) this.syncSilent(); }, 30000);
    document.addEventListener('visibilitychange',()=>{ if(!document.hidden) this.syncSilent(); });
    window.addEventListener('online',()=>this.syncSilent());
  }
};

/* ==================== 云端词库内容管理 ==================== */
const CONTENT_CACHE_KEY = 'shucizhan_content_v1';
const ADMIN_KEY_KEY = 'shucizhan_admin_key';

const Content = {
  updatedAt: 0,
  wordCount: 0,
  installPrompt: null,

  async init(){
    // 先用本地缓存秒开，再从云端拉取最新版本
    try{
      const c=JSON.parse(localStorage.getItem(CONTENT_CACHE_KEY)||'null');
      if(c && Array.isArray(c.words) && c.words.length){
        window.WORD_DATA={words:c.words};
        this.updatedAt=c.updatedAt||0;
      }
    }catch(e){}
    refreshWords();
    // 共享词库：云数据库公开读，无需登录
    try{
      const row=await Cloud.loadShared();
      if(row && Array.isArray(row.words) && row.words.length){
        window.WORD_DATA={words:row.words};
        this.updatedAt=new Date(row.updated_at).getTime()||Date.now();
        localStorage.setItem(CONTENT_CACHE_KEY,JSON.stringify({words:row.words,updatedAt:this.updatedAt}));
        refreshWords();
      }
    }catch(e){}
    this.wordCount=(window.WORD_DATA?.words||[]).length;
  },

  render(){
    const ta=document.getElementById('contentJson');
    if(!ta)return;
    const base=window.WORD_DATA?.words||BUILTIN_WORDS;
    if(!ta.value) ta.value=JSON.stringify({words:base},null,1);
    const meta=document.getElementById('contentMeta');
    if(meta) meta.textContent=this.updatedAt
      ? ('云端更新：'+new Date(this.updatedAt).toLocaleString()+' · 共享词库 '+base.length+' 词（我的词库另计）')
      : ('内置词库 '+base.length+' 词 · 尚未发布云端版本');
    const key=document.getElementById('adminKey');
    if(key){ key.value=Sync.logged?('已登录：'+(Cloud.user()?.name||'')):''; key.disabled=true; }
    const sel=document.getElementById('newUnit');
    if(sel && !sel.options.length){
      const units=[...new Set(WORDS.map(w=>w.unit))];
      sel.innerHTML=(units.length?units:UNIT_NAMES).map(u=>`<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
    }
  },

  // 把编辑框内容应用到本机预览
  applyInput(){
    try{
      const obj=JSON.parse(document.getElementById('contentJson').value);
      const words=Array.isArray(obj)?obj:(obj.words);
      if(!Array.isArray(words)||!words.length) throw new Error('缺少 words 数组');
      const bad=words.find(w=>!w||typeof w.word!=='string'||!w.word.trim());
      if(bad) throw new Error('存在缺少 word 字段的条目');
      window.WORD_DATA={words}; this.wordCount=words.length;
      refreshWords();
      App.toast('已应用 '+words.length+' 词（仅本机预览，发布后所有设备生效）');
    }catch(e){ App.toast('JSON 格式错误：'+e.message); }
  },

  async publish(){
    if(!Sync.logged){ App.toast('请先登录 WorkBuddy 账号后再发布'); return; }
    let words;
    try{
      const obj=JSON.parse(document.getElementById('contentJson').value);
      words=Array.isArray(obj)?obj:obj.words;
      if(!Array.isArray(words)||!words.length||words.length>5000) throw new Error('words 数组需为 1-5000 条');
    }catch(e){ App.toast('JSON 格式错误：'+e.message); return; }
    App.toast('正在发布…');
    try{
      await Cloud.publishShared(words);
      window.WORD_DATA={words};
      this.updatedAt=Date.now();
      localStorage.setItem(CONTENT_CACHE_KEY,JSON.stringify({words,updatedAt:this.updatedAt}));
      refreshWords(); this.render();
      App.toast('✅ 已发布 '+words.length+' 词，所有设备下次打开自动更新');
    }catch(e){ App.toast('发布失败：'+Cloud.errText(e)); }
  },

  async reset(){
    if(!Sync.logged){ App.toast('请先登录 WorkBuddy 账号后再操作'); return; }
    if(!confirm('确定恢复内置词库？云端发布的内容会被清除。'))return;
    try{
      await Cloud.publishShared(BUILTIN_WORDS);
      window.WORD_DATA={words:BUILTIN_WORDS}; this.updatedAt=0;
      localStorage.removeItem(CONTENT_CACHE_KEY);
      document.getElementById('contentJson').value=JSON.stringify({words:BUILTIN_WORDS},null,1);
      refreshWords(); this.render();
      App.toast('已恢复内置词库');
    }catch(e){ App.toast('恢复失败：'+Cloud.errText(e)); }
  },

  exportJson(){
    const blob=new Blob([document.getElementById('contentJson').value],{type:'application/json'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
    a.download='书词破词库_'+todayStr()+'.json'; a.click();
    App.toast('词库已导出');
  },

  importFile(input){
    const f=input.files&&input.files[0]; if(!f)return;
    const r=new FileReader();
    r.onload=()=>{ document.getElementById('contentJson').value=r.result; this.applyInput(); };
    r.readAsText(f); input.value='';
  },

  quickAdd(){
    const val=id=>(document.getElementById(id)?.value||'').trim();
    const unit=val('newUnit')||UNIT_NAMES[0];
    const word=val('newWord');
    if(!word){ App.toast('请填写单词'); return; }
    let obj;
    try{ obj=JSON.parse(document.getElementById('contentJson').value); }catch(e){ obj={words:WORDS}; }
    const words=Array.isArray(obj)?obj:(obj.words||WORDS.slice());
    words.push({word,phonetic:val('newPhonetic'),pos:val('newPos'),meaning:val('newMeaning'),
      definition:val('newDef'),example:'',exampleCn:'',unit,source:'手动添加'});
    document.getElementById('contentJson').value=JSON.stringify({words},null,1);
    ['newWord','newPhonetic','newPos','newMeaning','newDef'].forEach(id=>{const e=document.getElementById(id);if(e)e.value='';});
    this.applyInput();
  },

  // PWA 安装：支持原生安装的浏览器走原生流程，其余弹分浏览器引导
  install(){
    if(this.installPrompt){
      this.installPrompt.prompt();
      this.installPrompt.userChoice.then(()=>{ this.installPrompt=null; document.getElementById('installModal').classList.remove('show'); });
      return;
    }
    InstallGuide.open();
  },
  initInstall(){
    const btn=document.getElementById('installBtn');
    if(btn) btn.style.display='inline-flex';   // 所有浏览器都显示入口
    window.addEventListener('beforeinstallprompt',e=>{
      e.preventDefault(); this.installPrompt=e;
      if(btn){ btn.style.display='inline-flex'; btn.title='安装到手机或电脑'; }
    });
    window.addEventListener('appinstalled',()=>{ this.installPrompt=null; if(btn)btn.style.display='none'; document.getElementById('installModal').classList.remove('show'); });
  }
};

/* ==================== 我的词库：任何人都能批量导入自己的单词 ==================== */
const VOCAB_CACHE_KEY = 'shucizhan_my_vocab_v1';
const MY_UNIT = '我的词库';

function normalizeWord(w){
  const s=x=>String(x==null?'':x).trim();
  return {
    word:s(w.word), phonetic:s(w.phonetic), pos:s(w.pos),
    meaning:s(w.meaning||w.definition), definition:s(w.definition),
    example:s(w.example), exampleCn:s(w.exampleCn),
    unit:s(w.unit)||MY_UNIT, custom:true, source:'我的词库'
  };
}

// 把整段粘贴文本解析成词条：支持 JSON、CSV、Tab 分隔、「单词 释义」等常见格式
function parseWordText(text){
  const raw=String(text||'').trim();
  if(!raw) return [];
  if(raw[0]==='[' || raw[0]==='{'){
    try{
      const obj=JSON.parse(raw);
      const arr=Array.isArray(obj)?obj:(obj.words||[]);
      if(Array.isArray(arr)) return arr.filter(w=>w&&typeof w.word==='string'&&w.word.trim()).map(normalizeWord);
    }catch(e){ /* 不像 JSON，就按普通文本解析 */ }
  }
  let unit=MY_UNIT;
  const out=[];
  for(const rawLine of raw.split(/\r?\n/)){
    let line=rawLine.trim();
    if(!line || /^(\/\/|#释义|格式说明)/.test(line)) continue;
    const head=line.match(/^\[(.{1,40})\]$/);
    if(head){ unit=head[1].trim(); continue; }
    line=line.replace(/^\s*(?:\d+[\.、)]|[-•*])\s*/,'');
    if(!line) continue;

    let word='', rest='', phonetic='';
    const tab=line.indexOf('\t');
    if(tab>0){
      word=line.slice(0,tab);
      const cols=line.slice(tab+1).split('\t');
      rest=cols[0]||'';
      if(/^[\/\[]/.test(cols[2]||'')) phonetic=cols[2].trim().replace(/^[\/\[]|[\/\]]$/g,'');
    }else if(line.indexOf(',')>0 && line.split(',').length>=3 && !/[：:]/.test(line)){
      const cols=line.split(',').map(s=>s.trim());
      word=cols[0];
      const phIdx=(cols[1] && !/[\u4e00-\u9fff]/.test(cols[1]) && cols[1].length<40) ? 1
        : ((cols[2] && !/[\u4e00-\u9fff]/.test(cols[2]) && cols[2].length<40) ? 2 : -1);
      rest=cols.slice(1).filter((_,i)=>i+1!==phIdx).join(' ');
      if(phIdx>0) phonetic=cols[phIdx].replace(/^[\/\[]|[\/\]]$/g,'');
    }else{
      const sep=line.match(/^(.+?)\s*(?:\||｜|：|:|—|–|\s{2,}|，| - )\s*(.+)$/);
      if(sep){ word=sep[1]; rest=sep[2]; }
      else{
        // 「abandon /əˈbændən/ v. 放弃」「look after 照顾」这类只有空格的格式
        const s2=line.match(/^(.+?)\s+(?=(?:\/|\[|\b(?:n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int)\.|[^\x00-\x7F]))(.+)$/);
        if(s2){ word=s2[1]; rest=s2[2]; } else { word=line; rest=''; }
      }
    }
    word=word.trim().replace(/^[\/\[]|[/\]]$/g,'');
    if(!word) continue;
    let meaning=rest.trim(), pos='';
    if(!phonetic){
      const pm=meaning.match(/[\/\[]\s*([^\/\]]{2,80}?)\s*[\/\]]/);
      if(pm){ phonetic=pm[1].trim(); meaning=meaning.replace(pm[0],' ').trim(); }
    }
    const posm=meaning.match(/^\b(n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int)\.\s*/i);
    if(posm){ pos=posm[1].toLowerCase()+'.'; meaning=meaning.slice(posm[0].length); }
    meaning=meaning.replace(/^[\s:：\-—,，|]+/,'').trim();
    out.push(normalizeWord({word,phonetic,pos,meaning,unit}));
  }
  return out;
}

const MyVocab = {
  words: [], updatedAt: 0, busy: false,

  init(){
    try{
      const c=JSON.parse(localStorage.getItem(VOCAB_CACHE_KEY)||'null');
      if(c && Array.isArray(c.words)){ this.words=c.words.map(normalizeWord); this.updatedAt=c.updatedAt||0; }
    }catch(e){}
    refreshWords();
    if(Sync.logged) this.pull();
  },

  saveLocal(){
    localStorage.setItem(VOCAB_CACHE_KEY,JSON.stringify({words:this.words,updatedAt:this.updatedAt}));
  },

  async pull(){
    if(!Sync.logged || this.busy) return;
    this.busy=true;
    try{
      const row=await Cloud.loadVocab();
      if(row && Array.isArray(row.words)){
        const map=new Map();
        row.words.map(normalizeWord).forEach(w=>map.set(String(w.word).toLowerCase(),w));
        this.words=Array.from(map.values());
        this.updatedAt=row.client_time||Date.now();
        this.saveLocal(); refreshWords(); this.render();
      }
    }catch(e){} finally{ this.busy=false; }
  },

  async push(){
    if(!Sync.logged) return false;
    try{
      await Cloud.saveVocab(this.words);
      this.updatedAt=Date.now(); this.saveLocal(); return true;
    }catch(e){ App.toast('云端保存失败：'+Cloud.errText(e)); return false; }
  },

  render(){
    const count=document.getElementById('myWordCount');
    if(count) count.textContent=this.words.length;
    const syncTip=document.getElementById('mySyncTip');
    if(syncTip) syncTip.innerHTML=Sync.logged
      ? '☁️ 云端已连接，导入的词会自动保存；登录同一 WorkBuddy 账号的其他设备即可看到。'
      : '⚠️ 尚未登录云同步。词会先保存在本机；登录后即可跨设备使用你的词库。';
    const list=document.getElementById('myWordList');
    if(list){
      if(!this.words.length){
        list.innerHTML='<div class="my-empty">还没有自己的单词。点「📋 批量粘贴导入」，一次贴上几百个词也能秒速导入。</div>';
      }else{
        list.innerHTML=this.words.map((w,i)=>`<div class="my-word"><div class="my-word-main"><b>${escapeHtml(w.word)}</b> <span>${escapeHtml(w.phonetic)}</span> <em>${escapeHtml(w.pos)}</em><p>${escapeHtml(w.meaning||'（暂无释义）')}</p><small>${escapeHtml(w.unit)}</small></div><button class="btn btn-ghost btn-sm" onclick="MyVocab.remove(${i})">删除</button></div>`).join('');
      }
    }
  },

  openImport(){
    const modal=document.getElementById('importModal'); if(!modal)return;
    const code=document.getElementById('importSyncCode'); if(code){ code.value=''; code.placeholder=Sync.logged?'已登录云同步':''; code.disabled=true; }
    const dl=document.getElementById('unitOptions');
    if(dl) dl.innerHTML=[...new Set(UNIT_NAMES.concat(this.words.map(w=>w.unit)))].map(u=>`<option value="${escapeHtml(u)}"></option>`).join('');
    const unit=document.getElementById('importUnit'); if(unit && !unit.value) unit.value=MY_UNIT;
    modal.classList.add('show');
    this.preview();
    setTimeout(()=>document.getElementById('importText')?.focus(),80);
  },
  closeImport(){ const m=document.getElementById('importModal'); if(m)m.classList.remove('show'); },

  preview(){
    const box=document.getElementById('importPreview'); if(!box)return;
    const words=parseWordText(document.getElementById('importText')?.value||'');
    const unit=(document.getElementById('importUnit')?.value||'').trim()||MY_UNIT;
    words.forEach(w=>{ if(!w.unit || w.unit===MY_UNIT) w.unit=unit; });
    box.innerHTML= words.length
      ? `<div class="import-count">识别到 <b>${words.length}</b> 个单词，将归入「${escapeHtml(unit)}」</div>`+
        words.slice(0,12).map(w=>`<div class="import-row"><b>${escapeHtml(w.word)}</b><span>${escapeHtml(w.phonetic)}</span><span>${escapeHtml(w.pos)}</span><span>${escapeHtml(w.meaning||'—')}</span></div>`).join('')+
        (words.length>12?`<div class="import-more">…还有 ${words.length-12} 个</div>`:'')
      : '<div class="import-count muted">粘贴单词后这里会自动预览。每行一个词，支持「单词 释义」「单词,释义」「单词\t释义」和 JSON。</div>';
    return words;
  },

  async confirmImport(){
    const text=(document.getElementById('importText')?.value||'').trim();
    if(!text){ App.toast('请先粘贴单词内容'); return; }
    const words=parseWordText(text);
    if(!words.length){ App.toast('没有识别到有效单词，请检查格式'); return; }
    const unit=(document.getElementById('importUnit')?.value||'').trim()||MY_UNIT;
    words.forEach(w=>{ if(!w.unit || w.unit===MY_UNIT) w.unit=unit; });

    const append=document.getElementById('importModeAppend')?.checked !== false;
    const map=new Map();
    if(append) this.words.forEach(w=>map.set(w.word.toLowerCase(),w));
    words.forEach(w=>map.set(w.word.toLowerCase(),w));
    this.words=Array.from(map.values());

    if(!UNIT_NAMES.includes(unit)) UNIT_NAMES.push(unit);
    if(!state.settings.units.includes(unit)) state.settings.units.push(unit);
    this.saveLocal(); save(); refreshWords(); this.render();
    if(Sync.logged) await this.push();
    this.closeImport();
    const ta=document.getElementById('importText'); if(ta)ta.value='';
    App.toast('✅ 已导入 '+words.length+' 个单词'+(Sync.logged?'并同步到云端':'（本机保存）'));
  },

  remove(i){
    if(!confirm('删除「'+this.words[i].word+'」？')) return;
    this.words.splice(i,1); this.saveLocal(); refreshWords(); this.render();
    if(Sync.logged) this.push();
  },

  async clear(){
    if(!this.words.length){ App.toast('我的词库已是空的'); return; }
    if(!confirm('确定清空我的词库全部 '+this.words.length+' 个单词吗？')) return;
    this.words=[]; this.saveLocal(); refreshWords(); this.render();
    if(Sync.logged) await this.push();
    App.toast('我的词库已清空');
  },

  exportMy(){
    const blob=new Blob([JSON.stringify({words:this.words},null,2)],{type:'application/json'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
    a.download='书词破_我的词库_'+todayStr()+'.json'; a.click();
    App.toast('我的词库已导出');
  },

  importFile(input){
    const f=input.files&&input.files[0]; if(!f)return;
    const r=new FileReader();
    r.onload=()=>{ const m=document.getElementById('importModal'); if(m)m.classList.add('show'); const ta=document.getElementById('importText'); if(ta)ta.value=String(r.result||''); this.preview(); };
    r.readAsText(f); input.value='';
  }
};

/* ==================== 添加到主屏幕：全浏览器引导 ==================== */
const InstallGuide = {
  /* 各浏览器「添加到桌面」入口对照表：[环境key, 名称, 操作路径] */
  BROWSERS:[
    ['huawei','华为 / 荣耀浏览器','底部中间「≡」→ 点「添加到桌面」'],
    ['xiaomi','小米 / OPPO / vivo 自带浏览器','底部「≡」→ 点「添加到桌面」'],
    ['qq','QQ 浏览器','底部「≡」→「添加到桌面」（有的版本叫「发送到桌面」）'],
    ['quark','夸克','底部「≡」→「添加到桌面」'],
    ['uc','UC 浏览器','底部「≡」→「添加到桌面」'],
    ['chrome','Chrome','右上角「⋮」→「添加到主屏幕」或「安装应用」'],
    ['edge','Edge','底部「⋯」→「添加到手机」'],
    ['safari','Safari（iPhone / iPad）','底部「分享」按钮（方框+箭头）→「添加到主屏幕」'],
    ['firefox','Firefox','右上角「⋮」→「安装」或「添加到主屏幕」']
  ],
  bname(key){
    const r=this.BROWSERS.find(b=>b[0]===key);
    return r ? r[1].replace(/（.*?）/g,'') : '手机浏览器';
  },
  detect(){
    const ua = navigator.userAgent.toLowerCase();
    const ios = /iphone|ipad|ipod/.test(ua);
    const android = /android/.test(ua);
    // 1) 先在壳里？App 内置浏览器都装不了，必须先跳到系统浏览器
    let shell = '';
    if(/wxwork/.test(ua)) shell = '企业微信';
    else if(/micromessenger/.test(ua)) shell = '微信';
    else if(/weibo/.test(ua)) shell = '微博';
    else if(/douyin|aweme/.test(ua)) shell = '抖音';
    else if(/alipay/.test(ua)) shell = '支付宝';
    else if(/dingtalk/.test(ua)) shell = '钉钉';
    else if(/lark|feishu/.test(ua)) shell = '飞书';
    else if(/baiduboxapp/.test(ua)) shell = '百度';
    else if(/toutiao|newsarticle/.test(ua)) shell = '今日头条';
    else if(/xhsdiscover/.test(ua)) shell = '小红书';
    else if(/(^|\s)qq\/[0-9]/.test(ua)) shell = 'QQ';
    // 2) 认浏览器（含 Chrome 内核的判断要排在 chrome 前面）
    let br = '';
    if(/huaweibrowser|honorbrowser|hbpc/.test(ua)) br = 'huawei';
    else if(/quark/.test(ua)) br = 'quark';
    else if(/ucbrowser|uc web/.test(ua)) br = 'uc';
    else if(/mqqbrowser|qqbrowser/.test(ua)) br = 'qq';
    else if(/edga\/|edgios|edg\//.test(ua)) br = 'edge';
    else if(/firefox|fxios/.test(ua)) br = 'firefox';
    else if(/miuibrowser|xiaomi|oppobrowser|vivobrowser|heytapbrowser/.test(ua)) br = 'xiaomi';
    else if(/chrome|crios/.test(ua)) br = 'chrome';
    else if(ios) br = 'safari';

    const addSteps = ios
      ? ['点底部中间的「分享」按钮（方框 + 向上箭头）',
         '在列表里向下滑，点「添加到主屏幕」',
         '右上角点「添加」，回到桌面就能看到「书词破」']
      : ['点浏览器底部中间或右上角的菜单按钮（≡ 或 ⋮）',
         '在菜单里点「添加到桌面」，部分版本叫「添加到主屏幕」「安装应用」',
         '给快捷方式起名「书词破」，点确定',
         '回到桌面就能看到图标，点开是全屏的，和 App 一样'];

    const hl = br || (ios ? 'safari' : 'chrome');
    const tip = '装好之后再打开一次，桌面图标会显示成金色烟花炸开的 book 图案。';

    if(shell){
      return {env:'shell', name:shell, hl:'',
        warn:'先在浏览器里「分享」是没用的——那个面板只是把链接发给好友，里面永远不会有「添加到桌面」。要到浏览器自己的菜单里找。',
        s1: ios
          ? ['点右上角的「···」按钮',
             '选「在 Safari 中打开」；如果没有这一项，就点「复制链接」，然后打开 Safari 粘贴到地址栏']
          : ['点右上角的「···」按钮',
             '选「在浏览器打开」（华为手机一般会打开「华为浏览器」）'],
        s2: addSteps, tip: tip};
    }
    if(ios){
      return {env:'browser', name: this.bname(hl), hl:hl,
        s1:addSteps, tip:'只有 iPhone / iPad 上的浏览器才有「添加到主屏幕」，微信里打不开这个入口。'};
    }
    if(android){
      return {env:'browser', name:this.bname(hl), hl:hl, s1:addSteps, tip:tip};
    }
    return {env:'desktop', name:'电脑浏览器', hl:hl, s1:[
      '点地址栏右侧的安装图标（⊕ 或小显示器图标）',
      '或点右上角「⋮」→「安装应用 / 添加到主屏幕」',
      '安装后会出现在桌面或开始菜单，可独立窗口全屏打开'
    ], tip:'Edge、Chrome 都支持；装好后和本地 App 一样，没有地址栏。'};
  },
  open(){
    const g=this.detect();
    const box=document.getElementById('installBody');
    if(!box) return;
    const titleEl=document.querySelector('#installModal .modal-head h3');
    if(titleEl) titleEl.textContent=/iphone|ipad|ipod/i.test(navigator.userAgent)?'📲 添加到主屏幕':'📲 添加到桌面';
    let n=0;
    const list=arr=>'<ol class="guide-steps">'+arr.map(s=>{n++;return '<li><span>'+n+'</span>'+escapeHtml(s)+'</li>';}).join('')+'</ol>';
    let html='<p class="muted">检测到你正在使用 <b>'+escapeHtml(g.name)+'</b>，按下面步骤就能把「书词破」放到桌面，像 App 一样全屏打开：</p>';
    if(g.warn) html+='<div class="guide-warn">⚠️ '+escapeHtml(g.warn)+'</div>';
    if(g.env==='shell'){
      html+='<div class="guide-stage">第一步 · 换成系统浏览器</div>'+list(g.s1)+
            '<div class="guide-stage">第二步 · 在浏览器里添加到桌面</div>'+list(g.s2);
    }else{
      html+=list(g.s1);
    }
    if(g.env!=='desktop'){
      html+='<details class="guide-more"><summary>找不到菜单按钮？各浏览器入口对照</summary><div class="guide-table">'+
        this.BROWSERS.map(b=>'<div class="guide-row'+(b[0]===g.hl?' hl':'')+'"><b>'+escapeHtml(b[1])+'</b><span>'+escapeHtml(b[2])+'</span></div>').join('')+
        '</div></details>';
    }
    if(g.tip) html+='<div class="guide-tip">💡 '+escapeHtml(g.tip)+'</div>';
    box.innerHTML=html+'<div class="guide-quick">'+
        '<div class="guide-quick-title">🔊 发音方式 <small>切换后会自动同步到你的其它设备</small></div>'+
        '<div class="tts-modes guide-tts">'+
          '<button data-tts-mode="auto" onclick="App.setTtsMode(\'auto\')">自动</button>'+
          '<button data-tts-mode="online" onclick="App.setTtsMode(\'online\')">在线</button>'+
          '<button data-tts-mode="local" onclick="App.setTtsMode(\'local\')">本地</button>'+
        '</div>'+
        '<p class="guide-quick-hint">在微信、QQ、抖音等 App 内打开时推荐选「在线」，发音走网络音频，兼容性最好。</p>'+
        '<div class="guide-btn-row">'+
          '<button class="btn btn-primary guide-install-btn" onclick="InstallGuide.quickInstall()">📲 一键添加 / 同步到桌面</button>'+
          '<button class="btn btn-ghost" onclick="InstallGuide.copyLink()">🔗 复制链接</button>'+
        '</div>'+
      '</div>';
    document.querySelectorAll('#installBody [data-tts-mode]').forEach(b=>b.classList.toggle('active',b.dataset.ttsMode===(state.settings.ttsMode||'auto')));
    const nb=document.getElementById('installNativeBtn'); if(nb) nb.style.display=Content.installPrompt?'inline-flex':'none';
    document.getElementById('installModal').classList.add('show');
  },
  // 复制当前链接：App 内浏览器里最容易走的一步
  copyLink(){
    const url=location.href;
    const done=()=>App.toast('链接已复制，粘到系统浏览器地址栏打开，再用浏览器菜单「添加到桌面」');
    const fallback=()=>{
      const ta=document.createElement('textarea'); ta.value=url;
      ta.style.position='fixed'; ta.style.top='-1000px'; ta.style.opacity='0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0,url.length);
      try{ document.execCommand('copy'); done(); }
      catch(e){ App.toast('复制失败，请长按地址栏手动复制'); }
      document.body.removeChild(ta);
    };
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done).catch(fallback);
    else fallback();
  },
  // 一键安装：原生安装可用就直接装；否则复制链接并给出准确的下一步
  quickInstall(){
    if(Content.installPrompt){ Content.install(); return; }
    const g=this.detect();
    if(g.env==='shell'){
      this.copyLink();
      setTimeout(()=>App.toast('已复制。点右上角「···」→「在浏览器打开」，再粘贴即可'), 2200);
      return;
    }
    if(g.env==='browser'){
      App.toast('这台手机的系统不支持一键装，请按上面步骤用浏览器菜单添加');
      return;
    }
    App.toast('请点地址栏右侧的安装图标，或用右上角「⋮」菜单安装');
  }
};

/* ==================== 键盘快捷键 ==================== */
document.addEventListener('keydown',e=>{
  const page=document.querySelector('.page.active');
  if(page && page.id==='page-study'){
    if(e.code==='Space'){ e.preventDefault(); App.nextCard(); }
    if(e.key==='ArrowRight') App.swipeRight();
    if(e.key==='ArrowLeft') App.swipeLeft();
    if(e.key==='Enter' && session.answered) App.nextCard();
    const k=e.key.toUpperCase();
    if('ABCD'.includes(k) && !session.answered){
      const opts=document.querySelectorAll('#studyOptions .opt');
      const i='ABCD'.indexOf(k); if(opts[i]) App.answer(opts[i]);
    }
  }
  if(page && page.id==='page-quiz' && quiz.active && !quiz.answered){
    const k=e.key.toUpperCase();
    if(['A','B','C','D'].includes(k)&&quiz.mode!=='spell'){
      const opts=document.querySelectorAll('.opt');
      const i='ABCD'.indexOf(k); if(opts[i])App.checkOpt(opts[i]);
    }
  }
  if(page && page.id==='page-vtest' && VTest.active && !VTest.answered){
    const k=e.key.toUpperCase();
    if(['A','B','C','D'].includes(k)){
      const opts=document.querySelectorAll('#vtOptions .opt');
      const i='ABCD'.indexOf(k); if(opts[i]) VTest.choose(opts[i]);
    }
  }
  if(e.key==='Escape'){ Detail.close(); }
});

/* ==================== 词汇量测试（分级抽样 · 估算词汇量） ==================== */
const VTest = {
  active:false, q:[], idx:0, right:0, answered:false, per:3,
  // 各级满分对应的累计词汇量阈值（共 6 级，由易到难）
  TH:[1000,2000,3200,4500,6000,8000],
  LEVEL_NAME:['小学','初中','高中','四级','六级','考研+'],
  start(){
    const byUnit={};
    activeWords().forEach(w=>{ (byUnit[w.unit]=byUnit[w.unit]||[]).push(w); });
    const units=UNIT_NAMES.filter(u=>byUnit[u]&&byUnit[u].length>=4);
    if(units.length<2){ App.toast('词库单元太少，无法测试'); return; }
    const all=activeWords();
    const qs=[];
    units.forEach((u,li)=>{
      sample(byUnit[u],Math.min(this.per,byUnit[u].length)).forEach(w=>{
        const distract=sample(all.filter(x=>x.word!==w.word&&String(x.meaning||'').split(/[；;]/)[0].trim()!==String(w.meaning||'').split(/[；;]/)[0].trim()),3);
        const opts=shuffle([w].concat(distract).map(x=>({w:x.word,m:String(x.meaning||'').split(/[；;]/)[0].trim()})));
        qs.push({w:w,opts:opts,level:li});
      });
    });
    this.q=shuffle(qs); this.idx=0; this.right=0; this.answered=false; this.active=true;
    this.byLevel=units.map(()=>({r:0,t:0}));
    this.missed=[];
    document.getElementById('vtModes').style.display='none';
    document.getElementById('vtBody').style.display='block';
    document.getElementById('vtResult').style.display='none';
    this.show();
  },
  show(){
    const item=this.q[this.idx]; if(!item) return this.finish();
    this.answered=false;
    const lv=item.level;
    document.getElementById('vtBadge').textContent='难度 '+(lv+1)+' · '+this.LEVEL_NAME[lv];
    document.getElementById('vtIdx').textContent=this.idx+1;
    document.getElementById('vtTotal').textContent=this.q.length;
    document.getElementById('vtBar').style.width=(this.idx/this.q.length*100)+'%';
    document.getElementById('vtQuestion').textContent=item.w.word;
    document.getElementById('vtSub').textContent=item.w.phonetic||'';
    document.getElementById('vtOptions').innerHTML=item.opts.map((o,i)=>
      '<button class="opt" data-i="'+i+'" onclick="VTest.choose(this)"><i>'+'ABCD'[i]+'</i><span>'+escapeHtml(o.m)+'</span></button>').join('');
    document.getElementById('vtFeedback').innerHTML='';
    document.getElementById('vtFeedback').className='quiz-feedback';
    document.getElementById('vtFooter').innerHTML='';
  },
  choose(el){
    if(this.answered) return;
    this.answered=true;
    const item=this.q[this.idx];
    const i=Number(el.dataset.i);
    const ok=item.opts[i].w===item.w.word;
    if(ok) this.right++;
    else if(this.missed.indexOf(item.w.word)<0) this.missed.push(item.w.word);
    const bl=this.byLevel[item.level]; bl.t++; if(ok) bl.r++;
    document.querySelectorAll('#vtOptions .opt').forEach((b,bi)=>{
      if(item.opts[bi].w===item.w.word) b.classList.add('right');
      else if(bi===i) b.classList.add('wrong');
    });
    const fb=document.getElementById('vtFeedback');
    fb.className='quiz-feedback '+(ok?'good':'bad');
    fb.innerHTML=(ok?'✓ 答对':'✗ 答错')+'<span class="fb-detail">'+escapeHtml(item.w.word)+' — '+escapeHtml(item.w.meaning||'')+'</span>';
    document.getElementById('vtFooter').innerHTML='<button class="btn btn-primary" onclick="VTest.next()">'+(this.idx===this.q.length-1?'查看估算结果 →':'下一题 →')+'</button>';
    speak(item.w.word);
  },
  next(){
    this.idx++;
    if(this.idx>=this.q.length) this.finish();
    else this.show();
  },
  estimate(){
    let vocab=0, prev=0, passed=0;
    this.byLevel.forEach((b,i)=>{
      const ratio=b.t?(b.r/b.t):0;
      vocab += ratio*(this.TH[i]-prev);
      prev=this.TH[i];
      if(ratio>=0.5) passed=i+1;
    });
    vocab=Math.max(300,Math.min(8000,Math.round(vocab/50)*50));
    const name=vocab<1500?'小学':vocab<2500?'初中':vocab<3500?'高中':vocab<4500?'四级':vocab<6000?'六级':'考研及以上';
    return {vocab:vocab,name:name,passed:passed};
  },
  finish(){
    this.active=false;
    const est=this.estimate();
    const vt=state.vtest;
    vt.history.unshift({v:est.vocab,n:est.name,p:est.passed,r:this.right,t:this.q.length,at:Date.now()});
    vt.history=vt.history.slice(0,12);
    vt.best=Math.max(vt.best||0,est.vocab);
    vt.last=est.vocab;
    save();
    document.getElementById('vtBody').style.display='none';
    const r=document.getElementById('vtResult'); r.style.display='block';
    const pct=Math.round(this.right/this.q.length*100);
    const emoji=est.vocab>=6000?'🏆':est.vocab>=4500?'🎓':est.vocab>=3200?'👍':est.vocab>=2000?'💪':'📚';
    const prev=vt.history[1];
    const delta=prev?est.vocab-prev.v:null;
    const bars=this.byLevel.map((b,i)=>{
      const ratio=b.t?Math.round(b.r/b.t*100):0;
      return '<div class="vt-lv"><span>L'+(i+1)+' '+this.LEVEL_NAME[i]+'</span><div class="vt-lv-bar"><i style="width:'+ratio+'%"></i></div><b>'+b.r+'/'+b.t+'</b></div>';
    }).join('');
    r.innerHTML='<div class="vt-score"><div class="vt-emoji">'+emoji+'</div>'+
      '<div class="vt-num">'+est.vocab+'</div><div class="vt-label">估算词汇量 · '+est.name+'水平</div>'+
      '<div class="vt-meta">答对 '+this.right+'/'+this.q.length+'（'+pct+'%）'+
      (delta===null?'':' · <span class="'+(delta>=0?'up':'down')+'">'+(delta>=0?'↑ +':'↓ ')+delta+' 较上次</span>')+'</div></div>'+
      '<div class="vt-levels">'+bars+'</div>'+
      this.missedHtml()+
      '<div class="vt-hint">基于本书 '+activeWords().length+' 词的分级抽样估算，仅供了解相对水平，非精确词汇量。</div>'+
      '<div class="vt-actions"><button class="btn btn-ghost" onclick="VTest.quit()">返回</button>'+
      '<button class="btn btn-primary" onclick="VTest.start()">再测一次</button></div>';
    this.render();
    setTimeout(()=>Badge.check(),700);
  },
  missedHtml(){
    if(!this.missed.length) return '<div class="vt-missed"><div class="vt-missed-head"><b>🎉 全部答对</b></div><div class="vt-missed-note">这次抽到的词都认识了，很棒！</div></div>';
    const rows=this.missed.slice(0,12).map(word=>{
      const w=visibleWords().find(x=>x.word===word)||{word:word,meaning:''};
      const p=getProg(w);
      return '<div class="vt-miss-row"><button class="vt-miss-word" onclick="Detail.open(\''+escapeHtml(word)+'\')">'+
        '<b>'+escapeHtml(word)+'</b><span>'+escapeHtml(String(w.meaning||'').split(/[；;]/)[0].trim())+'</span></button>'+
        '<button class="vt-miss-star'+(p&&p.starred?' on':'')+'" onclick="VTest.starMissed(\''+escapeHtml(word)+'\')" title="加入生词本">'+(p&&p.starred?'★':'☆')+'</button></div>';
    }).join('');
    return '<div class="vt-missed"><div class="vt-missed-head"><b>📌 答错的词 · '+this.missed.length+'</b>'+
      '<button class="vt-missed-all" onclick="VTest.starAll()">全部收藏</button></div>'+
      '<div class="vt-missed-list">'+rows+'</div>'+
      '<div class="vt-missed-note">点单词看完整词条，点 ☆ 加入生词本重点复习</div></div>';
  },
  starMissed(word){
    const p=ensureProg(word); p.starred=!p.starred; save();
    App.toast(p.starred?'已加入生词本 ⭐':'已从生词本取消');
    const btn=document.querySelector('#vtResult .vt-miss-star[onclick*="'+CSS.escape(word)+'"]');
    if(btn){ btn.textContent=p.starred?'★':'☆'; btn.classList.toggle('on',!!p.starred); }
  },
  starAll(){
    this.missed.forEach(word=>{ const p=ensureProg(word); p.starred=true; });
    save(); App.toast('已把 '+this.missed.length+' 个词加入生词本 ⭐');
    document.querySelectorAll('#vtResult .vt-miss-star').forEach(b=>{ b.textContent='★'; b.classList.add('on'); });
  },
  quit(){
    this.active=false;
    document.getElementById('vtBody').style.display='none';
    document.getElementById('vtResult').style.display='none';
    document.getElementById('vtModes').style.display='block';
    this.render();
  },
  render(){
    const box=document.getElementById('vtHistory'); if(!box) return;
    const h=state.vtest.history||[];
    const best=document.getElementById('vtBest'); if(best) best.textContent=state.vtest.best||0;
    if(!h.length){ box.innerHTML='<div class="vt-empty">还没有测试记录，点「开始测试」了解一下自己的词汇量吧</div>'; return; }
    const vals=h.slice().reverse().map(x=>x.v);
    const max=Math.max.apply(null,vals.concat([8000]));
    const pts=vals.map((v,i)=>{const x=(i/Math.max(1,vals.length-1))*100;const y=100-(v/max)*100;return x+','+y;}).join(' ');
    const dots=vals.map((v,i)=>{const x=(i/Math.max(1,vals.length-1))*100;const y=100-(v/max)*100;return '<i class="st-dot" style="left:'+x+'%;top:'+y+'%"></i>';}).join('');
    box.innerHTML='<div class="vt-chart"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="'+pts+'" fill="none" stroke="var(--blue,#3B76F0)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>'+dots+'</div>'+
      '<div class="vt-hist-list">'+h.slice(0,5).map(x=>{
        const d=new Date(x.at);
        return '<div><span>'+(d.getMonth()+1)+'/'+d.getDate()+'</span><b>'+x.v+'</b><em>'+escapeHtml(x.n)+' · '+x.r+'/'+x.t+'</em></div>';
      }).join('')+'</div>';
  }
};

/* ==================== 词云首页 / 训练场 / 一起背 ==================== */
Object.assign(App, {
  renderWordHome(){
    const aw=activeWords(), today=getToday(), goal=state.settings.dailyGoal;
    const learned=todayNewCount(), due=dueWords().length;
    const mastered=aw.filter(w=>isMastered(w)).length;
    const streak=this.calcStreak();
    const set=(id,v)=>{const e=document.getElementById(id); if(e) e.textContent=v;};
    set('whStreak',streak); set('whCoins',state.coins);
    set('wbkNo', String(Math.max(1,state.settings.units.length?1:1)).padStart(2,'0'));
    set('wbkName','读写教程2');
    set('wbkCount',mastered+' / '+aw.length+' 词');
    const bar=document.getElementById('wbkBar'); if(bar) bar.style.width=Math.round(aw.length?mastered/aw.length*100:0)+'%';
    set('wbkNewN',learned+'/'+goal+' 词');
    set('wbkDueN',due+' 待复习');
    set('wbkLevelN',Levels.totalStars()+' ★');
    set('whAvatar',(state.settings.nickname||'词').charAt(0));
    this.renderBanner();
    this.renderWordResume();
    this.renderWordCloud();
  },
  // 功能上线横幅：每天最多提醒一次，点了直接进训练
  renderBanner(){
    const b=document.getElementById('whBanner'); if(!b) return;
    let off='';
    try{ off=localStorage.getItem('shucizhan_banner_off')||''; }catch(e){}
    if(off===todayStr()){ b.style.display='none'; return; }
    b.style.display='flex';
  },
  // 词云首页的「继续上次学习」提示条
  renderWordResume(){
    const box=document.getElementById('whResume'); if(!box) return;
    const info=this.resumeInfo();
    const page=document.getElementById('page-word');
    if(page) page.classList.toggle('has-resume',!!info);
    if(!info){ box.style.display='none'; return; }
    box.style.display='flex';
    const sub=document.getElementById('whResumeSub');
    if(sub) sub.textContent='已完成 '+info.done+' / '+info.total+' 词 · 点击继续';
  },
  // 词云首页的「任务」入口：回到学习首页并定位到今日任务
  openTasks(){
    this.go('home');
    window.setTimeout(()=>{
      const card=document.getElementById('dailyTasks');
      if(card && card.scrollIntoView) card.scrollIntoView({behavior:'smooth',block:'center'});
    },260);
  },
  renderWordCloud(){
    const box=document.getElementById('whCloud'); if(!box) return;
    const pool=activeWords().filter(w=>w&&w.word);
    let list=sample(pool,14);
    if(list.length<6) list=pool.slice(0,14);
    if(!list.length){ box.innerHTML='<div class="wc-empty">先去词书添加单词吧</div>'; return; }
    // 环形布局 + 轻微抖动，形成词云关系图
    const cx=50, cy=50, R=34;
    const nodes=list.map((w,i)=>{
      const ang=(i/list.length)*Math.PI*2 - Math.PI/2;
      const rr=R*(i%3===0?0.78:(i%3===1?1:0.9));
      const x=cx+Math.cos(ang)*rr, y=cy+Math.sin(ang)*rr*0.82;
      const sz=13+(w.word.length>7?0:2)+(i%4===0?3:0);
      return {w,x,y,sz};
    });
    let lines='';
    nodes.forEach((n,i)=>{
      const a=nodes[(i+1)%nodes.length], b=nodes[(i+3)%nodes.length];
      lines+='<line x1="'+n.x+'" y1="'+n.y+'" x2="'+a.x+'" y2="'+a.y+'"/>'+
             '<line x1="'+n.x+'" y1="'+n.y+'" x2="'+b.x+'" y2="'+b.y+'"/>';
    });
    box.innerHTML='<svg viewBox="0 0 100 100" preserveAspectRatio="none" class="wc-lines">'+lines+'</svg>'+
      nodes.map((n,i)=>'<button class="wc-node wc-n'+(i%5)+'" style="left:'+n.x+'%;top:'+n.y+'%;font-size:'+n.sz+'px;animation-delay:'+(i*0.13)+'s" onclick="event.stopPropagation();Detail.open(\''+escapeHtml(n.w.word)+'\')">'+escapeHtml(n.w.word)+'</button>').join('');
  },
  renderArena(){
    const set=(id,v)=>{const e=document.getElementById(id); if(e) e.textContent=v;};
    set('arenaCoins',state.coins);
    set('arenaWrongN',this.wrongWords().length+' 词待攻克');
    const g=state.games;
    set('gStandBest',g.stand?('最高 '+g.stand+' 关'):'');
    set('gGrabBest',g.grab?('最高 '+g.grab+' 分'):'');
    set('gBattleRec',(g.battle.win+g.battle.lose)?(g.battle.win+'胜'+g.battle.lose+'负'):'');
    set('gMatchBest',g.match?('最佳 '+g.match+' 秒'):'');
    set('gSynoBest',g.syno?('最高 '+g.syno+' 分'):'');
  },
  renderTogether(){
    const set=(id,v)=>{const e=document.getElementById(id); if(e) e.textContent=v;};
    set('tgMy',activeWords().filter(w=>isMastered(w)).length+' 词已掌握');
    set('tgBadge',Object.keys(state.badges).length+' 枚徽章');
    StudyGroup.render();
    StudyGroup.load();
  },
  wrongDrill(){
    const wrong=this.wrongWords();
    if(!wrong.length){ this.toast('错题本是空的，先去学习吧'); return; }
    this.startQuiz('en2cn', sample(wrong, Math.min(10,wrong.length)));
  }
});

/* ---------- AI 抽背 / 自检 ---------- */
const Recite = {
  list: [], idx: 0, right: 0,
  open(){
    this.list=sample(activeWords(),10); this.idx=0; this.right=0;
    if(this.list.length<4){ App.toast('词库不足，至少需要 4 个单词'); return; }
    Games.show('AI 抽背');
    this.card();
  },
  card(){
    if(this.idx>=this.list.length){
      App.toast('抽背完成：'+this.right+'/'+this.list.length+' 记住了');
      const pct=this.list.length?Math.round(this.right/this.list.length*100):0;
      Games.body('<div class="rc-done"><div class="rc-done-emoji">'+(pct>=80?'🎉':'💪')+'</div><b>记住 '+this.right+' / '+this.list.length+'</b><span>正确率 '+pct+'%</span></div>');
      Games.foot('<button class="btn btn-primary" onclick="Recite.open()">再来一组</button><button class="btn btn-ghost" onclick="Games.close()">结束</button>');
      return;
    }
    const w=this.list[this.idx]; speak(w.word);
    Games.headScore((this.idx+1)+'/'+this.list.length);
    Games.body('<div class="rc-card"><div class="rc-word">'+escapeHtml(w.word)+'</div><div class="rc-phon">'+escapeHtml(w.phonetic||'')+'</div>'+
      '<div class="rc-mean" id="rcMean" style="display:none">'+escapeHtml(w.meaning||'')+'</div>'+
      '<button class="btn btn-ghost btn-sm" onclick="Recite.reveal()">👀 看释义</button></div>'+
      '<div class="rc-hint">先在心里说出意思，再点下面的按钮自评</div>');
    Games.foot('<button class="rc-btn rc-no" onclick="Recite.rate(false)">😵 没记住</button><button class="rc-btn rc-yes" onclick="Recite.rate(true)">😎 记住了</button>');
  },
  reveal(){ const e=document.getElementById('rcMean'); if(e){e.style.display='block';e.parentNode.querySelector('button').style.display='none';} },
  rate(ok){
    const w=this.list[this.idx]; if(!w) return;
    const p=countLearning(w.word);
    if(ok){this.right++; p.correct++; p.level=Math.min(7,(p.level||0)+1); state.coins=App.coins()+3;}
    else {p.level=Math.max(0,(p.level||0)-1); p.wrong=(p.wrong||0)+1;}
    p.due=Date.now()+INTERVALS[Math.min(p.level,INTERVALS.length-1)]*DAY;
    save(); this.idx++; App.updateChrome(); this.card();
  },
  selfCheck(){ this.open(); }
};

/* ==================== 闯关地图：词书切关 + 星级 + 解锁 ==================== */
/* 规则：
   1) 词书按单元顺序、单元内按词序切关，每关 LEVEL_SIZE 个词
   2) 第 1 关默认解锁；同一单元内，上一关拿到 ≥1 星后解锁下一关
   3) 下一单元的第一关：需要上一单元累计星数 ≥ 该单元关卡数（平均每关至少 1 星）
   4) 星级：全对 3 星，正确率 ≥80% 2 星，≥60% 1 星，否则 0 星（未通关，可重打）
   5) 只取最高成绩，重打只升星不降星 */
const LEVEL_SIZE = 10;
const Levels = {
  cache: null,
  // 生成当前可见词表的关卡表
  build(){
    const units=(state.settings.units&&state.settings.units.length?state.settings.units:UNIT_NAMES).slice();
    const aw=activeWords();
    const out=[];
    units.forEach((u,ui)=>{
      const ws=aw.filter(w=>w.unit===u);
      for(let i=0;i<ws.length;i+=LEVEL_SIZE){
        const chunk=ws.slice(i,i+LEVEL_SIZE);
        out.push({ unit:u, ui:ui, no:out.length+1, key:u+'#'+Math.floor(i/LEVEL_SIZE), words:chunk, size:chunk.length });
      }
    });
    this.cache=out;
    return out;
  },
  list(){ if(!this.cache) this.build(); return this.cache; },
  invalidate(){ this.cache=null; },
  rec(key){ return (state.levels&&state.levels[key])||{stars:0,best:0,at:0,detail:{}}; },
  starsOf(key){ return this.rec(key).stars||0; },
  // 记录某个词在本关是否答对过（答对过就一直算掌握）
  markResult(key, word, ok){
    if(!key||!word) return;
    const rec=this.rec(key);
    const det=Object.assign({}, rec.detail||{});
    if(ok) det[word]=true;
    else if(det[word]!==true) det[word]=false;
    rec.detail=det;
    state.levels[key]=rec;
  },
  // 本关掌握率：每个词按「最好一次」算，重打错词可以补上来
  accuracy(key, words){
    const det=(this.rec(key).detail)||{};
    const list=words&&words.length?words:[];
    if(!list.length) return 0;
    let ok=0;
    list.forEach(w=>{ if(det[w.word]===true) ok++; });
    return Math.round(ok/list.length*100);
  },
  // 本关还没掌握的词
  weakWords(key){
    const L=this.list().find(x=>x.key===key);
    if(!L) return [];
    const det=(this.rec(key).detail)||{};
    return L.words.filter(w=>det[w.word]!==true);
  },
  // 关卡的全局序号（1 起）
  noOf(key){
    const L=this.list();
    const x=L.find(v=>v.key===key);
    return x? x.no : 0;
  },
  // 某关是否解锁
  unlocked(key){
    const L=this.list();
    const i=L.findIndex(x=>x.key===key);
    if(i<0) return false;
    if(i===0) return true;
    const cur=L[i], prev=L[i-1];
    if(prev.ui!==cur.ui){
      // 跨单元：上一单元要平均每关至少 1 星
      const prevUnit=L.filter(x=>x.ui===prev.ui);
      const stars=prevUnit.reduce((a,x)=>a+this.starsOf(x.key),0);
      return stars>=prevUnit.length;
    }
    return this.starsOf(prev.key)>=1;
  },
  // 解锁下一单元还差几颗星
  unitNeed(ui){
    const L=this.list();
    const prevUnit=L.filter(x=>x.ui===ui-1);
    if(!prevUnit.length) return 0;
    const stars=prevUnit.reduce((a,x)=>a+this.starsOf(x.key),0);
    return Math.max(0,prevUnit.length-stars);
  },
  totalStars(){ return this.list().reduce((a,x)=>a+this.starsOf(x.key),0); },
  cleared(){ return this.list().filter(x=>this.starsOf(x.key)>=1).length; },
  // 关卡结算：写入星级
  settle(key, acc){
    const stars=acc>=95?3:(acc>=80?2:(acc>=60?1:0));
    const old=this.rec(key);
    const best=Math.max(old.best||0, acc||0);
    const st=Math.max(old.stars||0, stars);
    state.levels[key]={ stars:st, best:best, at:Date.now(), detail:Object.assign({}, old.detail||{}) };
    save();
    this.invalidate();
    return stars;
  },
  render(){
    const box=document.getElementById('lvMap');
    if(!box) return;
    const L=this.list();
    if(!L.length){ box.innerHTML='<div class="lv-empty">当前词书里还没有词，先去单词本添加吧</div>'; return; }
    const total=this.totalStars(), max=L.length*3;
    const head=document.getElementById('lvSummary');
    if(head) head.innerHTML='<b>'+total+'</b><span>/ '+max+' 星</span><i>'+this.cleared()+'/'+L.length+' 关</i>';
    let html='';
    const units=[];
    L.forEach(x=>{ if(!units.some(u=>u.unit===x.unit)) units.push({unit:x.unit,ui:x.ui,levels:[]}); });
    units.forEach(u=>{
      const ls=L.filter(x=>x.unit===u.unit);
      const us=ls.reduce((a,x)=>a+this.starsOf(x.key),0);
      const unlocked=u.ui===0?true:(this.list().filter(x=>x.ui===u.ui-1).reduce((a,x)=>a+this.starsOf(x.key),0)>=this.list().filter(x=>x.ui===u.ui-1).length);
      const need=this.unitNeed(u.ui);
      html+='<div class="lv-unit'+(unlocked?'':' locked')+'">'+
        '<div class="lv-unit-head"><b>'+escapeHtml(String(u.unit).replace(UNIT_PREFIX+' ',''))+'</b>'+
          '<span>'+ls.filter(x=>this.starsOf(x.key)>=1).length+'/'+ls.length+' 关 · ★'+us+'</span>'+
          (unlocked?'':'<em>还差 '+need+' 星解锁</em>')+'</div>'+
        '<div class="lv-path">'+ls.map(x=>this.node(x)).join('')+'</div></div>';
    });
    box.innerHTML=html;
  },
  // 单个关卡节点
  node(x){
    const st=this.starsOf(x.key);
    const open=this.unlocked(x.key);
    const cls='lv-node'+(open?'':' locked')+(st>=1?' done':'');
    const stars=st>0?('★'.repeat(st)+'☆'.repeat(3-st)):'☆☆☆';
    const desc=st>=3?'全对通关':(st===2?'基本掌握':(st===1?'勉强过关':'还没通关'));
    return '<div class="'+cls+'" data-key="'+escapeHtml(x.key)+'" onclick="Levels.open(\''+escapeHtml(x.key)+'\')">'+
      '<div class="lv-inner">'+
        '<span class="lv-badge">'+(open?x.no:'🔒')+'</span>'+
        '<span class="lv-stars '+(st>=3?'gold':'')+'">'+stars+'</span>'+
      '</div>'+
      '<div class="lv-desc"><b>'+escapeHtml(String(x.unit).replace(UNIT_PREFIX+' ',''))+' · 第 '+x.no+' 关</b>'+
        '<span>'+x.size+' 词 · '+desc+'</span></div>'+
    '</div>';
  },
  // 点击关卡：已解锁则直接开练，未解锁给出提示
  open(key){
    const L=this.list().find(x=>x.key===key);
    if(!L){ App.toast('这一关已经不在当前词书里'); return; }
    if(!this.unlocked(key)){
      const prev=this.list().find(x=>x.key===key);
      const need=this.unitNeed(prev.ui);
      App.toast(need?('上一单元还差 '+need+' 颗星，先把前一单元打完'):'先通过前一关再解锁这一关');
      return;
    }
    App.startLevel(key);
  },
  // 找到下一关
  nextKey(key){
    const L=this.list();
    const i=L.findIndex(x=>x.key===key);
    if(i<0||i>=L.length-1) return '';
    return L[i+1].key;
  }
};

/* ---------- 今日任务 ---------- */
const Tasks = {
  list(){
    const t=getToday();
    const goal=state.settings.dailyGoal||20;
    const due=dueWords().length;
    const reviewTarget=Math.min(10,Math.max(due,1));
    return [
      { ico:'📖', name:'新学单词', cur:t.new||0, target:goal, done:(t.new||0)>=goal,
        act:'App.startStudy()', actText:'去学习' },
      { ico:'🔁', name:'复习巩固', cur:t.review||0, target:reviewTarget, done:(t.review||0)>=reviewTarget,
        skip: due===0 && (t.review||0)===0, act:'App.startReview()', actText:'去复习' },
      { ico:'✏️', name:'单词小测', cur:t.quizSets||0, target:1, done:(t.quizSets||0)>=1,
        act:"App.go('quiz')", actText:'去小测' }
    ];
  },
  render(){
    const box=document.getElementById('taskList'); if(!box) return;
    const items=this.list();
    const done=items.filter(i=>i.done).length;
    const sum=document.getElementById('taskSummary'); if(sum) sum.textContent=done+' / '+items.length+' 完成';
    box.innerHTML=items.map(i=>{
      const pct=Math.max(0,Math.min(100,Math.round((i.cur||0)/(i.target||1)*100)));
      const right=i.done? '<span class="ti-flag">✓ 已完成</span>'
        : (i.skip? '<span class="ti-flag skip">今日无到期词</span>'
        : '<button class="ti-go" onclick="'+i.act+'">'+i.actText+'</button>');
      return '<div class="task-item'+(i.done?' done':'')+(i.skip?' skip':'')+'">'+
        '<span class="ti-ico">'+i.ico+'</span>'+
        '<div class="ti-main"><div class="ti-top"><b>'+i.name+'</b>'+
          '<span class="ti-num">'+(i.skip?'—':(i.cur||0)+'/'+i.target)+'</span></div>'+
          '<div class="ti-bar"><i style="width:'+pct+'%"></i></div></div>'+right+'</div>';
    }).join('');
  },
  // 目标达成检查：每日目标达成奖励 20 铜板，只发一次
  check(){
    const t=getToday();
    const goal=state.settings.dailyGoal||20;
    if((t.new||0)>=goal && !t.goalReward){
      t.goalReward=true;
      state.coins=App.coins()+20;
      save();
      App.toast('🎯 今日新学目标达成，+20 铜板');
    }
    this.render();
    App.renderHome();
  }
};

/* ---------- 一起背：真实云端学习小组 ---------- */
const StudyGroup = {
  data:null, busy:false, pushTimer:null, err:'',
  myGroups(){ return Array.isArray(state.social.groups)?state.social.groups:[]; },
  boardTab:'group',
  setBoard(tab){
    this.boardTab=tab;
    const g=document.getElementById('tgTabGroup'), gl=document.getElementById('tgTabGlobal');
    if(g) g.classList.toggle('on',tab==='group');
    if(gl) gl.classList.toggle('on',tab==='global');
    this.render();
  },
  inGroup(id){ return this.myGroups().indexOf(Number(id))>=0; },
  logged(){ return !!(Cloud && Cloud.ready && Cloud.session); },
  stats(){
    const t=getToday();
    const u=Cloud && Cloud.user ? Cloud.user() : null;
    return {
      display_name:(u&&u.name)||'学习者',
      today_date:todayStr(),
      today_new:t.new||0,
      today_review:t.review||0,
      today_quiz:t.quizSets||0,
      streak:App.calcStreak(),
      total_words:activeWords().filter(w=>isMastered(w)).length
    };
  },
  async load(){
    if(!this.logged()){ this.render(); return; }
    if(this.busy) return;
    this.busy=true;
    try{
      this.data=await Cloud.listGroups();
      this.err='';
    }catch(e){ this.err=Cloud.errText(e); }
    finally{
      this.busy=false;
      // 全站日榜数据独立拉取，失败不影响小组列表
      try{ this.checkins=await Cloud.listCheckins(); }catch(e){ this.checkins=[]; }
      this.render();
    }
  },
  async create(name,slogan){
    if(!this.logged()){ App.toast('请先登录 WorkBuddy 账号'); return; }
    const n=String(name||'').trim();
    if(n.length<2){ App.toast('小组名称至少 2 个字'); return; }
    try{
      const g=await Cloud.createGroup(n,String(slogan||'').trim(),this.stats());
      if(g&&g.id) this.myGroups().push(Number(g.id));
      save();
      await this.load();
      App.toast('🎉 小组「'+n+'」创建成功');
    }catch(e){ App.toast('创建失败：'+Cloud.errText(e)); }
  },
  async join(id){
    if(!this.logged()){ App.toast('请先登录 WorkBuddy 账号'); return; }
    try{
      await Cloud.joinGroup(id,this.stats());
      if(!this.inGroup(id)) this.myGroups().push(Number(id));
      save();
      await this.load();
      App.toast('已加入小组，开始一起打卡吧');
    }catch(e){ App.toast('加入失败：'+Cloud.errText(e)); }
  },
  async leave(id){
    if(!this.logged()) return;
    try{
      await Cloud.leaveGroup(id);
      const idx=this.myGroups().indexOf(Number(id));
      if(idx>=0) this.myGroups().splice(idx,1);
      save();
      await this.load();
      App.toast('已退出该小组');
    }catch(e){ App.toast('退出失败：'+Cloud.errText(e)); }
  },
  // 学习后把今日成绩同步到小组（防抖，避免频繁写库）+ 每日打卡（全站日榜）
  push(){
    if(!this.logged()) return;
    clearTimeout(this.pushTimer);
    this.pushTimer=setTimeout(async()=>{
      try{ if(this.myGroups().length) for(const id of this.myGroups()) await Cloud.updateGroupProgress(id,this.stats()); }
      catch(e){}
      try{ await Cloud.saveCheckin(this.stats()); }catch(e){}
    },2000);
  },
  localBoard(){
    const mine=activeWords().filter(w=>isMastered(w)).length;
    const t=getToday();
    const peers=[
      {n:'小斩',v:Math.max(60,mine+47),s:0},
      {n:'词霸君',v:Math.max(40,mine+21),s:0},
      {n:'我',v:mine,s:(t.new||0)+(t.review||0),me:true},
      {n:'背词鸭',v:Math.max(10,mine-12),s:0},
      {n:'萌新',v:Math.max(3,mine-25),s:0}
    ];
    peers.sort((a,b)=>b.v-a.v);
    return peers.map((p,i)=>'<div class="tg-row'+(p.me?' me':'')+'"><span class="tg-rank">'+(i+1)+'</span>'+
      '<span class="tg-name">'+escapeHtml(p.n)+'</span>'+
      '<span class="tg-v">'+p.v+' 词</span></div>').join('');
  },
  render(){
    const listBox=document.getElementById('tgGroupList');
    const actBox=document.getElementById('tgGroupActions');
    const note=document.getElementById('tgGroupNote');
    const boardBox=document.getElementById('tgLeaderboard');
    const boardNote=document.getElementById('tgBoardNote');
    if(note) note.textContent=this.logged()?'已登录':'未登录';
    const tabs=document.getElementById('tgTabs');
    if(tabs) tabs.style.display=this.logged()?'flex':'none';
    if(!this.logged()){
      if(listBox) listBox.innerHTML='<div class="tg-login-tip">登录 WorkBuddy 账号，就能加入真实的学习小组，'+
        '和同学实时比谁背得多。<br><button class="btn btn-primary btn-sm" onclick="Sync.login()">使用 WorkBuddy 登录</button></div>';
      if(actBox) actBox.innerHTML='';
      if(boardNote) boardNote.textContent='本地示例';
      if(boardBox) boardBox.innerHTML=this.localBoard();
      return;
    }
    const data=this.data;
    if(!data){ if(listBox) listBox.innerHTML='<div class="tg-login-tip">正在加载小组…</div>'; return; }
    const groups=data.groups||[], members=data.members||[];
    const cnt={};
    members.forEach(m=>{ cnt[m.group_id]=(cnt[m.group_id]||0)+1; });
    if(listBox){
      if(this.err){ listBox.innerHTML='<div class="tg-login-tip">读取失败：'+escapeHtml(this.err)+'<br>'+
        '<button class="btn btn-ghost btn-sm" onclick="StudyGroup.load()">重试</button></div>'; }
      else if(!groups.length){ listBox.innerHTML='<div class="tg-login-tip">还没有公开小组，创建一个吧。</div>'; }
      else{
        listBox.innerHTML=groups.map(g=>{
          const mine=this.inGroup(g.id);
          const n=cnt[g.id]||0;
          return '<div class="tg-group'+(mine?' joined':'')+'">'+
            '<div class="tgg-main"><b>'+escapeHtml(g.name)+'</b>'+
              '<small>'+(g.slogan?escapeHtml(g.slogan)+' · ':'')+n+' 人在组</small></div>'+
            (mine? '<button class="btn btn-ghost btn-sm" onclick="StudyGroup.leave('+g.id+')">退出</button>'
                 : '<button class="btn btn-primary btn-sm" onclick="StudyGroup.join('+g.id+')">加入</button>')+
            '</div>';
        }).join('');
      }
    }
    if(actBox){
      actBox.innerHTML='<button class="btn btn-ghost btn-sm tg-create-toggle" onclick="StudyGroup.toggleCreate()">＋ 创建新小组</button>'+
        '<div class="tg-create'+(this._createOpen?' show':'')+'" id="tgCreate">'+
          '<input class="search-input" id="tgCreateName" placeholder="小组名称，如「晨读小队」" maxlength="16">'+
          '<input class="search-input" id="tgCreateSlogan" placeholder="一句口号（可留空）" maxlength="30">'+
          '<button class="btn btn-primary btn-sm" onclick="StudyGroup.create(document.getElementById(\'tgCreateName\').value,document.getElementById(\'tgCreateSlogan\').value)">创建</button>'+
        '</div>';
    }
    const myIds=this.myGroups();
    const mine=members.filter(m=>myIds.indexOf(Number(m.group_id))>=0);
    const meId=(Cloud.session&&Cloud.session.user&&Cloud.session.user.id)||'';
    const rowOf=(m,i)=>{
      const isMe=String(m.owner_id)===String(meId);
      const v=(m.today_new||0)+(m.today_review||0);
      return '<div class="tg-row'+(isMe?' me':'')+'"><span class="tg-rank">'+(i+1)+'</span>'+
        '<span class="tg-name">'+escapeHtml(m.display_name||'学习者')+'</span>'+
        '<span class="tg-v">'+v+' 词 · 🔥'+(m.streak||0)+'</span></div>';
    };
    if(this.boardTab==='global'){
      // 全站日榜：所有登录用户今天的学习量，没打卡的按 0 计
      const today=todayStr();
      const src=Array.isArray(this.checkins)?this.checkins:[];
      const rows=src.map(c=>({
        owner_id:c.owner_id,
        name:c.display_name||'学习者',
        v:(c.today_date===today)?((c.today_new||0)+(c.today_review||0)):0,
        streak:c.streak||0,
        checked:(c.today_date===today)
      })).sort((a,b)=>(b.v-a.v)||(b.streak-a.streak));
      const active=rows.filter(r=>r.checked).length;
      if(boardNote) boardNote.textContent=rows.length?('今日 '+active+' 人打卡 · 共 '+rows.length+' 人'):'暂无打卡数据';
      if(boardBox){
        boardBox.innerHTML=rows.length
          ? rows.slice(0,20).map((r,i)=>{
              const isMe=String(r.owner_id)===String(meId);
              return '<div class="tg-row'+(isMe?' me':'')+(r.checked?'':' idle')+'"><span class="tg-rank">'+(i+1)+'</span>'+
                '<span class="tg-name">'+escapeHtml(r.name)+'</span>'+
                '<span class="tg-v">'+r.v+' 词 · 🔥'+r.streak+'</span></div>';
            }).join('')
          : '<div class="tg-login-tip">还没有人打卡。学完一组后，你的名字就会出现在这里。</div>';
      }
      return;
    }
    if(boardNote) boardNote.textContent=mine.length?('我的小组 '+mine.length+' 个'):'加入小组后可见';
    if(boardBox){
      if(!mine.length){ boardBox.innerHTML='<div class="tg-login-tip">加入一个小组，这里会显示组内今日打卡榜。</div>'; }
      else{
        const rows=mine.slice().sort((a,b)=>((b.today_new+b.today_review)-(a.today_new+a.today_review))||(b.streak-a.streak));
        boardBox.innerHTML=rows.map(rowOf).join('');
      }
    }
  },
  toggleCreate(){
    this._createOpen=!this._createOpen;
    const box=document.getElementById('tgCreate');
    if(box) box.classList.toggle('show',!!this._createOpen);
  }
};

/* ---------- 四个小游戏 ---------- */
const Games = {
  type:'', score:0, idx:0, list:[], timer:null, left:0, combo:0,
  // 通用外壳
  show(title, html){
    this.close();
    const layer=document.getElementById('gameLayer'); if(!layer) return;
    layer.style.display='flex';
    const t=document.getElementById('glTitle'); if(t) t.textContent=title;
    this.body(html||''); this.foot('');
  },
  headScore(v){const e=document.getElementById('glScore'); if(e) e.textContent=v;},
  body(html){const e=document.getElementById('glBody'); if(e) e.innerHTML=html;},
  foot(html){const e=document.getElementById('glFoot'); if(e) e.innerHTML=html;},
  close(){
    clearInterval(this.timer); this.timer=null;
    const layer=document.getElementById('gameLayer'); if(layer) layer.style.display='none';
    this.active=false;
  },
  open(type){
    this.type=type; this.score=0; this.idx=0; this.combo=0;
    if(type==='syno'){ Syno.start(); return; }
    const src=activeWords();
    if(src.length<8){ App.toast('词库不足，至少需要 8 个单词'); return; }
    this.list=sample(src,20);
    const titles={stand:'一站到底',grab:'抢词',battle:'单词对战',match:'消消练'};
    this.show(titles[type]||'游戏','');
    if(type==='stand') this.standStart();
    else if(type==='grab') this.grabStart();
    else if(type==='battle') this.battleStart();
    else if(type==='match') this.matchStart();
  },
  // 生成四选一题：题干为单词，选项为中文
  makeQ(){
    const w=this.list[this.idx%this.list.length];
    const head=x=>String(x.meaning||'').split('；')[0].trim();
    const right=head(w);
    const pool=shuffle(activeWords().filter(x=>x.word!==w.word));
    const opts=[];
    for(const x of pool){ const c=head(x); if(c&&c!==right&&opts.indexOf(c)<0) opts.push(c); if(opts.length>=3)break; }
    const answers=sample([right].concat(opts));
    return {w,right,answers};
  },
  // ---- 一站到底：连对闯关，答错结束 ----
  standStart(){ this.score=0; this.idx=0; this.standQ(); },
  standQ(){
    const q=this.makeQ(); this._q=q;
    speak(q.w.word);
    this.headScore('第 '+(this.idx+1)+' 关');
    this.body('<div class="gm-stand"><div class="gms-level">第 '+(this.idx+1)+' 关</div><div class="gms-word">'+escapeHtml(q.w.word)+'</div>'+
      '<div class="gms-phon">'+escapeHtml(q.w.phonetic||'')+'</div><div class="gms-tip">选出正确的中文意思</div>'+
      '<div class="gms-opts">'+q.answers.map((a,i)=>'<button class="gms-opt" data-v="'+escapeHtml(a)+'" onclick="Games.standPick(this)"><i>'+'ABCD'[i]+'</i>'+escapeHtml(a)+'</button>').join('')+'</div></div>');
    this.foot('');
  },
  standPick(btn){
    const q=this._q; if(!q||q.locked)return; q.locked=true;
    const ok=btn.dataset.v===q.right;
    document.querySelectorAll('#glBody .gms-opt').forEach(b=>{b.disabled=true;if(b.dataset.v===q.right)b.classList.add('right');});
    if(ok){
      this.score++; this.idx++; state.coins=App.coins()+3; save(); App.updateChrome();
      if(this.score>(state.games.stand||0)){state.games.stand=this.score;save();}
      speak(q.w.word);
      this.headScore('第 '+(this.idx+1)+' 关');
      setTimeout(()=>this.standQ(),650);
    }else{
      btn.classList.add('wrong');
      Games.body(document.getElementById('glBody').innerHTML+'<div class="gm-over"><b>闯到第 '+(this.score+1)+' 关</b><span>'+escapeHtml(q.w.word)+'：'+escapeHtml(q.w.meaning||'')+'</span></div>');
      Games.foot('<button class="btn btn-primary" onclick="Games.open(\'stand\')">再挑战</button><button class="btn btn-ghost" onclick="Games.close()">结束</button>');
    }
  },
  // ---- 抢词：30 秒限时抢答 ----
  grabStart(){ this.score=0; this.idx=0; this.combo=0; this.grabQ(); this.left=30;
    this.headScore('⏱ '+this.left+'s · '+this.score+' 分');
    this.timer=setInterval(()=>{
      this.left--;
      if(this.left<=0){ clearInterval(this.timer); this.timer=null; this.grabEnd(); return; }
      this.headScore('⏱ '+this.left+'s · '+this.score+' 分');
    },1000);
  },
  grabQ(){
    const q=this.makeQ(); this._q=q; q.locked=false;
    speak(q.w.word);
    this.body('<div class="gm-grab"><div class="gg-word">'+escapeHtml(q.w.word)+'</div><div class="gg-hint">快选出中文意思 · 连对有加成</div>'+
      '<div class="gg-opts">'+q.answers.map(a=>'<button class="gg-opt" data-v="'+escapeHtml(a)+'" onclick="Games.grabPick(this)">'+escapeHtml(a)+'</button>').join('')+'</div></div>');
  },
  grabPick(btn){
    const q=this._q; if(!q||q.locked)return; q.locked=true;
    const ok=btn.dataset.v===q.right;
    if(ok){this.combo++; this.score+=10+Math.min(20,(this.combo-1)*5); state.coins=App.coins()+2; save(); App.updateChrome(); btn.classList.add('right');}
    else{this.combo=0; btn.classList.add('wrong'); document.querySelectorAll('#glBody .gg-opt').forEach(b=>{if(b.dataset.v===q.right)b.classList.add('right');});}
    setTimeout(()=>{ if(this.timer) this.grabQ(); }, ok?420:700);
  },
  grabEnd(){
    if(this.score>(state.games.grab||0)){state.games.grab=this.score;save();}
    this.body('<div class="gm-over"><div class="gm-over-emoji">⚡</div><b>得分 '+this.score+'</b><span>最高纪录 '+state.games.grab+' 分</span></div>');
    this.foot('<button class="btn btn-primary" onclick="Games.open(\'grab\')">再来一局</button><button class="btn btn-ghost" onclick="Games.close()">结束</button>');
  },
  // ---- 单词对战：与模拟对手各答 5 题比正确率 ----
  battleStart(){ this.score=0; this.idx=0; this.foe=0; this.battleQ(); },
  battleQ(){
    if(this.idx>=5){ this.battleEnd(); return; }
    const q=this.makeQ(); this._q=q; q.locked=false;
    speak(q.w.word);
    this.headScore('我 '+this.score+' : '+this.foe+' 对手');
    this.body('<div class="gm-battle"><div class="gb-vs">第 '+(this.idx+1)+'/5 回合</div><div class="gb-word">'+escapeHtml(q.w.word)+'</div>'+
      '<div class="gb-opts">'+q.answers.map(a=>'<button class="gb-opt" data-v="'+escapeHtml(a)+'" onclick="Games.battlePick(this)">'+escapeHtml(a)+'</button>').join('')+'</div></div>');
    this.foot('');
  },
  battlePick(btn){
    const q=this._q; if(!q||q.locked)return; q.locked=true;
    const ok=btn.dataset.v===q.right;
    if(ok){this.score++; state.coins=App.coins()+3; save(); App.updateChrome(); btn.classList.add('right');}
    else{btn.classList.add('wrong'); document.querySelectorAll('#glBody .gb-opt').forEach(b=>{if(b.dataset.v===q.right)b.classList.add('right');});}
    // 对手有 70% 概率答对
    if(Math.random()<0.7) this.foe++;
    this.idx++;
    this.headScore('我 '+this.score+' : '+this.foe+' 对手');
    setTimeout(()=>this.battleQ(),700);
  },
  battleEnd(){
    const win=this.score>this.foe, tie=this.score===this.foe;
    if(win) state.games.battle.win++; else if(!tie) state.games.battle.lose++;
    save(); App.renderArena();
    this.body('<div class="gm-over"><div class="gm-over-emoji">'+(win?'🏆':(tie?'🤝':'😅'))+'</div><b>'+(win?'你赢了！':(tie?'平局':'再来一局'))+'</b><span>我 '+this.score+' : '+this.foe+' 对手</span></div>');
    this.foot('<button class="btn btn-primary" onclick="Games.open(\'battle\')">再战</button><button class="btn btn-ghost" onclick="Games.close()">结束</button>');
  },
  // ---- 消消练：8 个词 + 8 个释义配对 ----
  matchStart(){
    this.pairs=sample(activeWords(),6).filter(w=>{const d=Dict.get(w.word);return !!(d&&d.pic);});
    if(this.pairs.length<4) this.pairs=sample(activeWords(),6);
    this.matchPicked=[]; this.matchDone=0; this.matchMoves=0;
    this.startTs=Date.now();
    const head=x=>String(x.meaning||'').split('；')[0].trim();
    const words=shuffle(this.pairs.map(w=>({k:w.word,t:w.word,type:'w'})));
    const means=shuffle(this.pairs.map(w=>({k:w.word,t:head(w),type:'m'})));
    this.tiles=shuffle(words.concat(means));
    this.headScore('0 对');
    this.body('<div class="gm-match-tip">点一个单词，再点它的中文意思，全部配对成功即通关</div><div class="gm-match">'+
      this.tiles.map((t,i)=>'<button class="gm-tile'+(t.type==='w'?' tw':' tm')+'" data-i="'+i+'" onclick="Games.matchPick(this)">'+escapeHtml(t.t)+'</button>').join('')+'</div>');
    this.foot('<button class="btn btn-ghost btn-sm" onclick="Games.open(\'match\')">换一批</button>');
  },
  matchPick(btn){
    const i=Number(btn.dataset.i), t=this.tiles[i];
    if(btn.classList.contains('gone')||btn.classList.contains('sel')||this.matchLocked)return;
    btn.classList.add('sel'); this.matchPicked.push({i,btn,t});
    if(this.matchPicked.length<2)return;
    this.matchLocked=true; this.matchMoves++;
    const [a,b]=this.matchPicked; this.matchPicked=[];
    if(a.t.k===b.t.k&&a.t.type!==b.t.type){
      setTimeout(()=>{a.btn.classList.add('gone');b.btn.classList.add('gone');this.matchDone++;this.headScore(this.matchDone+' 对');
        if(this.matchDone===this.pairs.length)this.matchEnd(); this.matchLocked=false;},260);
    }else{
      setTimeout(()=>{a.btn.classList.remove('sel');b.btn.classList.remove('sel');this.matchLocked=false;},600);
    }
  },
  matchEnd(){
    const secs=Math.max(1,Math.round((Date.now()-this.startTs)/1000));
    const prev=state.games.match||0;
    if(!prev||secs<prev){state.games.match=secs;save();}
    const gain=20; state.coins=App.coins()+gain; save(); App.updateChrome();
    this.body('<div class="gm-over"><div class="gm-over-emoji">🧩</div><b>全部配对成功！</b><span>用时 '+secs+' 秒 · '+this.matchMoves+' 步 · +'+gain+' 铜板</span></div>');
    this.foot('<button class="btn btn-primary" onclick="Games.open(\'match\')">再来一局</button><button class="btn btn-ghost" onclick="Games.close()">结束</button>');
  }
};

/* ==================== 同义替换：近义词辨析 + 句中替换 ==================== */
/* 两种题型都取自词典的同义组（syno）与例句（sentences）：
   1) 选近义词：给出目标词，问哪个词与它意思最接近
   2) 句中替换：给出例句并挖掉目标词，问用哪个词替换最合适 */
const Syno = {
  list:[], idx:0, right:0, total:10, q:null, _pool:null,
  // 可用的词：必须有同义组
  pool(){
    if(this._pool) return this._pool;
    const out=[];
    activeWords().forEach(w=>{
      const d=Dict.get(w.word);
      if(!d||!d.syno||!d.syno.length) return;
      const g=d.syno[0];
      if(!g||!g.words||!g.words.length) return;
      const synAll=g.words.filter(x=>x&&String(x).toLowerCase()!==String(w.word).toLowerCase());
      if(!synAll.length) return;
      // 优先用单词型近义词；只有短语时才退回词组
      const synWords=synAll.filter(x=>String(x).indexOf(' ')<0);
      const syn=synWords.length?synWords:synAll;
      out.push({ w:w, d:d, syn:syn, sent:(d.sentences||[]).find(s=>s&&s.en&&String(s.en).toLowerCase().indexOf(String(w.word).toLowerCase())>=0)||null });
    });
    this._pool=out;
    return out;
  },
  start(){
    this._pool=null;
    const pool=this.pool();
    if(pool.length<4){ App.toast('词典里可用的近义词太少，多学几个词再来'); return; }
    this.list=sample(pool, Math.min(10,pool.length));
    this.idx=0; this.right=0;
    Games.show('同义替换');
    this.next();
  },
  // 造一道题（干扰项不足时返回 null，由调用方跳过，避免递归爆栈）
  make(item){
    const right=item.syn[0];
    const distract=this.distractors(item,right);
    if(distract.length<3) return null;
    if(item.sent && Math.random()<0.5){
      // 句中替换：给出挖空的例句与原词，问哪个近义词能替换它
      const blank=item.sent.en.replace(new RegExp(String(item.w.word).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'ig'),'______');
      return {
        mode:'sub', w:item.w, right:right,
        prompt:blank, cn:item.sent.cn, origin:item.w.word,
        q:'哪个词和原词意思最接近，可以替换它？',
        options:shuffle([right].concat(distract))
      };
    }
    // 选近义词
    return {
      mode:'syn', w:item.w, right:right,
      prompt:item.w.word, cn:'',
      q:'下面哪个词与它意思最接近？',
      options:shuffle([right].concat(distract))
    };
  },
  // 干扰项：排除目标词本身、目标词的同义组以及正确答案
  distractors(item,right){
    const out=[];
    const ban={};
    ban[String(right).toLowerCase()]=1;
    ban[String(item.w.word).toLowerCase()]=1;
    item.syn.forEach(s=>{ ban[String(s).toLowerCase()]=1; });
    const push=(x)=>{
      if(!x) return;
      const k=String(x).toLowerCase();
      if(ban[k]) return;
      if(out.some(y=>String(y).toLowerCase()===k)) return;
      out.push(x);
    };
    this.list.forEach(x=>{ if(x!==item) x.syn.forEach(push); });
    this.pool().forEach(x=>{ if(x!==item) x.syn.forEach(push); });
    activeWords().forEach(x=>push(x.word));
    return shuffle(out).slice(0,3);
  },
  next(){
    if(this.idx>=this.list.length){ this.done(); return; }
    const item=this.list[this.idx];
    let q=this.make(item), guard=0;
    while(!q && guard<this.list.length){ q=this.make(this.list[(this.idx+guard++)%this.list.length]); }
    if(!q){ this.idx++; this.next(); return; }
    this.q=q; q.locked=false;
    speak(q.w.word);
    this.paint(q);
    Games.foot('');
  },
  // 渲染一道题
  paint(q){
    const head=q.mode==='sub'
      ? '<div class="gs-tag gs-tag-sub">句中替换</div>'+
        '<div class="gs-sent">'+escapeHtml(q.prompt)+'</div>'+
        '<div class="gs-cn">'+escapeHtml(q.cn||'')+'</div>'+
        '<div class="gs-origin">原词 · '+escapeHtml(q.origin||q.w.word)+'</div>'
      : '<div class="gs-tag">选近义词</div>'+
        '<div class="gs-word">'+escapeHtml(q.prompt)+'</div>'+
        '<div class="gs-phon">'+escapeHtml(q.w.phonetic||'')+'</div>'+
        '<div class="gs-mean">'+escapeHtml(String(q.w.meaning||'').split('；')[0])+'</div>';
    Games.headScore(this.right+' / '+this.list.length);
    Games.body('<div class="gm-syno">'+head+
      '<div class="gs-q">'+escapeHtml(q.q)+'</div>'+
      '<div class="gs-opts">'+q.options.map((o,i)=>'<button class="gs-opt" data-v="'+escapeHtml(o)+'" onclick="Syno.pick(this)"><i>'+'ABCD'[i]+'</i>'+escapeHtml(o)+'</button>').join('')+'</div></div>');
  },
  pick(btn){
    const q=this.q;
    if(!q||q.locked) return;
    q.locked=true;
    const ok=btn.dataset.v===q.right;
    document.querySelectorAll('#glBody .gs-opt').forEach(b=>{ b.disabled=true; if(b.dataset.v===q.right) b.classList.add('right'); });
    if(ok){
      btn.classList.add('right');
      this.right++; state.coins=App.coins()+2; save(); App.updateChrome();
    }else{
      btn.classList.add('wrong');
    }
    setTimeout(()=>{ this.idx++; this.next(); }, ok?520:900);
  },
  done(){
    const n=this.list.length;
    const pct=n?Math.round(this.right/n*100):0;
    const score=this.right*10;
    if(score>(state.games.syno||0)){ state.games.syno=score; save(); }
    Games.body('<div class="gm-over"><div class="gm-over-emoji">'+(pct>=80?'🎉':(pct>=50?'💪':'📖'))+'</div>'+
      '<b>答对 '+this.right+' / '+n+'</b><span>正确率 '+pct+'% · 最高分 '+(state.games.syno||0)+'</span></div>');
    Games.foot('<button class="btn btn-primary" onclick="Syno.start()">再来一局</button><button class="btn btn-ghost" onclick="Games.close()">结束</button>');
  }
};

/* ==================== 本地 OCR：让相机查词真的能认字 ====================
 * 用 tesseract.js 在浏览器本地跑英文 OCR。图片不离开设备。
 * 识别引擎与英文模型已本地化到 ocr/ 目录，首次使用后写入 IndexedDB 缓存。
 */
const Ocr = {
  libReady:false,
  libPromise:null,
  worker:null,
  workerPromise:null,
  idleTimer:null,
  IDLE_MS:120000,

  base(){ return location.pathname.replace(/[^/]*$/,''); },

  // 浏览器是否支持 WASM SIMD（不支持就只能手动输入）
  simdOk(){
    try{
      return WebAssembly.validate(new Uint8Array([
        0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11
      ]));
    }catch(e){ return false; }
  },

  // 长时间不用就释放识别引擎，避免在后台占着几十 MB 内存
  touch(){
    clearTimeout(this.idleTimer);
    this.idleTimer=setTimeout(()=>{ this.dispose(); },this.IDLE_MS);
  },
  async dispose(){
    clearTimeout(this.idleTimer); this.idleTimer=null;
    if(this.worker){ try{ await this.worker.terminate(); }catch(e){} }
    this.worker=null; this.workerPromise=null;
  },

  loadLib(){
    if(this.libReady) return Promise.resolve(true);
    if(this.libPromise) return this.libPromise;
    this.libPromise=new Promise((resolve,reject)=>{
      const s=document.createElement('script');
      s.src=this.base()+'ocr/tesseract.min.js';
      s.async=true;
      s.onload=()=>{ this.libReady=true; resolve(true); };
      s.onerror=()=>{ this.libPromise=null; reject(new Error('识别组件加载失败')); };
      document.head.appendChild(s);
    });
    return this.libPromise;
  },

  ensure(onProgress){
    if(this.worker) return Promise.resolve(this.worker);
    if(this.workerPromise) return this.workerPromise;
    if(!this.simdOk()) return Promise.reject(new Error('当前浏览器不支持本地识别，请手动输入'));
    this.workerPromise=(async()=>{
      await this.loadLib();
      if(typeof Tesseract==='undefined') throw new Error('识别组件不可用');
      const b=this.base();
      // OEM 1 = 仅 LSTM 引擎，核心文件更小；corePath/langPath 指向本地 ocr/ 目录
      const w=await Tesseract.createWorker('eng',1,{
        workerPath:b+'ocr/worker.min.js',
        corePath:b+'ocr/',
        langPath:b+'ocr/',
        gzip:true,
        logger:m=>{ if(onProgress&&m&&m.status) onProgress(m); }
      });
      this.worker=w;
      this.touch();
      return w;
    })().catch(e=>{ this.workerPromise=null; throw e; });
    return this.workerPromise;
  },

  // 识别画布里的英文，返回候选词（命中词库的排前面）
  async recognize(canvas,onProgress){
    const w=await this.ensure(onProgress);
    const res=await w.recognize(canvas);
    this.touch();
    return this.candidates((res&&res.data&&res.data.text)||'');
  },

  candidates(text){
    const dict=new Set();
    visibleWords().forEach(w=>dict.add(String(w.word).toLowerCase()));
    const seen=new Set(), out=[];
    String(text||'').split(/[^A-Za-z'\-]+/).forEach(tok=>{
      const s=tok.replace(/^[-']+|[-']+$/g,'').toLowerCase();
      if(s.length<2||s.length>20) return;
      if(!/^[a-z][a-z'\-]*$/.test(s)) return;
      if(seen.has(s)) return;
      seen.add(s);
      const d=Dict.get(s);
      out.push({ w:s, hit:dict.has(s)||!!(d&&(d.etym||(d.ee&&d.ee.length))) });
    });
    out.sort((a,b)=>(b.hit?1:0)-(a.hit?1:0) || b.w.length-a.w.length);
    return out.slice(0,10);
  }
};

/* ==================== 查词 ==================== */
const Lookup = {
  stream:null,
  render(){
    this.renderHistory();
    const inp=document.getElementById('lookupInput'); if(inp) inp.value=this.q||'';
    const rs=document.getElementById('lookupResult'); if(rs&&!this.q) rs.style.display='none';
  },
  input(){
    this.q=(document.getElementById('lookupInput')||{}).value||'';
    const cl=document.getElementById('lookupClear'); if(cl) cl.style.display=this.q?'block':'none';
    if(!this.q.trim()){ const rs=document.getElementById('lookupResult'); if(rs) rs.style.display='none'; return; }
    const q=this.q.trim().toLowerCase();
    const hits=visibleWords().filter(w=>w.word.toLowerCase().indexOf(q)>=0||String(w.meaning||'').indexOf(q)>=0).slice(0,12);
    this.showResults(hits,q);
  },
  submit(){
    const q=(this.q||'').trim(); if(!q)return;
    this.addHistory(q);
    this.input();
  },
  clear(){
    const inp=document.getElementById('lookupInput'); if(inp) inp.value='';
    this.q=''; const cl=document.getElementById('lookupClear'); if(cl) cl.style.display='none';
    const rs=document.getElementById('lookupResult'); if(rs) rs.style.display='none';
  },
  cancel(){ this.closeCamera(); this.clearSnap(); this.clear(); App.go('word'); },
  showResults(hits,q){
    const rs=document.getElementById('lookupResult'); if(!rs)return;
    if(!hits.length){
      // 本地没找到：尝试在线词典补全后展示
      rs.style.display='block';
      rs.innerHTML='<div class="lr-empty">词库里没有「'+escapeHtml(q)+'」，正在联网查询…</div>';
      Dict.fetch(q,()=>{ const d=Dict.get(q); if(!d){ rs.innerHTML='<div class="lr-empty">没有找到这个词，换个词试试</div>'; return; }
        rs.innerHTML=this.row({word:q,meaning:(d.ee&&d.ee[0]&&d.ee[0].tran)||d.etym||'（查看完整释义）',phonetic:d.usphone||d.ukphone||''});
      });
      return;
    }
    rs.style.display='block';
    const online='<button class="lr-online" onclick="Lookup.online(\''+escapeHtml(q)+'\')">🌐 联网查「'+escapeHtml(q)+'」的完整释义与例句</button>';
    rs.innerHTML=hits.map(w=>this.row(w)).join('')+online;
  },
  online(q){
    const rs=document.getElementById('lookupResult'); if(!rs)return;
    rs.innerHTML='<div class="lr-empty">正在联网查询「'+escapeHtml(q)+'」…</div>';
    Dict.fetch(q,()=>{
      const d=Dict.get(q);
      if(!d){ rs.innerHTML='<div class="lr-empty">没有找到这个词，换个词试试</div>'; return; }
      const mean=(d.sentences&&d.sentences[0]&&d.sentences[0].cn)||
        (d.ee&&d.ee[0]&&(d.ee[0].defs||[]).join('; '))||
        (d.etym?String(d.etym).slice(0,80):'点击查看完整释义');
      rs.innerHTML='<div class="lr-online-card"><div class="lr-word">'+escapeHtml(q)+'<span class="lr-phon">'+escapeHtml(d.usphone||d.ukphone||'')+'</span></div>'+
        '<div class="lr-mean">'+escapeHtml(String(mean).slice(0,100))+'</div>'+
        '<button class="btn btn-primary btn-sm" onclick="Detail.open(\''+escapeHtml(q)+'\')">查看完整释义 · 例句 · 词根 · 拓展</button></div>';
      this.addHistory(q);
    });
  },
  row(w){
    return '<button class="lr-row" onclick="Lookup.openWord(\''+escapeHtml(w.word)+'\')"><div class="lr-word">'+escapeHtml(w.word)+'<span>'+escapeHtml(w.phonetic||'')+'</span></div><div class="lr-mean">'+escapeHtml(String(w.meaning||'').slice(0,60))+'</div></button>';
  },
  openWord(word){
    this.addHistory(word);
    Detail.open(word);
  },
  addHistory(word){
    if(!word)return;
    const list=(state.lookup||[]).filter(x=>x&&x.word.toLowerCase()!==word.toLowerCase());
    list.unshift({word,at:Date.now()});
    state.lookup=list.slice(0,40); save(); this.renderHistory();
  },
  renderHistory(){
    const box=document.getElementById('lookupList'); if(!box)return;
    const list=state.lookup||[];
    if(!list.length){ box.innerHTML='<div class="lh-empty">查过的词会出现在这里</div>'; return; }
    const byWord={}; visibleWords().forEach(w=>byWord[w.word.toLowerCase()]=w);
    box.innerHTML=list.map(x=>{
      const w=byWord[String(x.word).toLowerCase()];
      const ph=w?(w.phonetic||''):(Dict.get(x.word)||{}).usphone||'';
      const mean=w?(w.meaning||''):'点击查看详细释义';
      return '<button class="lh-row" onclick="Lookup.openWord(\''+escapeHtml(x.word)+'\')"><div><b>'+escapeHtml(x.word)+'</b><span>'+escapeHtml(ph)+'</span></div><p>'+escapeHtml(String(mean).slice(0,48))+'</p></button>';
    }).join('');
  },
  clearHistory(){ if(!confirm('确定清空查词历史吗？'))return; state.lookup=[]; save(); this.renderHistory(); App.toast('已清空查词历史'); },
  camera(){
    const box=document.getElementById('lookupCameraBox'); if(!box)return;
    box.style.display='block';
    const tip=document.getElementById('lookupCamTip'); if(tip) tip.textContent='正在打开相机…';
    if(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia){
      navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}}).then(s=>{
        this.stream=s; const v=document.getElementById('lookupVideo'); if(v){v.srcObject=s;v.play();}
        if(tip) tip.textContent='对准单词拍照，然后在上方输入框确认或修正';
      }).catch(()=>{ if(tip) tip.textContent='无法访问相机，请直接在上方输入单词'; });
    }else if(tip){ tip.textContent='当前环境不支持相机，请直接在上方输入单词'; }
  },
  closeCamera(){
    if(this.stream){ this.stream.getTracks().forEach(t=>t.stop()); this.stream=null; }
    const box=document.getElementById('lookupCameraBox'); if(box) box.style.display='none';
  },
  snap(){
    const v=document.getElementById('lookupVideo'); if(!v) return;
    const c=this.capture(v);
    if(!c){ App.toast('拍照失败，请手动输入'); return; }
    this.closeCamera();
    this.recognizeSnap(c);
  },
  // 从视频流抓一帧
  capture(v){
    try{
      const c=document.createElement('canvas');
      c.width=v.videoWidth||640; c.height=v.videoHeight||480;
      c.getContext('2d').drawImage(v,0,0,c.width,c.height);
      return c;
    }catch(e){ return null; }
  },
  // 本地识别并给出候选词
  async recognizeSnap(c){
    const box=document.getElementById('lookupSnapBox');
    const img=document.getElementById('lookupSnapImg');
    const msg=document.getElementById('lookupSnapMsg');
    const cands=document.getElementById('lookupCands');
    if(box) box.style.display='block';
    if(img) img.src=c.toDataURL('image/jpeg',0.72);
    if(msg) msg.textContent='正在本地识别…首次使用需下载识别引擎';
    if(cands) cands.innerHTML='';
    try{
      const list=await Ocr.recognize(c,m=>{
        if(!msg||!m) return;
        if(/loading language|initializing/i.test(String(m.status||'')))
          msg.textContent='正在准备识别引擎…'+Math.round((m.progress||0)*100)+'%';
      });
      if(!list.length){
        if(msg) msg.innerHTML='没认出英文单词。换个角度拍清晰点，或<a class="lr-link" onclick="document.getElementById(\'lookupInput\').focus()">手动输入</a>。';
        return;
      }
      if(msg) msg.textContent='识别到这些词，点一下看释义：';
      if(cands) cands.innerHTML=list.map(x=>
        '<button class="lr-cand'+(x.hit?' hit':'')+'" onclick="Lookup.pickCandidate(\''+escapeHtml(x.w)+'\')">'+escapeHtml(x.w)+'</button>'
      ).join('');
      const hits=list.filter(x=>x.hit);
      // 只识别到一个词且词库里能查到：直接出释义，像百词斩那样一步到位
      if(list.length===1 && hits.length===1){ this.openWord(list[0].w); return; }
      App.toast('识别到 '+list.length+' 个词');
    }catch(e){
      if(msg) msg.innerHTML='本地识别不可用（'+escapeHtml(e.message||'未知错误')+'），请手动输入';
      App.toast('识别失败，请手动输入单词');
    }
  },
  // 从相册选一张图来识别（桌面端没有相机时也能用）
  pickFile(input){
    const f=input&&input.files&&input.files[0];
    if(!f) return;
    const url=URL.createObjectURL(f);
    const img=new Image();
    img.onload=()=>{
      const maxW=1280;
      const scale=Math.min(1, maxW/(img.naturalWidth||img.width||maxW));
      const c=document.createElement('canvas');
      c.width=Math.max(1,Math.round((img.naturalWidth||img.width)*scale));
      c.height=Math.max(1,Math.round((img.naturalHeight||img.height)*scale));
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);
      URL.revokeObjectURL(url);
      input.value='';
      this.closeCamera();
      this.recognizeSnap(c);
    };
    img.onerror=()=>{ URL.revokeObjectURL(url); input.value=''; App.toast('图片读不出来，换一张试试'); };
    img.src=url;
  },
  pickCandidate(word){
    const inp=document.getElementById('lookupInput');
    if(inp) inp.value=word;
    this.q=word;
    this.submit();
  },
  clearSnap(){
    const box=document.getElementById('lookupSnapBox'); if(box) box.style.display='none';
    const img=document.getElementById('lookupSnapImg'); if(img) img.removeAttribute('src');
    const cands=document.getElementById('lookupCands'); if(cands) cands.innerHTML='';
  }
};

/* ==================== 铜板购 ==================== */
const Shop = {
  items:[
    {id:'theme_violet',name:'星紫皮肤',emoji:'💜',price:80,desc:'全局切换到星空紫主题'},
    {id:'theme_green',name:'青竹皮肤',emoji:'💚',price:80,desc:'清爽护眼的青竹绿主题'},
    {id:'avatar_crown',name:'皇冠头像框',emoji:'👑',price:120,desc:'我的页头像戴上皇冠'},
    {id:'card_gold',name:'金色词卡',emoji:'🃏',price:150,desc:'学习卡片升级金色描边'},
    {id:'emoji_pack',name:'表情包',emoji:'😀',price:60,desc:'解锁一组学习表情'},
    {id:'name_badge',name:'专属称号',emoji:'🏷️',price:200,desc:'昵称后显示「词破达人」'}
  ],
  // 消耗型道具（可叠加数量，不是永久拥有）
  cards:[
    {id:'makeup',key:'makeup',name:'补签卡',emoji:'🗓️',price:60,desc:'断签后补回连续打卡天数',max:9}
  ],
  render(){
    const set=(id,v)=>{const e=document.getElementById(id); if(e) e.textContent=v;};
    set('shopCoins',state.coins);
    const owned=state.shop||{};
    const grid=document.getElementById('shopGrid');
    if(grid) grid.innerHTML=this.items.map(it=>{
      const has=!!owned[it.id];
      return '<div class="shop-card'+(has?' owned':'')+'"><div class="sc-emoji">'+it.emoji+'</div><b>'+it.name+'</b><small>'+it.desc+'</small>'+
        (has?'<span class="sc-owned">已拥有</span>':'<button class="sc-buy" onclick="Shop.buy(\''+it.id+'\')">🪙 '+it.price+'</button>')+'</div>';
    }).join('');
    const keys=Object.keys(owned);
    set('shopOwnedN',keys.length+' 件');
    const ol=document.getElementById('shopOwnedList');
    if(ol) ol.innerHTML=keys.length?keys.map(id=>{const it=this.items.find(x=>x.id===id);return '<span class="so-chip">'+(it?it.emoji+' '+it.name:id)+'</span>';}).join(''):'<span class="muted" style="font-size:12px">还没有兑换任何装扮</span>';
    // 道具区
    const cb=document.getElementById('shopCards');
    if(cb) cb.innerHTML=this.cards.map(c=>{
      const n=(state.cards&&state.cards[c.key])||0;
      return '<div class="scard">'+
        '<div class="scard-emoji">'+c.emoji+'</div>'+
        '<div class="scard-info"><b>'+c.name+(n?' ×'+n:'')+'</b><small>'+c.desc+'</small></div>'+
        '<button class="sc-buy" onclick="Shop.buyCard(\''+c.id+'\')"'+(n>=c.max?' disabled':'')+'>🪙 '+c.price+'</button>'+
      '</div>';
    }).join('');
  },
  buyCard(id){
    const c=this.cards.find(x=>x.id===id); if(!c) return;
    const n=(state.cards&&state.cards[c.key])||0;
    if(n>=c.max){ App.toast('最多只能囤 '+c.max+' 张'); return; }
    if(state.coins<c.price){ App.toast('铜板不够，继续学习赚铜板吧'); return; }
    state.coins-=c.price;
    state.cards[c.key]=n+1;
    save(); App.updateChrome(); this.render();
    App.toast('已兑换 '+c.name+' ×1');
  },
  buy(id){
    const it=this.items.find(x=>x.id===id); if(!it)return;
    if(state.shop[id]){ App.toast('已经拥有啦'); return; }
    if(state.coins<it.price){ App.toast('铜板不够，继续学习赚铜板吧'); return; }
    state.coins-=it.price; state.shop[id]=Date.now(); save(); App.updateChrome(); this.render();
    if(id==='theme_violet'||id==='theme_green'){
      document.documentElement.dataset.skin=id;
      App.toast('已兑换并启用 '+it.name);
    }else App.toast('兑换成功：'+it.name);
  }
};

/* ==================== 初始化 ==================== */
Dict.load();
App.applyTheme();
if(window.matchMedia){
  try{
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{
      if((state.settings.theme||'auto')==='auto') App.applyTheme();
    });
  }catch(e){}
}
App.renderWordHome();
App.renderHome();
App.renderSettings();
Content.initInstall();
Remind.init();
document.getElementById('soundToggle').classList.toggle('off',!state.settings.sound);

// 云服务：先初始化客户端、处理 OAuth 回调并恢复会话，再启动同步与云端词库
(async function bootCloud(){
  Cloud.init();
  try{ await Cloud.restore(); }catch(e){ Cloud.initError = Cloud.errText(e); }
  Sync.init();
  MyVocab.init();
  Content.init();
})();

// 移动端显示「添加到主屏幕」提示：非独立模式 + 曾在移动端访问过
(function(){
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  if(isMobile && !standalone){
    try{
      if(!sessionStorage.getItem('installTipDismissed')){
        document.getElementById('installTip').style.display='flex';
        const tip=document.getElementById('installTip');
        const x=tip.querySelector('.x');
        x.addEventListener('click',()=>sessionStorage.setItem('installTipDismissed','1'));
      }
    }catch(e){}
  }
})();
