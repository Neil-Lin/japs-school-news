import {
  articleLabel, articleTarget, defaultSelection, filterArticles, isDefaultExcluded,
  mergeArticles, normalize, pageOf, readState, safeURL, searchExcerpt, searchText,
  sourcesOf, stateURL, originalLinks,
} from './news-core.mjs';
import {loadSnapshot} from './data-client.mjs';
import {DAY, esc, taipeiDay, taipeiFormat} from './format.mjs';
import {setupLunchDialog} from './lunch-ui.mjs';
import {setupSchoolInfoDialog, showOpeningAnnouncements} from './school-info-ui.mjs';
import {snapshotHealth, sourceHealth} from './news-health.mjs';

const dateFormatter = taipeiFormat('zh-TW', {dateStyle: 'medium', timeStyle: 'short'});
const shortFormatter = taipeiFormat('zh-TW', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
const fmt = (value, formatter = dateFormatter) => {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? formatter.format(date) : '時間未提供';
};
const highlight = (text, query) => {
  const value = String(text || '');
  const term = normalize(query);
  const index = term ? value.toLocaleLowerCase('zh-TW').indexOf(term) : -1;
  if (index < 0) return esc(value);
  return esc(value.slice(0, index)) + '<mark>' + esc(value.slice(index, index + term.length))
    + '</mark>' + esc(value.slice(index + term.length));
};

if ('serviceWorker' in navigator && (location.protocol === 'https:'
  || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI), {
      scope: new URL('./', document.baseURI).pathname,
    }).catch(error => console.warn('PWA service worker registration failed', error));
  });
}

const loadData = () => loadSnapshot({baseURL: document.baseURI, schoolSlug: document.body.dataset.school});
let uiController;

function showDataState({data, mode, cacheAvailable}) {
  const node = document.querySelector('#cacheStatus');
  const stale = Date.now() - Date.parse(data.updatedAt) > DAY;
  const notes = [];
  if (mode === 'cached') notes.push('無法取得最新資料，目前顯示上次成功的公告。');
  if (stale) notes.push('來源超過 24 小時未檢查，公告可能尚未更新。');
  if (mode !== 'cached' && !cacheAvailable) notes.push('這次資料無法儲存供離線閱讀，請保持網路連線。');
  node.textContent = notes.join(' ');
  node.hidden = !notes.length;
  return {stale};
}

function setSchoolHeader(config, activeSchool) {
  const {schools, schoolMeta} = config;
  const root = new URL('./', document.baseURI);
  document.querySelector('#schoolSwitch').innerHTML = schools.map(school => (
    `<a class="school-tab ${school === activeSchool ? 'active' : ''}" href="${esc(new URL(schoolMeta[school].slug + '/', root).href)}" ${school === activeSchool ? 'aria-current="page"' : ''}>${esc(school)}</a>`
  )).join('');
  document.querySelector('#schoolTitle').innerHTML = esc(activeSchool) + ' <em>消息牆</em>';
  const official = document.querySelector('#officialSite');
  official.href = safeURL(schoolMeta[activeSchool].site);
  official.setAttribute('aria-label', activeSchool + '官方網站（另開分頁）');
}

function schoolContext(config, data) {
  const schoolMeta = config.schoolMeta || {};
  const schools = config.schools || Object.keys(schoolMeta);
  const activeSchool = schools.find(school => location.pathname.split('/').includes(schoolMeta[school]?.slug)) || schools[0];
  const articles = (data.premerged ? data.articles : mergeArticles(data.articles || []))
    .filter(article => article.schools.includes(activeSchool))
    .map(article => ({...article, searchText: searchText(article)}));
  const groups = [...new Set([
    ...config.sources.filter(source => source.school === activeSchool || source.schools?.includes(activeSchool)).map(source => source.name),
    ...articles.flatMap(sourcesOf),
  ])];
  const categories = groups.map(name => ({name, id: config.categoryIds[name]}));
  if (categories.some(category => !category.id)) throw new Error('缺少分類識別碼');
  return {activeSchool, articles, categories};
}

function renderSourceStatus(bundle, articles, activeSchool) {
  const {data, mode} = bundle;
  const today = taipeiDay();
  const todayCount = articles.filter(article => article.published && !Number.isNaN(Date.parse(article.published))
    && taipeiDay(new Date(article.published)) === today).length;
  document.querySelector('#updated').textContent = data.updatedAt
    ? '最近檢查 ' + fmt(data.updatedAt, shortFormatter) + '・今日新增 ' + todayCount + ' 筆' : '尚未更新';
  const statuses = (data.sourceStatus || []).filter(item => !item.schools || item.schools.includes(activeSchool));
  const {issues} = snapshotHealth({...data, sourceStatus: statuses});
  document.querySelector('#sourceStatus').textContent = issues.length
    ? '部分來源需要注意：' + issues.map(item => item.name).join('、') : '本校所有來源最近更新正常';
  document.querySelector('#sourceDetails').innerHTML = statuses.map(item => (
    `<li><strong>${esc(item.name)}</strong>・${esc(sourceHealth(item).label)}<br>
      最近成功：${item.lastSuccessfulAt ? esc(fmt(item.lastSuccessfulAt)) : '尚無成功紀錄'}
      ${item.error ? '<p>本次無法取得來源，歷史公告仍保留；可前往學校官網確認。</p>' : ''}
      ${sourceHealth(item).attention.map(warning => `<p>${esc(warning)}</p>`).join('')}</li>`
  )).join('');
  const {stale} = showDataState(bundle);
  const hint = document.querySelector('#statusHint');
  hint.textContent = mode === 'cached' ? '使用上次資料' : stale ? '資料待更新' : issues.length ? '部分來源待確認' : '更新詳情';
  hint.classList.toggle('warning', mode === 'cached' || stale || issues.length > 0);
}

function showCachedFallback(bundle) {
  showDataState({...bundle, mode: 'cached'});
  document.querySelector('#statusHint').textContent = '使用上次資料';
}

function renderFilters(filters, categories) {
  filters.innerHTML = [{id: '__all', name: '全部'}, ...categories].map(category => (
    `<label class="filter"><input type="checkbox" value="${esc(category.id)}"><span>${esc(category.name)}</span></label>`
  )).join('');
  return filters.querySelector('input[value="__all"]');
}

function filterSummaryText(state, categories) {
  if (state.selected.size === categories.length) return '已選全部分類';
  const omitted = categories.filter(category => isDefaultExcluded(category) && !state.selected.has(category.id));
  return `已選 ${state.selected.size}/${categories.length} 類${omitted.length ? '・未含' + omitted.map(category => category.name).join('、') : ''}`;
}

function renderAttachments(article, query) {
  const items = (article.attachments || []).filter(Boolean).map(item => {
    const name = typeof item === 'string' ? item : item.name;
    const url = typeof item === 'object' && safeURL(item.url);
    return url
      ? `<a class="attachment" href="${esc(url)}" target="_blank" rel="noopener">附件：${highlight(name, query)}<span class="sr-only">（另開分頁）</span></a>`
      : `<span class="attachment">附件：${highlight(name, query)}</span>`;
  });
  if (!items.length) return '';
  return '<div class="attachments">' + items.slice(0, 2).join('') + (items.length > 2
    ? `<details class="more-attachments"><summary>還有 ${items.length - 2} 個附件</summary>${items.slice(2).join('')}</details>` : '') + '</div>';
}

function renderOriginalLinks(article) {
  const links = originalLinks(article);
  if (links.length < 2) return '';
  return `<details class="original-links"><summary>各來源原文（${links.length}）</summary>${links.map(link => (
    `<a class="attachment" href="${esc(link.url)}" target="_blank" rel="noopener">${esc(link.sources.join('、') || '原文')}<span class="sr-only">（另開分頁）</span></a>`
  )).join('')}</details>`;
}

function renderArticle(article, query) {
  const target = articleTarget(article);
  const title = highlight(article.title, query);
  const excerpt = searchExcerpt(article.summary, query);
  return `<article class="card">
      <div class="meta"><span class="badges">${sourcesOf(article).map(source => `<span class="tag">${highlight(source, query)}</span>`).join('')}</span><time ${article.published ? `datetime="${esc(article.published)}"` : ''}>${esc(fmt(article.published))}</time></div>
      <h3>${target ? `<a href="${esc(target)}" target="_blank" rel="noopener">${title}<span class="sr-only">（另開分頁）</span></a>` : title}</h3>
      ${excerpt ? `<p class="summary match-excerpt">${highlight(excerpt, query)}</p>` : ''}
      ${target ? `<a class="read" href="${esc(target)}" target="_blank" rel="noopener" aria-label="${esc(articleLabel(article) + '：' + article.title + '（另開分頁）')}">${articleLabel(article)} <span aria-hidden="true">↗</span></a>` : '<p class="summary">來源未提供原文連結。</p>'}
      ${renderAttachments(article, query)}
      ${renderOriginalLinks(article)}
    </article>`;
}

function renderPagination(total, page, totalPages) {
  if (!total) return '';
  const first = Math.min(Math.max(1, page - 2), Math.max(1, totalPages - 4));
  const last = Math.min(totalPages, first + 4);
  return `<span class="pagination-total">共 ${totalPages} 頁 ${total} 筆</span>
      <button type="button" class="page-nav" data-page="${page - 1}" ${page === 1 ? 'disabled' : ''}>上一頁</button>
      ${Array.from({length: last - first + 1}, (_, index) => first + index).map(number => `<button type="button" class="page-number ${number === page ? 'active' : ''}" data-page="${number}" aria-label="第 ${number} 頁" ${number === page ? 'aria-current="page"' : ''}>${number}</button>`).join('')}
      <button type="button" class="page-nav" data-page="${page + 1}" ${page === totalPages ? 'disabled' : ''}>下一頁</button>`;
}

function start(bundle) {
  const {config} = bundle;
  uiController?.abort();
  uiController = new AbortController();
  const on = (target, name, handler) => target.addEventListener(name, handler, {signal: uiController.signal});
  const {activeSchool, articles, categories} = schoolContext(config, bundle.data);
  renderSourceStatus(bundle, articles, activeSchool);
  setSchoolHeader(config, activeSchool);
  showOpeningAnnouncements(articles, config.schoolMeta[activeSchool].site);

  const search = document.querySelector('#search');
  const filters = document.querySelector('#filters');
  const feed = document.querySelector('#feed');
  const pagination = document.querySelector('#pagination');
  const clearSearch = document.querySelector('#clearSearch');
  const refresh = document.querySelector('#refreshData');
  const allCheckbox = renderFilters(filters, categories);
  let state = readState(location.search, categories);
  let editingSearch = false;
  search.value = state.query;

  function paint() {
    const list = filterArticles(articles, state, categories);
    const {page, totalPages, items} = pageOf(list, state.page);
    state.page = page;
    for (const input of filters.querySelectorAll('input')) {
      input.checked = input === allCheckbox ? state.selected.size === categories.length : state.selected.has(input.value);
      input.closest('.filter').classList.toggle('active', input.checked);
    }
    allCheckbox.indeterminate = state.selected.size > 0 && state.selected.size < categories.length;
    document.querySelector('#filterSummary').textContent = filterSummaryText(state, categories);
    const message = !state.selected.size ? '請至少選擇一個分類。' : '目前沒有符合條件的消息。';
    feed.innerHTML = items.length ? items.map(article => renderArticle(article, state.query)).join('')
      : `<div class="empty"><p>${message}</p><button type="button" class="text-button" data-reset>清除搜尋並恢復預設</button></div>`;
    document.querySelector('#resultStatus').textContent = `${state.query ? `「${state.query}」・` : ''}共 ${list.length} 筆${list.length ? `・第 ${page}/${totalPages} 頁` : ''}`;
    clearSearch.hidden = !search.value;
    pagination.innerHTML = renderPagination(list.length, page, totalPages);
  }

  function saveURL(mode = 'push') {
    const url = stateURL(location.href, state, categories);
    if (url.href !== location.href) history[mode === 'replace' ? 'replaceState' : 'pushState'](null, '', url);
    const skipURL = new URL(location.href);
    skipURL.hash = 'main';
    document.querySelector('.skip-link').href = skipURL.href;
  }

  function change(mode = 'push') {
    paint();
    saveURL(mode);
  }

  function reset() {
    state = {selected: defaultSelection(categories), query: '', page: 1};
    search.value = '';
    editingSearch = false;
    change();
  }

  on(filters, 'change', event => {
    const input = event.target;
    if (input === allCheckbox) state.selected = input.checked ? new Set(categories.map(category => category.id)) : new Set();
    else if (input.checked) state.selected.add(input.value);
    else state.selected.delete(input.value);
    state.page = 1;
    editingSearch = false;
    change();
  });
  const updateSearch = () => {
    const query = search.value.trim();
    if (query === state.query) {
      clearSearch.hidden = !search.value;
      return;
    }
    state.query = query;
    state.page = 1;
    change(editingSearch ? 'replace' : 'push');
    editingSearch = true;
  };
  on(search, 'input', event => {
    if (!event.isComposing) updateSearch();
  });
  on(search, 'compositionend', updateSearch);
  on(search, 'blur', () => { editingSearch = false; });
  on(clearSearch, 'click', () => {
    search.value = '';
    editingSearch = false;
    updateSearch();
    search.focus();
  });
  on(document.querySelector('#resetFilters'), 'click', reset);
  on(feed, 'click', event => {
    if (event.target.closest('[data-reset]')) {
      reset();
      search.focus();
    }
  });
  on(pagination, 'click', event => {
    const button = event.target.closest('button[data-page]');
    if (!button || button.disabled) return;
    state.page = Number(button.dataset.page);
    editingSearch = false;
    change();
    document.querySelector('#resultHeading').focus({preventScroll: true});
    document.querySelector('#results').scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start',
    });
  });
  on(window, 'popstate', () => {
    state = readState(location.search, categories);
    search.value = state.query;
    editingSearch = false;
    change('replace');
  });
  on(refresh, 'click', async () => {
    saveURL('replace');
    refresh.disabled = true;
    refresh.textContent = '檢查中…';
    try {
      const next = await loadData();
      if (next.mode === 'network') start(next);
      else showCachedFallback(bundle);
    } catch {
      showCachedFallback(bundle);
    } finally {
      refresh.disabled = false;
      refresh.textContent = '檢查最新資料';
    }
  });
  change('replace');
}

function showError(error) {
  console.error(error);
  if (error.config && error.schoolSlug) {
    const school = error.config.schools.find(name => error.config.schoolMeta?.[name]?.slug === error.schoolSlug);
    if (school) setSchoolHeader(error.config, school);
  }
  document.querySelector('#search').disabled = true;
  document.querySelector('#resetFilters').disabled = true;
  document.querySelector('#updated').textContent = '暫時無法取得更新資料';
  document.querySelector('#statusHint').textContent = '載入失敗';
  document.querySelector('#sourceStatus').textContent = '請確認網路連線後重試。';
  document.querySelector('#resultStatus').textContent = '公告載入失敗';
  const message = error.code === 'school-data-unavailable' ? error.message : '暫時無法載入消息資料，請稍後再試。';
  document.querySelector('#feed').innerHTML = '<div class="empty"><p>' + esc(message) + '</p><button type="button" id="retryLoad" class="text-button">重新載入</button></div>';
  document.querySelector('#retryLoad').onclick = () => location.reload();
}

setupLunchDialog();
setupSchoolInfoDialog();
loadData().then(start).catch(showError);
