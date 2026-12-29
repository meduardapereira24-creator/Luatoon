// Lua Toon — frontend (vanilla JS, SPA por hash)
const app = document.getElementById('app');
const authArea = document.getElementById('auth-area');
let me = null;
let token = localStorage.getItem('lua-toon-token') || null;

function headers(json) {
  const h = {};
  if (json) h['Content-Type'] = 'application/json';
  if (token) h.Authorization = 'Bearer ' + token;
  return h;
}
const apiCache = new Map();
async function api(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const cacheable = method === 'GET' && /^\/api\/(home|manhwas|genres)/.test(path);
  if (cacheable && apiCache.has(path)) {
    const hit = apiCache.get(path);
    if (Date.now() - hit.at < 60000) return hit.data;
  }
  const res = await fetch(path, { ...opts, headers: { ...headers(opts.json !== false), ...(opts.headers || {}) } });
  let data = {};
  try { data = await res.json(); } catch { /* sem JSON */ }
  if (!res.ok) throw new Error(data.error || ('Erro ' + res.status));
  if (cacheable) apiCache.set(path, { at: Date.now(), data });
  if (method !== 'GET') apiCache.clear();
  return data;
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function coverImg(m) { if (!m.cover_url) return 'https://placehold.co/300x420/2d1d40/c9a7ff?text=Lua+Toon'; const u = String(m.cover_url); return esc(u.startsWith('/img/') ? u + '?w=700' : u); }
function adultClass(m) { return m && m.is_adult ? ' adult-cover' : ''; }
// Olhinho de borrar capas +18 (preferência guardada no navegador; padrão: borrado)
const EYE_OPEN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
let blurAdult = localStorage.getItem('lua-toon-blur-adult') !== '0';
function applyBlurAdult() {
  document.body.classList.toggle('blur-adult', blurAdult);
  const btn = document.getElementById('adult-blur-btn');
  if (btn) {
    btn.innerHTML = blurAdult ? EYE_OFF_SVG : EYE_OPEN_SVG;
    btn.classList.toggle('active', blurAdult);
    btn.title = blurAdult ? 'Capas +18 borradas — clique para mostrar' : 'Borrar capas +18';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', String(blurAdult));
  }
}
const adultBlurBtn = document.getElementById('adult-blur-btn');
if (adultBlurBtn) adultBlurBtn.onclick = () => {
  blurAdult = !blurAdult;
  localStorage.setItem('lua-toon-blur-adult', blurAdult ? '1' : '0');
  applyBlurAdult();
};
applyBlurAdult();
function starLine(m) { return m.avg_rating ? `<span class="stars">★ ${m.avg_rating}</span> <span class="meta">(${m.rating_count})</span>` : '<span class="meta">Sem avaliação ainda</span>'; }
function cardHTML(m) {
  return `<article class="card">
    <div class="card-cover">
      <a href="#/obra/${m.id}"><img class="${adultClass(m).trim()}" src="${coverImg(m)}" alt="Capa de ${esc(m.title)}" loading="lazy"></a>
      <button type="button" class="fav-heart${m.is_favorite ? ' active' : ''}" data-fav="${m.id}" aria-label="Favoritar ${esc(m.title)}">${m.is_favorite ? '♥' : '♡'}</button>
    </div>
    <div class="card-body">
      <h3><a href="#/obra/${m.id}">${esc(m.title)}</a></h3>
      <div class="meta">${esc(m.status)}${m.is_adult ? ' <span class="tag" style="background:#e11d48;color:#fff">+18</span>' : ''}</div>
      <div>${starLine(m)} <span class="meta">· ♥ ${m.favorite_count} · ${m.chapter_count} cap.</span></div>
      <div>${(m.genres || []).map(g => `<span class="tag">${esc(g)}</span>`).join('')}</div>
    </div>
  </article>`;
}
function setToken(t, user) {
  token = t; me = user;
  if (t) localStorage.setItem('lua-toon-token', t); else localStorage.removeItem('lua-toon-token');
  renderAuthArea();
}
async function loadMe() {
  if (!token) { me = null; return; }
  try { const d = await api('/api/auth/me'); me = d.user; } catch { setToken(null, null); }
}
function renderAuthArea() {
  if (me) {
    authArea.innerHTML = `<span>Olá, ${esc(me.name)}</span>
      <a href="#/perfil"><button class="ghost" type="button">Perfil</button></a>
      ${me.is_admin ? `<a href="#/postar"><button type="button">+ Postar</button></a>` : ''}
      <button type="button" id="logout-btn">Sair</button>`;
    document.getElementById('logout-btn').onclick = () => { setToken(null, null); location.hash = '#/'; route(); };
  } else {
    authArea.innerHTML = `<button type="button" id="open-auth-btn">Entrar / Criar conta</button>`;
    document.getElementById('open-auth-btn').onclick = () => openAuthModal('entrar');
  }
}
document.getElementById('search-btn').onclick = () => {
  const q = document.getElementById('global-search').value.trim();
  location.hash = '#/biblioteca' + (q ? '?q=' + encodeURIComponent(q) : '');
};
document.getElementById('global-search').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('search-btn').click(); });

document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-fav]');
  if (!btn) return;
  e.preventDefault();
  if (!me) { location.hash = '#/entrar'; return; }
  try {
    const r = await api(`/api/manhwas/${btn.dataset.fav}/favorite`, { method: 'POST' });
    btn.textContent = r.favorited ? '♥' : '♡';
    btn.classList.toggle('active', r.favorited);
  } catch (err) { msg(err.message); }
});

function topCardHTML(m) {
  return `<article class="top-card">
    <div class="top-cover"><a href="#/obra/${m.id}"><img class="${adultClass(m).trim()}" src="${coverImg(m)}" alt="Capa de ${esc(m.title)}" loading="lazy"></a>
    <button type="button" class="fav-heart${m.is_favorite ? ' active' : ''}" data-fav="${m.id}" aria-label="Favoritar ${esc(m.title)}">${m.is_favorite ? '♥' : '♡'}</button>
    ${m.is_adult ? '<span class="top-adult">+18</span>' : ''}</div>
    <h3><a href="#/obra/${m.id}">${esc(m.title)}</a></h3>
    <div class="top-rating"><span class="stars">★</span> ${m.avg_rating || '—'}${m.rating_count ? ` <span class="meta">(${m.rating_count})</span>` : ''}</div>
  </article>`;
}

async function renderHome() {
  const d = await api('/api/home');
  const cont = me ? await api('/api/me/continue-reading').catch(() => ({ items: [] })) : { items: [] };
  const slides = d.recent.slice(0, 5);
  const seen = new Set();
  const featured = [...(d.top_rated || []), ...(d.most_favorited || []), ...(d.recent || [])]
    .filter(m => !seen.has(m.id) && seen.add(m.id))
    .sort((a, b) => (b.avg_rating || 0) - (a.avg_rating || 0) || (b.rating_count || 0) - (a.rating_count || 0) || (b.favorite_count || 0) - (a.favorite_count || 0))
    .slice(0, 10);
  app.innerHTML = `
    ${slides.length ? `<section class="carousel" id="home-carousel">
      ${slides.map((m, i) => `<div class="carousel-slide${i === 0 ? ' active' : ''}">
        <div class="carousel-bg${adultClass(m)}" style="background-image:url('${coverImg(m)}')"></div>
        <div class="carousel-shade"></div>
        <div class="carousel-content">
          <div class="carousel-badges"><span class="carousel-badge">${m.chapter_count || 0} caps</span>${m.avg_rating ? `<span class="carousel-stars">★ ${m.avg_rating}</span>` : ''}${m.is_adult ? '<span class="carousel-badge adult">+18</span>' : ''}</div>
          <h2 class="carousel-title">${esc(m.title)}</h2>
          ${(m.genres || []).length ? `<div class="carousel-genres">${m.genres.slice(0, 4).map(g => `<span>${esc(g)}</span>`).join('')}</div>` : ''}
          <p class="carousel-synopsis">${esc(m.synopsis || 'Leitura sob a luz da lua. Romance, drama e fantasia para ler com carinho.')}</p>
          <div class="carousel-actions">
            <a href="#/obra/${m.id}"><button type="button" class="carousel-read">Ler agora</button></a>
            <button type="button" class="carousel-fav${m.is_favorite ? ' active' : ''}" data-fav="${m.id}" aria-label="Favoritar ${esc(m.title)}">${m.is_favorite ? '♥' : '♡'}</button>
          </div>
        </div>
      </div>`).join('')}
      <div class="carousel-dots">${slides.map((m, i) => `<button type="button" class="carousel-dot${i === 0 ? ' active' : ''}" data-slide="${i}" aria-label="Obra ${i + 1}"></button>`).join('')}</div>
    </section>` : `<section class="hero">
      <h1>🌙 Lua Toon</h1>
      <p>Leitura sob a luz da lua.</p>
      <p><a href="#/biblioteca"><button type="button">Explorar a biblioteca</button></a></p>
    </section>`}
    ${featured.length ? `<div class="section-head"><div><h2 class="section-title">🌙 Escolhas da Lua</h2><p class="section-sub">Romances escolhidos pra ler</p></div><a class="section-more" href="#/biblioteca">Ver biblioteca →</a></div>
    <div class="top-row">${featured.map(m => topCardHTML(m)).join('')}</div>` : ''}
    ${cont.items.length ? `<h2 class="section-title">Continuar lendo</h2>
    <div class="continue-row">${cont.items.map(it => {
      const total = it.manhwa.chapter_count || 0;
      const cap = it.chapter ? it.chapter.number : 0;
      const pct = total ? Math.min(100, Math.round(cap / total * 100)) : 0;
      return `<div class="continue-card">
        <img class="${adultClass(it.manhwa).trim()}" src="${coverImg(it.manhwa)}" alt="${esc(it.manhwa.title)}">
        <div class="continue-info">
          <h3>${esc(it.manhwa.title)}</h3>
          <p class="meta">Cap. ${cap} de ${total} <span class="tag">${esc(it.manhwa.status)}</span></p>
          <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
          <div class="continue-foot"><span class="meta">${pct}%</span><a href="#/ler/${it.manhwa.id}/${it.chapter ? it.chapter.id : ''}"><button type="button">Continuar</button></a></div>
        </div>
      </div>`;
    }).join('')}</div>` : ''}
    <div class="section-head"><div><h2 class="section-title">Atualizações recentes</h2><p class="section-sub">Capítulos fresquinhos, direto do forno</p></div><a class="section-more" href="#/biblioteca?view=recentes">Ver todas →</a></div>
    ${d.recent.length ? `<div class="grid">${d.recent.map(cardHTML).join('')}</div>` : '<div class="empty">A biblioteca ainda está vazia. Volte em breve! 🌙</div>'}
    <h2 class="section-title">Mais favoritados</h2>
    ${d.most_favorited.length ? `<div class="grid">${d.most_favorited.map(cardHTML).join('')}</div>` : '<p class="meta">Nenhum favorito ainda.</p>'}`;
  const carousel = document.getElementById('home-carousel');
  if (carousel && slides.length > 1) {
    let current = 0, timer = null;
    const show = i => {
      current = (i + slides.length) % slides.length;
      carousel.querySelectorAll('.carousel-slide').forEach((el, j) => el.classList.toggle('active', j === current));
      carousel.querySelectorAll('.carousel-dot').forEach((el, j) => el.classList.toggle('active', j === current));
    };
    const restart = () => { clearInterval(timer); timer = setInterval(() => show(current + 1), 5000); };
    carousel.querySelectorAll('.carousel-dot').forEach(dot => dot.onclick = () => { show(Number(dot.dataset.slide)); restart(); });
    let startX = null;
    carousel.addEventListener('touchstart', e => { startX = e.touches[0].clientX; }, { passive: true });
    carousel.addEventListener('touchend', e => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 40) { show(current + (dx < 0 ? 1 : -1)); restart(); }
      startX = null;
    }, { passive: true });
    // Arrastar com o mouse no PC também passa pro lado
    let dragX = null, dragged = false;
    carousel.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') { dragX = e.clientX; dragged = false; } });
    carousel.addEventListener('pointerup', e => {
      if (dragX === null) return;
      const dx = e.clientX - dragX;
      if (Math.abs(dx) > 40) { show(current + (dx < 0 ? 1 : -1)); restart(); dragged = true; }
      dragX = null;
    });
    carousel.addEventListener('click', e => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);
    carousel.addEventListener('mouseenter', () => clearInterval(timer));
    carousel.addEventListener('mouseleave', restart);
    restart();
  }
}

async function renderLibrary() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const q = params.get('q') || '';
  const view = params.get('view') || '';
  const viewTitles = { recentes: 'Recentes', completas: 'Completas', ranking: 'Ranking' };
  const genres = await api('/api/genres').then(d => d.genres).catch(() => []);
  app.innerHTML = `
    <h1 class="section-title">${viewTitles[view] || 'Biblioteca'}</h1>
    <div class="filters">
      <input id="f-q" type="search" placeholder="Buscar por título, autora ou sinopse..." value="${esc(q)}" style="max-width:320px">
      <select id="f-genre"><option value="">Todos os gêneros</option>${genres.map(g => `<option>${esc(g)}</option>`).join('')}</select>
      <select id="f-status"><option value="">Todos os status</option><option>Em andamento</option><option ${view === 'completas' ? 'selected' : ''}>Concluído</option><option>Pausado</option></select>
      <select id="f-sort"><option value="recent" ${view === 'recentes' ? 'selected' : ''}>Mais recentes</option><option value="rating" ${view === 'ranking' ? 'selected' : ''}>Melhor avaliados</option><option value="favorites">Mais favoritados</option><option value="title">A–Z</option></select>
      <button type="button" id="f-apply">Buscar</button>
    </div>
    <div id="lib-results"></div>`;
  const load = async () => {
    const qs = new URLSearchParams({
      search: document.getElementById('f-q').value.trim(),
      genre: document.getElementById('f-genre').value,
      status: document.getElementById('f-status').value,
      sort: document.getElementById('f-sort').value,
    });
    const d = await api('/api/manhwas?' + qs.toString());
    const results = document.getElementById('lib-results');
    if (!results) return;
    results.innerHTML = d.manhwas.length
      ? `<div class="grid">${d.manhwas.map(cardHTML).join('')}</div>`
      : '<div class="empty">Nenhum manhwa encontrado com esses filtros.</div>';
  };
  document.getElementById('f-apply').onclick = load;
  await load();
}

function fmtDate(s) {
  if (!s) return '';
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  if (isNaN(d)) return esc(s);
  const diff = Date.now() - d.getTime();
  const h = Math.floor(diff / 3600000);
  if (h < 1) return 'agora';
  if (h < 24) return h + ' h';
  const days = Math.floor(h / 24);
  if (days < 7) return days + ' d';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}
function relTime(s) {
  if (!s) return '';
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  if (isNaN(d)) return esc(s);
  const diff = Date.now() - d.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return 'há ' + min + ' min';
  const h = Math.floor(min / 60);
  if (h < 24) return 'há ' + h + ' h';
  const days = Math.floor(h / 24);
  if (days === 1) return 'há um dia';
  if (days < 30) return 'há ' + days + ' dias';
  return d.toLocaleDateString('pt-BR');
}

async function renderTitle(id) {
  const d = await api('/api/manhwas/' + id);
  const m = d.manhwa;
  const commentsData = await api('/api/manhwas/' + id + '/comments').catch(() => ({ comments: [] }));
  let comments = commentsData.comments || [];
  const cont = me ? await api('/api/me/continue-reading').catch(() => ({ items: [] })) : { items: [] };
  const mine = (cont.items || []).find(it => String(it.manhwa.id) === String(id));
  const readIds = new Set();
  try { (JSON.parse(localStorage.getItem('lua-toon-read') || '[]')).forEach(x => readIds.add(String(x))); } catch {}
  if (mine && mine.chapter) readIds.add(String(mine.chapter.id));
  const chaptersAsc = [...d.chapters].sort((a, b) => a.number - b.number);
  const first = chaptersAsc[0] || null;
  const continueCh = mine && mine.chapter ? d.chapters.find(c => String(c.id) === String(mine.chapter.id)) : null;
  const recs = await api('/api/manhwas?sort=rating').then(r => (r.manhwas || []).filter(x => String(x.id) !== String(id)).slice(0, 6)).catch(() => []);
  const newestId = d.chapters.length ? String([...d.chapters].sort((a, b) => b.number - a.number)[0].id) : null;

  const chapterRow = c => `
    <li class="chapter-row">
      <button type="button" class="chapter-check${readIds.has(String(c.id)) ? ' done' : ''}" data-read-toggle="${c.id}" title="${readIds.has(String(c.id)) ? 'Marcar como não lido' : 'Marcar como lido'}" aria-label="${readIds.has(String(c.id)) ? 'Marcar capítulo como não lido' : 'Marcar capítulo como lido'}">${readIds.has(String(c.id)) ? '✓' : ''}</button>
      <a class="chapter-thumb" href="#/ler/${m.id}/${c.id}"><img src="${coverImg(m)}" alt=""></a>
      <a class="chapter-main" href="#/ler/${m.id}/${c.id}">
        <strong>Capítulo ${c.number}${c.title ? ' — ' + esc(c.title) : ''}</strong>
        <span class="meta">Cap. ${c.number} · ${fmtDate(c.created_at)} · ${c.page_count} páginas</span>
      </a>
      ${String(c.id) === newestId ? '<span class="badge-new">NOVO</span>' : ''}
      ${me && me.is_admin ? `<button type="button" class="danger" data-del-chapter="${c.id}">Apagar</button>` : ''}
    </li>`;

  const commentHTML = c => `
    <article class="comment-card">
      <div class="comment-head">
        ${c.user_avatar ? `<img class="comment-avatar" src="${esc(c.user_avatar)}" alt="">` : `<span class="comment-avatar fallback">${esc((c.user_name || '?').slice(0, 1).toUpperCase())}</span>`}
        <div><strong class="comment-name">${esc(c.user_name)}</strong><div class="meta">${relTime(c.created_at)}</div></div>
      </div>
      <p>${esc(c.text)}</p>
    </article>`;

  app.innerHTML = `
  <section class="title-hero" style="background-image:linear-gradient(to bottom, rgba(21,10,30,.25), rgba(21,10,30,.92) 78%, var(--bg)), url('${coverImg(m)}')">
    <img class="title-cover" src="${coverImg(m)}" alt="Capa de ${esc(m.title)}">
  </section>
  <div class="title-body">
    <p class="title-meta">▦ ${d.chapters.length} capítulos &nbsp; <span class="stars">★</span> ${m.avg_rating || '—'} <span class="meta">(${m.rating_count || 0})</span> &nbsp; <span class="meta">${esc(m.status)}</span></p>
    <h1 class="title-name">${esc(m.title)}</h1>
    <p class="genre-row">${(m.genres || []).map(g => `<span class="genre-pill">${esc(g)}</span>`).join('')}</p>
    ${continueCh ? `<a href="#/ler/${m.id}/${continueCh.id}"><button type="button" class="btn-continue">🌙 Continuar · Cap. ${continueCh.number}</button></a>` : ''}
    ${first ? `<a href="#/ler/${m.id}/${first.id}"><button type="button" class="btn-start">✦ Começar do início</button></a>` : '<div class="empty">Nenhum capítulo publicado ainda.</div>'}
    <div class="action-grid">
      <button type="button" class="action-btn${m.is_favorite ? ' active' : ''}" id="fav-btn"><span>${m.is_favorite ? '♥' : '♡'}</span>${m.is_favorite ? 'Favoritado' : 'Favoritar'}</button>
      <button type="button" class="action-btn" id="share-btn"><span>⤴</span>Compartilhar</button>
      <a class="action-btn" href="#capitulos"><span>☰</span>Capítulos</a>
      <a class="action-btn" href="#comentarios"><span>💬</span>Comentários</a>
    </div>
    <div class="rate-card">
      <div class="rate-top"><strong>Sua nota</strong><span id="rate-box">${[1,2,3,4,5].map(n => `<button type="button" class="star-btn" data-star="${n}" title="${n} estrelas">${n <= (m.user_rating || 0) ? '★' : '☆'}</button>`).join('')}</span></div>
      <div class="shelf-row" id="shelf-row">${['Vou Ler','Lendo','Lido','Dropado'].map(x => `<button type="button" data-shelf="${x}">${x}</button>`).join('')}</div>
    </div>
    <h3 class="synopsis-label">SINOPSE</h3>
    <p class="synopsis clamped" id="synopsis-text">${esc(m.synopsis || 'Sem sinopse por enquanto.')}</p>
    ${(m.synopsis || '').length > 220 ? '<button type="button" class="synopsis-more" id="synopsis-more">VER MAIS</button>' : ''}
    ${me && me.is_admin ? `<p class="admin-actions"><button type="button" class="ghost" id="edit-btn">Editar obra</button> <button type="button" class="danger" id="del-btn">Apagar obra</button></p>` : ''}
    <div id="title-msg"></div>

    <h2 class="section-title" id="capitulos">Capítulos</h2>
    <div class="chapter-tools">
      <input id="chapter-search" type="search" placeholder="Buscar capítulo">
      <button type="button" class="ghost" id="chapter-sort">↓↑ Recentes</button>
    </div>
    <ul class="chapter-list2" id="chapter-list">${[...d.chapters].sort((a,b)=>b.number-a.number).map(chapterRow).join('') || '<li class="empty">Nenhum capítulo publicado ainda.</li>'}</ul>

    ${me && me.is_admin ? `
    <h2 class="section-title">Postar novo capítulo</h2>
    <form id="chapter-form" class="form-card" enctype="multipart/form-data">
      <label>Número do capítulo <input name="number" type="number" min="1" placeholder="Ex.: 1"></label>
      <label>Título do capítulo <input name="title" type="text" placeholder="Ex.: O começo"></label>
      <label>Páginas (imagens, em ordem) <input name="pages" type="file" accept="image/*" multiple required></label>
      <p><button type="submit">Publicar capítulo</button></p>
      <div id="chapter-msg"></div>
    </form>` : ''}

    ${recs.length ? `<h2 class="section-title">Você também pode gostar</h2><div class="grid">${recs.map(cardHTML).join('')}</div>` : ''}

    <h2 class="section-title" id="comentarios">Comentários <span class="meta">(${comments.length})</span></h2>
    <div class="comment-tabs">
      <button type="button" class="active" data-ctab="recent">RECENTES</button>
      <button type="button" data-ctab="old">ANTIGOS</button>
    </div>
    ${me ? `<form id="comment-form" class="comment-form">
      <textarea name="text" required maxlength="500" placeholder="Comentar como você..."></textarea>
      <div class="comment-form-foot"><span class="meta" id="comment-count">0/500</span><button type="submit">➤ Comentar</button></div>
    </form>` : '<p class="meta"><a href="#/entrar">Entre na sua conta</a> para comentar.</p>'}
    <div id="comments">${comments.map(commentHTML).join('') || '<p class="meta">Seja a primeira pessoa a comentar!</p>'}</div>
  </div>`;

  const synMore = document.getElementById('synopsis-more');
  if (synMore) synMore.onclick = () => {
    const el = document.getElementById('synopsis-text');
    const clamped = el.classList.toggle('clamped');
    synMore.textContent = clamped ? 'VER MAIS' : 'VER MENOS';
  };
  const msg = t => { const el = document.getElementById('title-msg'); if (el) el.innerHTML = `<p class="notice">${esc(t)}</p>`; };
  document.getElementById('fav-btn').onclick = async () => {
    if (!me) return location.hash = '#/entrar';
    try { const r = await api(`/api/manhwas/${id}/favorite`, { method: 'POST' }); msg(r.favorited ? 'Adicionado aos favoritos! ♥' : 'Removido dos favoritos.'); route(); } catch (e) { msg(e.message); }
  };
  document.getElementById('share-btn').onclick = async () => {
    const url = location.href;
    try { if (navigator.share) await navigator.share({ title: m.title, url }); else { await navigator.clipboard.writeText(url); msg('Link copiado! 💜'); } } catch {}
  };
  document.querySelectorAll('#rate-box .star-btn').forEach(b => b.onclick = async () => {
    if (!me) return location.hash = '#/entrar';
    try { const r = await api(`/api/manhwas/${id}/rate`, { method: 'POST', json: true, body: JSON.stringify({ stars: Number(b.dataset.star) }) }); msg(`Você avaliou com ${r.user_rating} estrelas. Média: ${r.avg_rating}.`); route(); } catch (e) { msg(e.message); }
  });
  const shelfKey = 'lua-toon-shelf-' + id;
  const paintShelf = () => {
    const cur = localStorage.getItem(shelfKey) || '';
    document.querySelectorAll('#shelf-row button').forEach(b => b.classList.toggle('active', b.dataset.shelf === cur));
  };
  document.querySelectorAll('#shelf-row button').forEach(b => b.onclick = () => {
    if (localStorage.getItem(shelfKey) === b.dataset.shelf) localStorage.removeItem(shelfKey);
    else localStorage.setItem(shelfKey, b.dataset.shelf);
    paintShelf();
  });
  paintShelf();

  let recentFirst = true;
  const paintChapters = () => {
    const q = (document.getElementById('chapter-search').value || '').trim().toLowerCase();
    let list = d.chapters.filter(c => !q || String(c.number).includes(q) || (c.title || '').toLowerCase().includes(q));
    list = [...list].sort((a, b) => recentFirst ? b.number - a.number : a.number - b.number);
    document.getElementById('chapter-list').innerHTML = list.map(chapterRow).join('') || '<li class="empty">Nenhum capítulo encontrado.</li>';
    document.getElementById('chapter-sort').textContent = recentFirst ? '↓↑ Recentes' : '↑↓ Antigos';
  };
  document.getElementById('chapter-list').addEventListener('click', async e => {
    const delBtn = e.target.closest('[data-del-chapter]');
    if (delBtn) {
      if (!confirm('Apagar este capítulo? Depois você posta de novo na ordem certa.')) return;
      try { await api('/api/chapters/' + delBtn.dataset.delChapter, { method: 'DELETE' }); route(); } catch (err) { msg(err.message); }
      return;
    }
    const btn = e.target.closest('[data-read-toggle]');
    if (!btn) return;
    const cid = String(btn.dataset.readToggle);
    if (readIds.has(cid)) readIds.delete(cid); else readIds.add(cid);
    try { localStorage.setItem('lua-toon-read', JSON.stringify([...readIds])); } catch {}
    paintChapters();
  });
  document.getElementById('chapter-search').addEventListener('input', paintChapters);
  document.getElementById('chapter-sort').onclick = () => { recentFirst = !recentFirst; paintChapters(); };

  document.querySelectorAll('[data-ctab]').forEach(b => b.onclick = () => {
    document.querySelectorAll('[data-ctab]').forEach(x => x.classList.toggle('active', x === b));
    const list = b.dataset.ctab === 'old' ? [...comments].reverse() : comments;
    document.getElementById('comments').innerHTML = list.map(commentHTML).join('') || '<p class="meta">Seja a primeira pessoa a comentar!</p>';
  });
  const cf = document.getElementById('comment-form');
  if (cf) {
    const ta = cf.querySelector('textarea');
    ta.addEventListener('input', () => { document.getElementById('comment-count').textContent = ta.value.length + '/500'; });
    cf.onsubmit = async e => {
      e.preventDefault();
      try { await api(`/api/manhwas/${id}/comments`, { method: 'POST', json: true, body: JSON.stringify({ text: new FormData(cf).get('text') }) }); route(); } catch (err) { msg(err.message); }
    };
  }
  const chf = document.getElementById('chapter-form');
  if (chf) chf.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(chf);
    try {
      const res = await fetch(`/api/manhwas/${id}/chapters`, { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao publicar.');
      document.getElementById('chapter-msg').innerHTML = '<p class="notice">Capítulo publicado! 🎉</p>';
      route();
    } catch (err) { document.getElementById('chapter-msg').innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  };
  const del = document.getElementById('del-btn');
  if (del) del.onclick = async () => {
    if (!confirm('Apagar esta obra e todos os capítulos dela?')) return;
    await api(`/api/manhwas/${id}`, { method: 'DELETE' });
    location.hash = '#/biblioteca'; route();
  };
  const edit = document.getElementById('edit-btn');
  if (edit) edit.onclick = () => { location.hash = '#/postar?edit=' + id; };
}

async function renderReader(manhwaId, chapterId) {
  const d = await api(`/api/manhwas/${manhwaId}/chapters/${chapterId}`);
  const ch = d.chapter;
  const titleData = await api('/api/manhwas/' + manhwaId);
  const manhwa = titleData.manhwa;
  const comments = await api('/api/chapters/' + chapterId + '/comments');
  try { const read = JSON.parse(localStorage.getItem('lua-toon-read') || '[]'); if (!read.includes(String(chapterId))) { read.push(String(chapterId)); localStorage.setItem('lua-toon-read', JSON.stringify(read)); } } catch {}
  if (me) { api(`/api/reading/${manhwaId}/${chapterId}`, { method: 'POST' }).catch(() => {}); }
  app.innerHTML = `
    <div class="reader-top" id="reader-ui-top">
      <a class="reader-icon" href="#/obra/${manhwaId}" aria-label="Voltar para a obra">←</a>
      <div class="reader-top-info">
        <strong>${esc(manhwa.title)}</strong>
        <span>Cap. ${ch.number}${ch.title ? ' — ' + esc(ch.title) : ''}</span>
      </div>
      <a class="reader-icon" href="#/" aria-label="Início">⌂</a>
    </div>
    <div class="reader-pages" id="reader-pages">${ch.pages.length ? ch.pages.map((pg, i) => `<img src="${esc(pg.image_url)}${String(pg.image_url).startsWith('/img/') ? '?w=1080' : ''}" alt="Página ${i + 1} do capítulo ${ch.number}" loading="${i < 2 ? 'eager' : 'lazy'}" data-page="${i + 1}">`).join('') : '<div class="empty">Este capítulo ainda não tem páginas.</div>'}</div>
    <div class="reader-end">
      ${d.next ? `<a href="#/ler/${manhwaId}/${d.next.id}"><button type="button" class="btn-continue">🌙 Próximo capítulo · Cap. ${d.next.number}</button></a>` : '<p class="meta" style="text-align:center">Você chegou ao último capítulo por enquanto. 🌙</p>'}
      <a href="#/obra/${manhwaId}"><button type="button" class="btn-start">← Voltar para a obra</button></a>
    </div>
    <h2 class="section-title">Comentários do capítulo</h2>
    <div>${comments.comments.map(c => `<div class="comment"><strong>${esc(c.user_name)}</strong> <small>${relTime(c.created_at)}</small><p>${esc(c.text)}</p></div>`).join('') || '<p class="meta">Nenhum comentário ainda.</p>'}</div>
    ${me ? `<form id="ch-comment-form"><label>Comente este capítulo <textarea name="text" required maxlength="1000"></textarea></label><p><button type="submit">Comentar</button></p></form>` : '<p class="meta"><a href="#/entrar">Entre na sua conta</a> para comentar.</p>'}
    <div class="reader-page-badge" id="reader-page-badge">💬 pág. 1</div>
    <nav class="reader-bottom" id="reader-ui-bottom">
      <button type="button" id="reader-top-btn" aria-label="Voltar ao topo">↑</button>
      ${d.prev ? `<a href="#/ler/${manhwaId}/${d.prev.id}" aria-label="Capítulo anterior">‹</a>` : '<span class="reader-disabled">‹</span>'}
      <button type="button" class="reader-eye" id="reader-eye" aria-label="Esconder barras">◉</button>
      ${d.next ? `<a href="#/ler/${manhwaId}/${d.next.id}" aria-label="Próximo capítulo">›</a>` : '<span class="reader-disabled">›</span>'}
      <button type="button" id="reader-fav" aria-label="Favoritar obra">${manhwa.is_favorite ? '♥' : '♡'}</button>
      <button type="button" id="reader-menu" aria-label="Lista de capítulos">☰</button>
    </nav>
    <div class="reader-chapters" id="reader-chapters" hidden>
      <div class="reader-chapters-card">
        <div class="reader-chapters-head"><strong>Capítulos</strong><button type="button" id="reader-chapters-close">✕</button></div>
        ${[...titleData.chapters].sort((a, b) => b.number - a.number).map(c => `<a class="reader-chapter-link${String(c.id) === String(chapterId) ? ' current' : ''}" href="#/ler/${manhwaId}/${c.id}">Capítulo ${c.number}${c.title ? ' — ' + esc(c.title) : ''}<span>${c.page_count} págs.</span></a>`).join('')}
      </div>
    </div>`;
  document.body.classList.add('reader-ui-hidden');
  document.getElementById('reader-pages').addEventListener('dblclick', () => {
    const hidden = document.body.classList.toggle('reader-ui-hidden');
    document.getElementById('reader-eye').textContent = hidden ? '◎' : '◉';
  });
  document.getElementById('reader-top-btn').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const eye = document.getElementById('reader-eye');
  eye.onclick = () => {
    const hidden = document.body.classList.toggle('reader-ui-hidden');
    eye.textContent = hidden ? '◎' : '◉';
  };
  document.getElementById('reader-fav').onclick = async e => {
    if (!me) return location.hash = '#/entrar';
    try { const r = await api(`/api/manhwas/${manhwaId}/favorite`, { method: 'POST' }); e.currentTarget.textContent = r.favorited ? '♥' : '♡'; } catch {}
  };
  const menu = document.getElementById('reader-chapters');
  document.getElementById('reader-menu').onclick = () => { menu.hidden = false; };
  document.getElementById('reader-chapters-close').onclick = () => { menu.hidden = true; };
  menu.addEventListener('click', e => { if (e.target === menu) menu.hidden = true; });
  const badge = document.getElementById('reader-page-badge');
  const imgs = [...document.querySelectorAll('#reader-pages img')];
  const onScroll = () => {
    if (!document.body.contains(badge)) { window.removeEventListener('scroll', onScroll); return; }
    const mid = window.innerHeight * 0.45;
    let current = 1;
    imgs.forEach((img, i) => { if (img.getBoundingClientRect().top <= mid) current = i + 1; });
    badge.textContent = '💬 pág. ' + current;
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  const f = document.getElementById('ch-comment-form');
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    await api(`/api/chapters/${chapterId}/comments`, { method: 'POST', json: true, body: JSON.stringify({ text: new FormData(f).get('text') }) });
    route();
  };
}

async function renderFavorites() {
  if (!me) { location.hash = '#/entrar'; return; }
  const d = await api('/api/me/favorites');
  const cont = await api('/api/me/continue-reading');
  const recs = await api('/api/me/recommendations');
  app.innerHTML = `
    <h1 class="section-title">Meus favoritos</h1>
    ${d.manhwas.length ? `<div class="grid">${d.manhwas.map(cardHTML).join('')}</div>` : '<div class="empty">Você ainda não favoritou nenhum manhwa. ♥</div>'}
    <h2 class="section-title">Continue lendo</h2>
    ${cont.items.length ? `<ul class="chapter-list">${cont.items.map(it => `<li><a href="#/obra/${it.manhwa.id}">${esc(it.manhwa.title)}</a><span class="meta">Capítulo ${it.chapter ? it.chapter.number : '—'}</span></li>`).join('')}</ul>` : '<p class="meta">Nada em andamento por aqui.</p>'}
    <h2 class="section-title">Recomendações para você</h2>
    <p class="meta">${esc(recs.reason || '')}</p>
    ${recs.manhwas.length ? `<div class="grid">${recs.manhwas.map(cardHTML).join('')}</div>` : '<p class="meta">Sem recomendações por enquanto.</p>'}`;
}

// ---------- Modal de entrar / cadastrar ----------
let authModalEl = null;
function buildAuthModal() {
  if (authModalEl) return authModalEl;
  const wrap = document.createElement('div');
  wrap.className = 'auth-modal-backdrop';
  wrap.hidden = true;
  wrap.innerHTML = `
    <div class="auth-modal" role="dialog" aria-modal="true" aria-label="Entrar ou criar conta">
      <button type="button" class="auth-close" aria-label="Fechar">✕</button>
      <div class="auth-brand"><img src="/mascote.png" alt="" class="auth-mascote" onerror="this.remove()"><span>Lua Toon</span></div>
      <div class="auth-tabs" role="tablist">
        <button type="button" class="auth-tab" data-tab="entrar" role="tab">ENTRAR</button>
        <button type="button" class="auth-tab" data-tab="cadastrar" role="tab">CADASTRAR</button>
      </div>
      <form id="modal-login-form" class="auth-form" data-pane="entrar" novalidate>
        <h2 class="auth-title">Bem-vinda de volta 🌹</h2>
        <p class="auth-sub">Entre para continuar lendo</p>
        <input name="email" type="email" placeholder="Email" autocomplete="email" required>
        <div class="auth-pass"><input name="password" type="password" placeholder="Senha" autocomplete="current-password" required><button type="button" class="auth-eye" aria-label="Mostrar senha">${EYE_OFF_SVG}</button></div>
        <div class="auth-error" hidden></div>
        <button type="submit" class="auth-submit">Entrar</button>
        <p class="auth-switch">Ainda não tem conta? <button type="button" data-goto="cadastrar">Cadastre-se</button></p>
      </form>
      <form id="modal-register-form" class="auth-form" data-pane="cadastrar" novalidate>
        <h2 class="auth-title">Crie sua conta 🌙</h2>
        <p class="auth-sub">Leitura sob a luz da lua</p>
        <input name="name" type="text" placeholder="Nome" autocomplete="name" required>
        <input name="email" type="email" placeholder="Email" autocomplete="email" required>
        <div class="auth-pass"><input name="password" type="password" placeholder="Senha (mínimo 6 caracteres)" autocomplete="new-password" minlength="6" required><button type="button" class="auth-eye" aria-label="Mostrar senha">${EYE_OFF_SVG}</button></div>
        <label class="auth-birth">Data de nascimento <input name="birth_date" type="date" required></label>
        <div class="auth-error" hidden></div>
        <button type="submit" class="auth-submit">Cadastrar</button>
        <p class="auth-switch">Já tem conta? <button type="button" data-goto="entrar">Entre</button></p>
      </form>
    </div>`;
  document.body.appendChild(wrap);
  authModalEl = wrap;
  wrap.querySelector('.auth-close').onclick = closeAuthModal;
  wrap.addEventListener('click', e => { if (e.target === wrap) closeAuthModal(); });
  wrap.querySelectorAll('.auth-tab').forEach(t => t.onclick = () => switchAuthTab(t.dataset.tab));
  wrap.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => switchAuthTab(b.dataset.goto));
  wrap.querySelectorAll('.auth-eye').forEach(eye => eye.onclick = () => {
    const input = eye.parentElement.querySelector('input');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.innerHTML = show ? EYE_OPEN_SVG : EYE_OFF_SVG;
    eye.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
  });
  const showErr = (form, text) => { const el = form.querySelector('.auth-error'); el.textContent = text; el.hidden = !text; };
  const done = () => {
    closeAuthModal();
    if ((location.hash || '').startsWith('#/entrar')) location.hash = '#/';
    else route();
  };
  wrap.querySelector('#modal-login-form').onsubmit = async e => {
    e.preventDefault();
    const form = e.target;
    if (!form.reportValidity()) return;
    const fd = new FormData(form);
    showErr(form, '');
    try {
      const d = await api('/api/auth/login', { method: 'POST', json: true, body: JSON.stringify({ email: fd.get('email'), password: fd.get('password') }) });
      setToken(d.token, d.user); form.reset(); done();
    } catch (e2) { showErr(form, e2.message); }
  };
  wrap.querySelector('#modal-register-form').onsubmit = async e => {
    e.preventDefault();
    const form = e.target;
    if (!form.reportValidity()) return;
    const fd = new FormData(form);
    showErr(form, '');
    try {
      const d = await api('/api/auth/register', { method: 'POST', json: true, body: JSON.stringify({ name: fd.get('name'), email: fd.get('email'), password: fd.get('password'), birth_date: fd.get('birth_date') }) });
      setToken(d.token, d.user); form.reset(); done();
    } catch (e2) { showErr(form, e2.message); }
  };
  return wrap;
}
function switchAuthTab(tab) {
  const wrap = buildAuthModal();
  wrap.querySelectorAll('.auth-tab').forEach(t => {
    const active = t.dataset.tab === tab;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  wrap.querySelectorAll('.auth-form').forEach(f => { f.hidden = f.dataset.pane !== tab; });
}
function openAuthModal(tab = 'entrar') {
  const wrap = buildAuthModal();
  switchAuthTab(tab);
  wrap.hidden = false;
  document.body.classList.add('auth-open');
  const first = wrap.querySelector(`.auth-form[data-pane="${tab}"] input`);
  if (first) setTimeout(() => first.focus(), 50);
}
function closeAuthModal() {
  if (!authModalEl) return;
  authModalEl.hidden = true;
  document.body.classList.remove('auth-open');
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAuthModal(); });
document.addEventListener('click', e => {
  const link = e.target.closest('a[href="#/entrar"]');
  if (!link) return;
  e.preventDefault();
  openAuthModal('entrar');
});

async function renderAuth() {
  await renderHome();
  openAuthModal('entrar');
}

async function renderProfile() {
  if (!me) { location.hash = '#/entrar'; return; }
  app.innerHTML = `
    <h1 class="section-title">Meu perfil</h1>
    <form id="profile-form" class="form-card">
      <label>Nome <input name="name" value="${esc(me.name)}" required></label>
      <label>E-mail <input value="${esc(me.email)}" disabled></label>
      <label>Bio <textarea name="bio" maxlength="300">${esc(me.bio || '')}</textarea></label>
      ${me.avatar_url ? `<p><img src="${esc(me.avatar_url)}" alt="Sua foto de perfil" style="width:96px;height:96px;object-fit:cover;border-radius:50%"></p>` : ''}
      <label>Data de nascimento <input name="birth_date" type="date"></label>
      <label>Foto de perfil <input type="file" name="avatar" accept="image/*"></label>
      <p><button type="submit">Salvar perfil</button></p>
      <p class="meta">${me.is_admin ? 'Você é administradora e pode postar manhwas. 👑' : 'Conta de leitora.'}</p>
      <div id="profile-msg"></div>
    </form>
    <p><a href="#/favoritos">Ver meus favoritos →</a></p>`;
  document.getElementById('profile-form').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try { const d = await api('/api/auth/profile', { method: 'PUT', json: false, body: fd }); me = d.user; renderAuthArea(); document.getElementById('profile-msg').innerHTML = '<p class="notice">Perfil atualizado!</p>'; }
    catch (err2) { document.getElementById('profile-msg').innerHTML = `<p class="error">${esc(err2.message)}</p>`; }
  };
}

async function renderAdmin() {
  if (!me || !me.is_admin) { app.innerHTML = '<div class="empty">Só a administradora pode postar. Entre com a conta admin.</div>'; return; }
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const editId = params.get('edit');
  let existing = null;
  if (editId) existing = await api('/api/manhwas/' + editId).then(d => d.manhwa).catch(() => null);
  app.innerHTML = `
    <h1 class="section-title">${existing ? 'Editar manhwa' : 'Postar novo manhwa'}</h1>
    <form id="manhwa-form" class="form-card" enctype="multipart/form-data">
      <label>Título * <input name="title" required value="${esc(existing?.title || '')}"></label>
      <label>Autora <input name="author" value="${esc(existing?.author || '')}"></label>
      <label>Sinopse <textarea name="synopsis" maxlength="2000">${esc(existing?.synopsis || '')}</textarea></label>
      <label>Gêneros (separados por vírgula) <input name="genres" placeholder="Romance, Fantasia, Drama" value="${esc((existing?.genres || []).join(', '))}"></label>
      <label>Status <select name="status"><option ${existing?.status === 'Em andamento' ? 'selected' : ''}>Em andamento</option><option ${existing?.status === 'Concluído' ? 'selected' : ''}>Concluído</option><option ${existing?.status === 'Pausado' ? 'selected' : ''}>Pausado</option></select></label>
      <label><input name="is_adult" type="checkbox" value="1" ${existing?.is_adult ? 'checked' : ''}> Obra +18 (só maiores de idade veem)</label>
      <label>Capa (imagem) <input name="cover" type="file" accept="image/*"></label>
      <p><button type="submit">${existing ? 'Salvar alterações' : 'Publicar manhwa'}</button></p>
      <div id="admin-msg"></div>
    </form>`;
  document.getElementById('manhwa-form').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (!fd.get('is_adult')) fd.set('is_adult', '0');
    const url = existing ? '/api/manhwas/' + existing.id : '/api/manhwas';
    try {
      const res = await fetch(url, { method: existing ? 'PUT' : 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao salvar.');
      location.hash = '#/obra/' + data.manhwa.id; route();
    } catch (err2) { document.getElementById('admin-msg').innerHTML = `<p class="error">${esc(err2.message)}</p>`; }
  };
}

let routeSeq = 0;
async function route() {
  document.body.classList.remove('reader-ui-hidden');
  const mySeq = ++routeSeq;
  renderAuthArea();
  const hash = location.hash || '#/';
  const [path] = hash.slice(2).split('?');
  const parts = path.split('/').filter(Boolean);
  document.body.classList.toggle('reader-mode', parts[0] === 'ler');
  try {
    if (parts.length === 0) await renderHome();
    else if (parts[0] === 'biblioteca') await renderLibrary();
    else if (parts[0] === 'favoritos') await renderFavorites();
    else if (parts[0] === 'obra' && parts[1]) await renderTitle(parts[1]);
    else if (parts[0] === 'ler' && parts[1] && parts[2]) await renderReader(parts[1], parts[2]);
    else if (parts[0] === 'entrar') renderAuth();
    else if (parts[0] === 'perfil') await renderProfile();
    else if (parts[0] === 'postar') await renderAdmin();
    else await renderHome();
  } catch (e) {
    if (mySeq !== routeSeq) return;
    app.innerHTML = `<div class="error">${esc(e.message)}</div><p><a href="#/">Voltar ao início</a></p>`;
  }
  if (mySeq === routeSeq) window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
loadMe().then(route);
