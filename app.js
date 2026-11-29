import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_ANON_KEY, BUCKET } from './config.js';

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const POST_COLS = 'id,caption,nickname,width,height,like_count,comment_count,created_at';
const PAGE = 24;

/* ── 아이콘 ── */
const I = {
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.6 4.5 7.1 4.5c2 0 3.6 1.1 4.9 2.8 1.3-1.7 2.9-2.8 4.9-2.8 3.5 0 5.7 3.5 4.4 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg>',
  comment: '<svg viewBox="0 0 24 24"><path d="M20 11.5c0 4.1-3.6 7.5-8 7.5-1.1 0-2.2-.2-3.2-.6L4 20l1.4-3.8C4.5 14.9 4 13.3 4 11.5 4 7.4 7.6 4 12 4s8 3.4 8 7.5z"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

/* ── 브라우저 저장 (내 글 표시, 좋아요, 닉네임) ── */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
};
const uuid = () => crypto.randomUUID();
let token = store.get('jjini-token', null);
if (!token) { token = uuid(); store.set('jjini-token', token); }
const liked = new Set(store.get('jjini-liked', []));
const mine = new Set(store.get('jjini-mine', []));
const saveSets = () => { store.set('jjini-liked', [...liked]); store.set('jjini-mine', [...mine]); };
let nick = store.get('jjini-nick', '');
const setNick = n => { nick = n; store.set('jjini-nick', n); };
let admin = false;

const photo = (folder, id) => db.storage.from(BUCKET).getPublicUrl(`${folder}/${id}.jpg`).data.publicUrl;
const initial = n => esc([...(n || '익')][0]);

function ago(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return '방금 전';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  if (s < 604800) return `${Math.floor(s / 86400)}일 전`;
  const d = new Date(iso); return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}

let toastTimer;
function toast(m, bad = false) {
  const t = $('#toast'); t.textContent = m; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), 2600);
}
function koErr(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 올바르지 않아요.';
  if (/row-level security|permission denied|Unauthorized/i.test(m)) return '권한이 없어요.';
  if (/maximum allowed size|too large|Payload/i.test(m)) return '사진 용량이 너무 커요.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '인터넷 연결을 확인해 주세요.';
  return m;
}

/* ───────────── 피드 ───────────── */
const feed = { posts: [], offset: 0, done: false, loading: false, sort: 'new' };

const card = p => `
  <article class="card" data-id="${p.id}">
    <a href="#p/${p.id}" class="card-img"><img src="${photo('thumbs', p.id)}" alt="${esc(p.caption || '강아지 사진')}" loading="lazy" onerror="this.closest('.card').classList.add('broken')"></a>
    <div class="card-body">
      ${p.caption ? `<p class="cap">${esc(p.caption)}</p>` : ''}
      <div class="card-meta">
        <span class="who"><span class="avatar xs">${initial(p.nickname)}</span>${esc(p.nickname)}</span>
        <span class="stats"><span class="${liked.has(p.id) ? 'on' : ''}">${I.heart}${p.like_count}</span><span>${I.comment}${p.comment_count}</span></span>
      </div>
    </div>
  </article>`;

function syncCard(p) {
  const i = feed.posts.findIndex(x => x.id === p.id);
  if (i >= 0) feed.posts[i] = { ...feed.posts[i], ...p };
  const el = $(`.card[data-id="${p.id}"]`);
  if (el) el.outerHTML = card(feed.posts[i] || p);
}

async function loadTotal() {
  const { count } = await db.from('jjini_posts').select('id', { count: 'exact', head: true });
  $('#total').textContent = count ? `사진 ${count.toLocaleString()}장` : '';
}

async function loadMore(reset = false) {
  if (reset) { feed.posts = []; feed.offset = 0; feed.done = false; $('#grid').innerHTML = ''; $('#empty').hidden = true; }
  if (feed.loading || feed.done) return;
  feed.loading = true; $('#feed-status').textContent = '불러오는 중…';
  try {
    let q = db.from('jjini_posts').select(POST_COLS);
    q = feed.sort === 'popular'
      ? q.order('like_count', { ascending: false }).order('created_at', { ascending: false })
      : q.order('created_at', { ascending: false });
    const { data, error } = await q.range(feed.offset, feed.offset + PAGE - 1);
    if (error) throw error;
    const fresh = data.filter(p => !feed.posts.some(x => x.id === p.id));
    feed.posts.push(...fresh); feed.offset += data.length;
    if (data.length < PAGE) feed.done = true;
    $('#grid').insertAdjacentHTML('beforeend', fresh.map(card).join(''));
    $('#empty').hidden = feed.posts.length > 0;
    $('#feed-status').textContent = '';
  } catch (e) {
    $('#feed-status').textContent = '사진을 불러오지 못했어요. ' + koErr(e);
  } finally { feed.loading = false; }
}

new IntersectionObserver(es => { if (es[0].isIntersecting) loadMore(); }, { rootMargin: '600px' }).observe($('#sentinel'));

$$('.tabs .tab').forEach(b => b.addEventListener('click', () => {
  if (b.dataset.sort === feed.sort) return;
  $$('.tabs .tab').forEach(x => x.classList.toggle('on', x === b));
  feed.sort = b.dataset.sort; loadMore(true);
}));

/* ───────────── 사진 올리기 ───────────── */
const upDlg = $('#upload-dlg');
let picked = null;

function resetUpload() {
  picked = null; $('#file').value = ''; $('#preview').hidden = true; $('#preview').removeAttribute('src');
  $('#drop-empty').hidden = false; $('#caption').value = ''; $('#cap-count').textContent = '0 / 500'; $('#upload-msg').textContent = '';
}
$$('[data-open-upload]').forEach(b => b.addEventListener('click', () => { $('#nick').value = nick; upDlg.showModal(); }));

function pick(file) {
  $('#upload-msg').textContent = '';
  if (!file) return;
  if (!/^image\//.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) return ($('#upload-msg').textContent = '사진 파일만 올릴 수 있어요.');
  if (file.size > 20 * 1024 * 1024) return ($('#upload-msg').textContent = '20MB 이하 사진만 올릴 수 있어요.');
  picked = file;
  const pv = $('#preview'); pv.src = URL.createObjectURL(file); pv.hidden = false; $('#drop-empty').hidden = true;
}
$('#file').addEventListener('change', e => pick(e.target.files[0]));
const drop = $('#drop');
['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => pick(e.dataTransfer.files[0]));
$('#caption').addEventListener('input', e => ($('#cap-count').textContent = `${e.target.value.length} / 500`));

function loadImg(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
}
async function resize(file, max, quality) {
  let src;
  try { src = await createImageBitmap(file); } catch { src = await loadImg(URL.createObjectURL(file)); }
  const w0 = src.width, h0 = src.height, s = Math.min(1, max / Math.max(w0, h0));
  const w = Math.round(w0 * s), h = Math.round(h0 * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(src, 0, 0, w, h);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
  if (!blob) throw new Error('사진을 변환하지 못했어요.');
  return { blob, w, h };
}

async function createPost(file, caption, nickname) {
  let big, small;
  try { big = await resize(file, 1600, 0.86); small = await resize(file, 720, 0.8); }
  catch { throw new Error('이 사진 형식은 이 브라우저에서 열 수 없어요. JPG나 PNG로 올려 주세요.'); }
  const id = uuid(), paths = [`posts/${id}.jpg`, `thumbs/${id}.jpg`];
  const up = async (path, blob) => {
    const { error } = await db.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
    if (error) throw error;
  };
  try {
    await up(paths[0], big.blob); await up(paths[1], small.blob);
    const row = { id, caption, nickname, width: big.w, height: big.h, owner_token: token };
    const { error } = await db.from('jjini_posts').insert(row);
    if (error) throw error;
  } catch (e) {
    await db.storage.from(BUCKET).remove(paths).catch(() => { });
    throw e;
  }
  mine.add(id); saveSets();
  return { id, caption, nickname, width: big.w, height: big.h, like_count: 0, comment_count: 0, created_at: new Date().toISOString() };
}

$('#upload-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!picked) return ($('#upload-msg').textContent = '사진을 먼저 선택해 주세요.');
  const btn = $('#upload-btn'); btn.disabled = true; btn.textContent = '올리는 중…'; $('#upload-msg').textContent = '';
  try {
    const n = $('#nick').value.trim() || '익명'; setNick(n === '익명' ? '' : n);
    const p = await createPost(picked, $('#caption').value.trim(), n);
    if (feed.sort === 'new') { feed.posts.unshift(p); feed.offset++; $('#grid').insertAdjacentHTML('afterbegin', card(p)); }
    $('#empty').hidden = true; loadTotal();
    upDlg.close(); resetUpload(); toast('사진을 올렸어요! 🐾');
  } catch (err) {
    $('#upload-msg').textContent = koErr(err);
  } finally { btn.disabled = false; btn.textContent = '올리기'; }
});
upDlg.addEventListener('close', () => { if (!$('#upload-btn').disabled) resetUpload(); });

/* ───────────── 사진 상세 (댓글·좋아요) ───────────── */
const postDlg = $('#post-dlg');
let current = null;

const commentItem = c => `
  <li data-cid="${c.id}">
    <span class="avatar sm">${initial(c.nickname)}</span>
    <div class="c-main"><p><b>${esc(c.nickname)}</b> ${esc(c.body)}</p>
      <small>${ago(c.created_at)}${mine.has(c.id) || admin ? ` · <button class="link-btn" data-del-comment="${c.id}">삭제</button>` : ''}</small></div>
  </li>`;

async function openPost(id) {
  if (!postDlg.open) postDlg.showModal();
  current = { id };
  $('#post-view').innerHTML = '<div class="pv-loading"><span class="spinner"></span></div>';
  const { data: p, error } = await db.from('jjini_posts').select(POST_COLS).eq('id', id).maybeSingle();
  if (current?.id !== id) return;
  if (error || !p) {
    $('#post-view').innerHTML = `<div class="pv-missing"><p>삭제되었거나 없는 사진이에요.</p><button class="btn" data-close>닫기</button></div>`;
    return;
  }
  current = p; renderPost(p); loadComments(p.id);
}

function renderPost(p) {
  const canDel = mine.has(p.id) || admin;
  $('#post-view').innerHTML = `
  <div class="pv">
    <div class="pv-img"><img src="${photo('posts', p.id)}" alt="${esc(p.caption || '강아지 사진')}"></div>
    <div class="pv-side">
      <header class="pv-head">
        <span class="avatar">${initial(p.nickname)}</span>
        <div class="pv-who"><b>${esc(p.nickname)}</b><small>${ago(p.created_at)}</small></div>
        <button class="icon-btn" data-close aria-label="닫기">${I.close}</button>
      </header>
      <div class="pv-scroll">
        ${p.caption ? `<p class="pv-cap">${esc(p.caption)}</p>` : ''}
        <ul class="comments" id="comments"><li class="muted">댓글 불러오는 중…</li></ul>
      </div>
      <div class="pv-actions">
        <button class="icon-btn like ${liked.has(p.id) ? 'on' : ''}" id="like-btn" aria-label="좋아요">${I.heart}</button>
        <button class="icon-btn" id="focus-comment" aria-label="댓글 달기">${I.comment}</button>
        <button class="icon-btn" id="share-btn" aria-label="링크 복사">${I.link}</button>
        ${canDel ? `<button class="icon-btn danger" id="del-post" aria-label="사진 삭제">${I.trash}</button>` : ''}
        <span class="likes">좋아요 <b id="like-count">${p.like_count}</b>개</span>
      </div>
      <form class="comment-form" id="comment-form">
        <input id="c-nick" maxlength="20" placeholder="닉네임" value="${esc(nick)}" aria-label="닉네임">
        <input id="c-body" maxlength="300" placeholder="댓글 달기…" autocomplete="off" aria-label="댓글">
        <button class="post-btn" id="c-submit">게시</button>
      </form>
    </div>
  </div>`;

  $('#like-btn').onclick = async () => {
    const btn = $('#like-btn'), on = !liked.has(p.id); btn.disabled = true;
    const { data, error } = await db.rpc('jjini_like', { p_id: p.id, p_delta: on ? 1 : -1 });
    btn.disabled = false;
    if (error) return toast(koErr(error), true);
    on ? liked.add(p.id) : liked.delete(p.id); saveSets();
    p.like_count = typeof data === 'number' ? data : p.like_count + (on ? 1 : -1);
    btn.classList.toggle('on', on); btn.classList.toggle('pop', on); $('#like-count').textContent = p.like_count;
    syncCard(p);
  };
  $('.pv-img img').ondblclick = () => { if (!liked.has(p.id)) $('#like-btn').click(); };
  $('#focus-comment').onclick = () => $('#c-body').focus();
  $('#share-btn').onclick = async () => {
    const link = location.origin + location.pathname + '#p/' + p.id;
    try { await navigator.clipboard.writeText(link); toast('링크를 복사했어요'); } catch { toast('복사하지 못했어요', true); }
  };
  $('#del-post')?.addEventListener('click', async () => {
    if (!confirm('이 사진을 삭제할까요? 댓글도 함께 사라져요.')) return;
    const { data, error } = await db.rpc('jjini_delete_post', { p_id: p.id, p_token: token });
    if (error || !data) return toast(error ? koErr(error) : '삭제 권한이 없어요.', true);
    await db.storage.from(BUCKET).remove([`posts/${p.id}.jpg`, `thumbs/${p.id}.jpg`]).catch(() => { });
    feed.posts = feed.posts.filter(x => x.id !== p.id); feed.offset = Math.max(0, feed.offset - 1);
    $(`.card[data-id="${p.id}"]`)?.remove(); $('#empty').hidden = feed.posts.length > 0; loadTotal();
    postDlg.close(); toast('삭제했어요');
  });
  $('#comment-form').onsubmit = async e => {
    e.preventDefault();
    const body = $('#c-body').value.trim(); if (!body) return $('#c-body').focus();
    const n = $('#c-nick').value.trim() || '익명'; setNick(n === '익명' ? '' : n);
    const btn = $('#c-submit'); btn.disabled = true;
    const id = uuid();
    const { error } = await db.from('jjini_comments').insert({ id, post_id: p.id, nickname: n, body, owner_token: token });
    btn.disabled = false;
    if (error) return toast(koErr(error), true);
    mine.add(id); saveSets(); $('#c-body').value = '';
    p.comment_count++; syncCard(p); await loadComments(p.id, true);
  };
  $('#comments').onclick = async e => {
    const cid = e.target.dataset?.delComment; if (!cid) return;
    if (!confirm('댓글을 삭제할까요?')) return;
    const { data, error } = await db.rpc('jjini_delete_comment', { p_id: cid, p_token: token });
    if (error || !data) return toast(error ? koErr(error) : '삭제 권한이 없어요.', true);
    p.comment_count = Math.max(0, p.comment_count - 1); syncCard(p); loadComments(p.id);
  };
}

async function loadComments(postId, scrollEnd = false) {
  const { data, error } = await db.from('jjini_comments').select('id,post_id,nickname,body,created_at').eq('post_id', postId).order('created_at');
  const ul = $('#comments');
  if (current?.id !== postId || !ul) return;
  if (error) { ul.innerHTML = `<li class="muted">${esc(koErr(error))}</li>`; return; }
  ul.innerHTML = data.map(commentItem).join('') || '<li class="muted first">아직 댓글이 없어요. 첫 댓글을 남겨 보세요!</li>';
  if (scrollEnd) { const sc = $('.pv-scroll'); sc.scrollTop = sc.scrollHeight; }
}

postDlg.addEventListener('close', () => {
  current = null;
  if (location.hash.startsWith('#p/')) history.replaceState(null, '', location.pathname + location.search);
});

/* ───────────── 공통: 대화상자 닫기 ───────────── */
$$('dialog').forEach(d => d.addEventListener('click', e => {
  if (e.target === d || e.target.closest('[data-close]')) d.close();
}));

/* ───────────── 관리자 ───────────── */
const adminDlg = $('#admin-dlg');
async function refreshAdmin() {
  const { data: { session } } = await db.auth.getSession();
  admin = session ? !!(await db.rpc('is_admin')).data : false;
  $('#admin-badge').hidden = !admin;
  $('#admin-link').hidden = admin;
}
$('#admin-link').onclick = () => adminDlg.showModal();
$('#admin-form').onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target); $('#admin-msg').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
  if (error) return ($('#admin-msg').textContent = koErr(error));
  await refreshAdmin();
  if (!admin) { await db.auth.signOut(); return ($('#admin-msg').textContent = '관리자 권한이 없는 계정이에요.'); }
  adminDlg.close(); e.target.reset(); toast('관리자 모드로 전환했어요');
  if (current?.created_at) renderPost(current), loadComments(current.id);
};
$('#logout').onclick = async () => {
  await db.auth.signOut(); await refreshAdmin(); toast('로그아웃했어요');
  if (current?.created_at) renderPost(current), loadComments(current.id);
};

/* ───────────── 라우팅 & 시작 ───────────── */
function route() {
  const m = location.hash.match(/^#p\/([0-9a-f-]{36})$/i);
  if (m) openPost(m[1]);
  else if (postDlg.open) postDlg.close();
}
window.addEventListener('hashchange', route);

refreshAdmin().catch(() => { });
loadTotal().catch(() => { });
loadMore(true);
route();
