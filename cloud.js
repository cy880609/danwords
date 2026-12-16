/* ==================== 书词破 · 云服务接入 ====================
 * 客户端来自 @tencent-ai/workbuddy-cloud-sdk（本地化的 IIFE 构建）。
 * 所有配置来自 workbuddy_cloud_service 返回的 publicConfig：
 *   endpoint / oauthRelayBaseUrl / publishableKey
 * 本文件只持有可公开下发的配置，不含任何密钥。
 */
'use strict';

const CloudConfig = {
  endpoint: 'https://shucizhan.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_IWVWE7wOivCT1Us6PH5vNh_KVxW1l3p7wVNJZgCPOYK7VffC3IguVom'
};

const Cloud = {
  cloud: null,
  ready: false,
  session: null,
  initError: '',

  init(){
    if(typeof WorkBuddyCloud === 'undefined' || typeof WorkBuddyCloud.createWorkBuddyCloud !== 'function'){
      this.initError = '云服务组件未加载';
      return false;
    }
    try{
      this.cloud = WorkBuddyCloud.createWorkBuddyCloud({
        endpoint: CloudConfig.endpoint,
        oauthRelayBaseUrl: CloudConfig.oauthRelayBaseUrl,
        publishableKey: CloudConfig.publishableKey
      });
      this.ready = true;
      return true;
    }catch(e){
      this.msg = e && e.message;
      this.initError = '云服务初始化失败';
      return false;
    }
  },

  // 统一的错误文案：把 SDK 错误映射为用户能看懂的话，且不泄露内部细节
  errText(e){
    const code = e && (e.code || e.kind) || '';
    const msg  = (e && e.message) || '';
    if(code==='login_required' || code==='unauthenticated' || /unauthenticated/i.test(msg)) return '请先登录 WorkBuddy 账号';
    if(code==='network' || /network|fetch|failed to fetch/i.test(msg)) return '网络连接失败，请检查网络后重试';
    if(e && (e.status===429 || code==='quota_rate_limited' || /quota/i.test(msg))) return '操作太频繁或云空间已满，请稍后再试';
    if(e && (e.status===403 || code==='permission_denied')) return '没有权限执行该操作';
    return msg || '云服务暂时不可用，请稍后重试';
  },

  // 会话恢复 / OAuth 回调分发，必须在任何需要登录的操作之前调用
  async restore(){
    if(!this.ready) return null;
    const url = new URL(location.href);
    const hasCb = url.searchParams.has('code') || url.searchParams.has('error');
    if(!hasCb){
      return this.session = await this.getSession();
    }
    const provider = url.searchParams.get('provider');
    if(provider !== 'workbuddy' && provider !== 'wechat'){
      return null;
    }
    const handler = provider === 'workbuddy'
      ? (this.cloud.auth.handleWorkBuddyCallback || this.cloud.auth.handleOAuthCallback)
      : this.cloud.auth.handleWechatWebCallback;
    if(typeof handler !== 'function') return null;
    try{
      const { data: session, error } = await handler.call(this.cloud.auth);
      if(error) { this.initError = this.errText(error); return null; }
      if(session){
        // 只清回调参数，保留 sharecode 等业务参数
        for(const k of ['code','state','provider']) url.searchParams.delete(k);
        history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
      return this.session = session || await this.getSession();
    }catch(e){ this.initError = this.errText(e); return null; }
  },

  async getSession(){
    if(!this.ready) return null;
    try{
      const { data, error } = await this.cloud.auth.getSession();
      if(error || !data) return null;
      this.session = data;
      return data;
    }catch(e){ return null; }
  },

  user(){
    const u = this.session && this.session.user;
    if(!u) return null;
    return {
      id: u.id || '',
      name: u.name || u.user_metadata?.name || u.email || u.phone || '学习者',
      avatar: u.avatarUrl || u.user_metadata?.avatar_url || ''
    };
  },

  // 登录：signInWithOAuth 只返回 URL，必须同标签页跳转（PKCE verifier 存在当前标签）
  async signIn(){
    if(!this.ready){ App.toast(this.initError || '云服务不可用'); return; }
    try{
      const back = new URL(location.href);
      back.pathname = '/';
      for(const k of ['code','state','provider']) back.searchParams.delete(k);
      const { data, error } = await this.cloud.auth.signInWithOAuth({
        provider: 'workbuddy',
        redirectTo: back.toString()
      });
      if(error){ App.toast(this.errText(error)); return; }
      if(data && data.url) location.assign(data.url);
      else App.toast('登录链接获取失败');
    }catch(e){ App.toast(this.errText(e)); }
  },

  async signOut(){
    if(!this.ready) return;
    try{ await this.cloud.auth.signOut(); }catch(e){}
    this.session = null;
  },

  // 写入当前用户的学习进度（整包 state，按 owner_id 隔离）
  async saveProgress(data){
    if(!this.ready) throw new Error('云服务未就绪');
    const s = await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'), { code:'login_required' });
    const user = this.session.user || {};
    const payload = {
      data: data,
      client_time: Date.now(),
      owner_name: user.name || null
    };
    // 先查是否已存在，决定 insert / update
    const { data: rows, error: qerr } = await this.cloud.database
      .from('study_progress').select('id').maybeSingle();
    if(qerr) throw qerr;
    if(rows){
      const { error } = await this.cloud.database.from('study_progress')
        .update(payload).eq('id', rows.id);
      if(error) throw error;
    }else{
      const { error } = await this.cloud.database.from('study_progress').insert(payload);
      if(error) throw error;
    }
    return true;
  },

  async loadProgress(){
    if(!this.ready) throw new Error('云服务未就绪');
    const s = await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'), { code:'login_required' });
    const { data, error } = await this.cloud.database.from('study_progress').select('data, client_time').maybeSingle();
    if(error) throw error;
    return data || null;
  },

  async saveVocab(words){
    if(!this.ready) throw new Error('云服务未就绪');
    const s = await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'), { code:'login_required' });
    const user = this.session.user || {};
    const payload = { words: words, client_time: Date.now(), owner_name: user.name || null };
    const { data: rows, error: qerr } = await this.cloud.database.from('my_vocab').select('id').maybeSingle();
    if(qerr) throw qerr;
    if(rows){
      const { error } = await this.cloud.database.from('my_vocab').update(payload).eq('id', rows.id);
      if(error) throw error;
    }else{
      const { error } = await this.cloud.database.from('my_vocab').insert(payload);
      if(error) throw error;
    }
    return true;
  },

  async loadVocab(){
    if(!this.ready) throw new Error('云服务未就绪');
    const s = await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'), { code:'login_required' });
    const { data, error } = await this.cloud.database.from('my_vocab').select('words, client_time').maybeSingle();
    if(error) throw error;
    return data || null;
  },

  // 共享词库：公开读，无需登录
  async loadShared(){
    if(!this.ready) return null;
    try{
      const { data, error } = await this.cloud.database.from('shared_dict')
        .select('words, updated_at').order('updated_at', { ascending:false }).limit(1);
      if(error || !data || !data.length) return null;
      return data[0];
    }catch(e){ return null; }
  },

  // 发布共享词库：需要登录（RLS 仅允许 authenticated 写入）
  async publishShared(words){
    if(!this.ready) throw new Error('云服务未就绪');
    const s = await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'), { code:'login_required' });
    const user = this.session.user || {};
    const payload = { id:'main', words: words, client_time: Date.now(), owner_name: user.name || null };
    const { error } = await this.cloud.database.from('shared_dict').upsert(payload);
    if(error) throw error;
    return true;
  },

  // 公开学习小组：仅登录用户可读；owner_id 一律由数据库根据会话生成
  groupStats(stats){
    const num=v=>Math.max(0,Math.min(1000000,Math.floor(Number(v)||0)));
    return {
      display_name:String(stats.display_name||'学习者').slice(0,24),
      today_date:String(stats.today_date||''),
      today_new:num(stats.today_new), today_review:num(stats.today_review),
      today_quiz:num(stats.today_quiz), streak:num(stats.streak), total_words:num(stats.total_words),
      updated_at:new Date().toISOString()
    };
  },
  async listGroups(){
    const s=await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'),{code:'login_required'});
    const g=await this.cloud.database.from('study_groups')
      .select('id,name,slogan,owner_name,created_at').order('created_at',{ascending:false}).limit(50);
    if(g.error) throw g.error;
    const m=await this.cloud.database.from('study_group_members')
      .select('group_id,owner_id,display_name,today_date,today_new,today_review,today_quiz,streak,total_words,updated_at')
      .order('updated_at',{ascending:false}).limit(1000);
    if(m.error) throw m.error;
    return {groups:g.data||[],members:m.data||[]};
  },
  async joinGroup(groupId,stats){
    const s=await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'),{code:'login_required'});
    const payload=Object.assign({group_id:Number(groupId)},this.groupStats(stats));
    const {data,error}=await this.cloud.database.from('study_group_members').insert(payload).select('id');
    if(error && error.code!=='23505') throw error;
    return (data&&data[0])||{joined:true};
  },
  async createGroup(name,slogan,stats){
    const s=await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'),{code:'login_required'});
    const user=this.session.user||{};
    const {data,error}=await this.cloud.database.from('study_groups')
      .insert({name:String(name||'').slice(0,16),slogan:String(slogan||'').slice(0,30),owner_name:user.name||null})
      .select('id,name').single();
    if(error) throw error;
    await this.joinGroup(data.id,stats);
    return data;
  },
  async updateGroupProgress(groupId,stats){
    const s=await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'),{code:'login_required'});
    const {data,error}=await this.cloud.database.from('study_group_members')
      .update(this.groupStats(stats)).eq('group_id',Number(groupId)).select('id');
    if(error) throw error;
    if(!data||!data.length) throw new Error('你还未加入这个小组');
    return true;
  },
  async leaveGroup(groupId){
    const s=await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'),{code:'login_required'});
    const {data,error}=await this.cloud.database.from('study_group_members')
      .delete().eq('group_id',Number(groupId)).select('id');
    if(error) throw error;
    if(!data||!data.length) throw new Error('退出失败，请刷新后重试');
    return true;
  },

  // 每日打卡（每人一行，按日覆盖）：全站日榜的数据源
  async saveCheckin(stats){
    const s=await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'),{code:'login_required'});
    const user=this.session.user||{};
    const num=v=>Math.max(0,Math.min(1000000,Math.floor(Number(v)||0)));
    const payload={
      display_name:String(user.name||user.email||'学习者').slice(0,24),
      today_date:String(stats.today_date||''),
      today_new:num(stats.today_new), today_review:num(stats.today_review),
      today_quiz:num(stats.today_quiz), streak:num(stats.streak), total_words:num(stats.total_words),
      updated_at:new Date().toISOString()
    };
    const uid=String(user.id||'');
    const {data:rows,error:qerr}=await this.cloud.database.from('daily_checkins')
      .select('id').eq('owner_id',uid).maybeSingle();
    if(qerr) throw qerr;
    if(rows){
      const {error}=await this.cloud.database.from('daily_checkins').update(payload).eq('id',rows.id);
      if(error) throw error;
    }else{
      const {error}=await this.cloud.database.from('daily_checkins').insert(payload);
      if(error) throw error;
    }
    return true;
  },

  // 全站日榜：所有人的今日打卡
  async listCheckins(){
    const s=await this.getSession();
    if(!s) throw Object.assign(new Error('请先登录 WorkBuddy 账号'),{code:'login_required'});
    const {data,error}=await this.cloud.database.from('daily_checkins')
      .select('owner_id,display_name,today_date,today_new,today_review,today_quiz,streak,total_words,updated_at')
      .limit(200);
    if(error) throw error;
    return data||[];
  }
};
