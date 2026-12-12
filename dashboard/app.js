'use strict';

const radar = window.RADAR || {};
const { rows = [], live = [], fit = {}, validation = {}, odds = {}, coverage = {} } = radar;
const byId = id => document.getElementById(id);
const drawer = byId('detail');
const tabs = document.querySelectorAll('[data-tab]');
const headings = { board: 'Protocol valuations', live: 'Live markets', model: 'Inside the model' };
const filters = ['q', 'category', 'chain', 'verdict'];
const dash = '—';
const valid = Number.isFinite;
const number = value => valid(value) ? Math.round(value).toLocaleString('en-US') : dash;
const money = value => valid(value) ? '$' + number(value) : dash;
const fixed = (value, places = 3) => valid(value) ? value.toFixed(places) : dash;
const percent = value => valid(value) ? fixed(value * 100, 1) + '%' : dash;
const age = value => valid(value) ? number(value) + 'd' : dash;
const chains = row => row.chains || [];
const expected = row => valid(row.implied_value_usd) && valid(row.launch_odds)
  ? row.implied_value_usd * row.launch_odds : null;
const maximum = Math.max(1, ...rows.map(row => row.implied_value_usd || 0));
const seeds = [validation.cv_rmse_seed17, validation.cv_rmse_seed41];
const verdicts = ['farm', 'thin', 'skip'];
const watched = rows.filter(row => row.watchlist).length;
const peers = fit.n_comps;
const scale = '×' + fixed(validation.log_rmse_scale, 2);
let state;

// Escape snapshot text at the boundary with the HTML templates.
function escapeText(value) {
  return String(value ?? dash).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function terms(entries) {
  return entries.map(([label, value]) => '<div><dt>' + escapeText(label) +
    '</dt><dd>' + escapeText(value) + '</dd></div>').join('');
}

function pill(value) {
  return '<span class="pill ' + (verdicts.includes(value) ? value : '') + '">' +
    escapeText(value) + '</span>';
}

function populateControls() {
  const all = rows.concat(live);
  for (const key of ['category', 'chain']) {
    const values = key === 'chain' ? all.flatMap(chains) : all.map(row => row.category);
    const select = byId(key);
    select.add(new Option(key === 'chain' ? 'All chains' : 'All categories', ''));
    [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))
      .forEach(value => select.add(new Option(value, value)));
  }
  byId('verdict').add(new Option('All verdicts', ''));
  for (const value of verdicts) {
    const count = rows.filter(row => row.farm_verdict === value).length;
    byId('verdict').add(new Option(value + ' (' + count + ')', value));
  }
}

const boardColumns = [
  ['rank', '#'], ['name', 'Protocol'], ['category', 'Category'], ['chains', 'Chains'],
  ['tvl_usd', 'TVL'], ['change_7d', '7 days'], ['age_days', 'Age'],
  ['implied_value_usd', 'Implied value'], ['expected', 'Expected value'],
  ['farm_verdict', 'Verdict'], ['launch_odds', 'Launch odds']
];
const liveColumns = [
  ['name', 'Protocol'], ['symbol', 'Symbol'], ['category', 'Category'], ['chains', 'Chains'],
  ['tvl_usd', 'TVL'], ['mcap_usd', 'Market cap'], ['change_7d', '7 days']
];
const columns = () => state.view === 'live' ? liveColumns : boardColumns;
const isText = key => ['name', 'category', 'chains', 'symbol', 'farm_verdict'].includes(key);
const firstDirection = key => key === 'rank' || isText(key) ? 'asc' : 'desc';

function restore() {
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  state = { view: Object.hasOwn(headings, view) ? view : 'board', row: params.get('row') };
  for (const key of filters) {
    byId(key).value = params.get(key) || '';
    state[key] = byId(key).value;
  }
  state.watchlist = ['true', '1'].includes(params.get('watchlist'));
  byId('watchlist').checked = state.watchlist;
  state.sort = columns().some(([key]) => key === params.get('sort'))
    ? params.get('sort') : state.view === 'live' ? 'mcap_usd' : 'rank';
  state.dir = ['asc', 'desc'].includes(params.get('dir'))
    ? params.get('dir') : firstDirection(state.sort);
  render();
  syncDrawer();
}

function save(push = false) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(state)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  history[push ? 'pushState' : 'replaceState'](null, '', url);
}

function sortValue(row, key) {
  if (key === 'expected') return expected(row);
  if (key === 'chains') return chains(row).join(', ');
  return row[key];
}

function visibleRows(board) {
  const query = state.q.trim().toLowerCase();
  const matches = (board ? rows : live).filter(row =>
    (row.name + ' ' + row.slug).toLowerCase().includes(query) &&
    (!state.category || row.category === state.category) &&
    (!state.chain || chains(row).includes(state.chain)) &&
    (!board || ((!state.watchlist || row.watchlist) &&
      (!state.verdict || row.farm_verdict === state.verdict))));
  return matches.sort((a, b) => {
    const left = sortValue(a, state.sort);
    const right = sortValue(b, state.sort);
    // Missing observations stay at the bottom in either direction.
    if (left == null || right == null) return Number(left == null) - Number(right == null);
    const delta = isText(state.sort) ? String(left).localeCompare(String(right)) : left - right;
    return state.dir === 'asc' ? delta : -delta;
  });
}

function meter(fraction, type = '') {
  if (!valid(fraction)) return '';
  return '<div aria-hidden="true" class="meter ' + type + '"><i style="width:' +
    Math.max(0, Math.min(100, fraction * 100)) + '%"></i></div>';
}

function cell(row, key) {
  const value = row[key];
  switch (key) {
    case 'name':
      return state.view === 'board'
        ? '<button class="name" data-slug="' + escapeText(row.slug) + '">' + escapeText(value) + '</button>'
        : '<span class="name">' + escapeText(value) + '</span>';
    case 'chains': {
      const list = chains(row);
      return '<span title="' + escapeText(list.join(', ')) + '">' + escapeText(list[0]) +
        (list.length > 1 ? ' +' + (list.length - 1) : '') + '</span>';
    }
    case 'change_7d':
      if (!valid(value)) return dash;
      return '<span class="' + (value > 0 ? 'positive' : value < 0 ? 'negative' : '') + '">' +
        (value > 0 ? '+' : '') + fixed(value, 1) + '%</span>';
    case 'implied_value_usd':
      return '<b>' + money(value) + '</b>' + (valid(value) ? meter(Math.log1p(value) / Math.log1p(maximum)) : '');
    case 'expected': return money(expected(row));
    case 'launch_odds': return percent(value) + meter(value, 'odds');
    case 'tvl_usd':
    case 'mcap_usd': return money(value);
    case 'age_days': return age(value);
    case 'farm_verdict': return pill(value);
    default: return '<span class="quiet">' + escapeText(value) + '</span>';
  }
}

function tableHeader([key, label]) {
  const active = key === state.sort;
  const ascending = state.dir === 'asc';
  const sort = active ? ' aria-sort="' + (ascending ? 'ascending' : 'descending') + '"' : '';
  const title = key === 'expected'
    ? ' title="Odds-weighted value = implied value × launch odds. Rank stays based on implied value."' : '';
  return '<th scope="col" class="' + (isText(key) ? '' : 'number') + '"' + sort + title +
    '><button data-sort="' + key + '">' + label + (active ? ascending ? ' ↑' : ' ↓' : '') + '</button></th>';
}

function render() {
  const board = state.view === 'board';
  const model = state.view === 'model';
  tabs.forEach(tab => {
    if (tab.dataset.tab === state.view) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  byId('heading').textContent = headings[state.view];
  byId('method').hidden = !board;
  byId('controls').hidden = model;
  for (const key of ['verdict', 'watchlist']) {
    byId(key).disabled = !board;
    byId(key).closest('label').hidden = !board;
  }
  const results = byId('results');
  if (model) {
    byId('summary').textContent = 'Model ' + (radar.model_version ?? dash) + ' estimates market cap if a token trades.';
    results.innerHTML = modelPage();
    return;
  }
  const visible = visibleRows(board);
  byId('summary').textContent = visible.length + ' protocols · ' +
    (board ? 'Ranked by conditional token market capitalization' : 'Reported market capitalizations');
  if (!visible.length) {
    results.innerHTML = '<p class="empty">No protocols match. Try a shorter search or clear a filter.</p>';
    return;
  }
  const fields = columns();
  results.innerHTML = '<div class="scroll" tabindex="0"><table><thead><tr>' +
    fields.map(tableHeader).join('') + '</tr></thead><tbody>' +
    visible.map(row => '<tr>' + fields.map(([key]) => '<td class="' +
      (isText(key) ? '' : 'number') + '">' + cell(row, key) + '</td>').join('') +
      '</tr>').join('') + '</tbody></table></div>';
}

function syncDrawer() {
  const row = state.view === 'board' && rows.find(item => item.slug === state.row);
  if (!row) {
    if (drawer.open) drawer.close();
    return;
  }
  const m = row.model || {};
  const comparisons = live.filter(item => item.category === row.category)
    .map(item => escapeText(item.name) + ' · ' + money(item.mcap_usd));
  drawer.querySelector('article').innerHTML =
    '<h2 id="detail-name">' + escapeText(row.name) + '</h2><p class="sub">' + escapeText(row.category) +
    '</p><p>' + pill(row.farm_verdict) + ' ' + escapeText(row.farm_verdict_reason) + '</p>' +
    '<dl class="facts">' + terms([
      ['Implied value', money(row.implied_value_usd)], ['Expected value (odds-weighted)', money(expected(row))],
      ['TVL', money(row.tvl_usd)], ['Launch odds', percent(row.launch_odds)],
      ['Age', age(row.age_days)], ['Data completeness', percent(row.completeness_0_1)]
    ]) + '</dl><div class="chips">' + chains(row).map(pill).join('') + '</div>' +
    (row.tvl_extrapolated ? '<p class="note">TVL falls outside the training range. This estimate relies on extrapolation.</p>' : '') +
    '<h3>Valuation breakdown</h3><p>The model adds the intercept, TVL term and clamped growth adjustment in log space, then converts the result to dollars.</p>' +
    '<dl class="lines">' + terms([
      ['Intercept', fixed(m.intercept)], ['TVL baseline term', fixed(m.log_tvl_term)],
      ['Growth adjustment (raw)', fixed(m.growth_term_raw)],
      ['Growth adjustment (clamped)', fixed(m.growth_term_clamped)],
      ['Base multiple of TVL', fixed(m.base_multiple) + '×'],
      ['Growth multiplier', fixed(m.growth_multiplier) + '×'],
      ['Maturity multiplier', fixed(m.maturity_multiplier) + '×'],
      ['Log implied value', fixed(m.log_implied)]
    ]) + '</dl><h3>Farm plan · ' + escapeText(row.farm_verdict) + '</h3><ol id="plan">' +
    (row.farm_steps || []).map(step => '<li>' + escapeText(step) + '</li>').join('') +
    '</ol><h3>Tokened comparators</h3><p>' +
    (comparisons.join(' / ') || 'No live markets in this category appear in the snapshot.') + '</p>';
  if (!drawer.open) drawer.showModal();
  drawer.scrollTop = 0;
}

function panel(title, content, style = '') {
  return '<section class="panel ' + style + '"><h2>' + title + '</h2>' + content + '</section>';
}

function statistics(entries) {
  return '<dl class="lines">' + terms(entries) + '</dl>';
}

function modelPage() {
  const [low, high] = fit.growth_clamp || [];
  const equation = 'log(value) = ' + fixed(fit.intercept, 5) + ' + ' +
    fixed(fit.slope_log_tvl, 5) + ' × log(TVL) + clamp(' + fixed(fit.coef_growth, 6) +
    ' × growth %, ' + fixed(low) + ', ' + fixed(high) + ')';
  const brier = ['marker', 'cap', 'later'].map((key, index) => [
    ['Marker (leave-one-out)', 'Market cap (leave-one-out)', 'Later sample'][index],
    fixed(odds[key === 'later' ? 'later_brier' : key + '_loo_brier'], 4) +
      ' vs ' + fixed(odds[key + '_baseline_brier'], 4)
  ]);
  // Compare each reduced fit to the full fit using the same validation seed.
  const changes = ['tvl', 'growth', 'age', 'breadth'].map(key => {
    const scores = radar.ablation?.['remove_' + key] || [];
    const deltas = seeds.map((baseline, i) => {
      if (!valid(scores[i]) || !valid(baseline)) return dash;
      const difference = scores[i] - baseline;
      return (difference > 0 ? '+' : '') + fixed(difference, 4);
    });
    return '<li>Without ' + (key === 'tvl' ? 'TVL' : key) + ' · ' + deltas.join(' / ') + '</li>';
  });
  return '<div class="model">' +
    panel('Approach', (radar.method || []).map(text => '<p>' + escapeText(text) + '</p>').join('')) +
    panel('Conditional valuation', '<code>' + equation + '</code>' +
      '<p>Start with the intercept, add the weighted log of TVL and limit the contribution from seven-day growth to the fitted bounds.</p>' +
      statistics([['Token-bearing peers', number(peers)], ['R²', fixed(fit.r2)],
        ['Training TVL', money(fit.tvl_train_min) + ' – ' + money(fit.tvl_train_max)]]), 'formula') +
    panel('Validation', '<p>' + escapeText(validation.method) + '</p>' +
      statistics([['CV log-RMSE · seed 17', fixed(seeds[0], 4)], ['CV log-RMSE · seed 41', fixed(seeds[1], 4)],
        ['Multiplicative uncertainty', scale]]) +
      '<p>The error scale describes typical variation in log space. Individual estimates can miss by more.</p>') +
    panel('Launch odds', '<p>' + number(odds.global_k) + ' of ' + number(odds.global_n) +
      ' protocols record a marker (' + percent(odds.global_rate) + ').</p><p>' + escapeText(odds.method) +
      '</p><b>Brier scores vs baselines</b>' + statistics(brier) + '<p>Lower scores indicate smaller probability errors.</p>') +
    panel('Coverage', statistics([
      ['Total protocols', number(coverage.total)], ['Ranked', number(coverage.ranked)],
      ['Live', number(coverage.live)], ['Centralized exchanges excluded', number(coverage.excluded_cex)],
      ['Versioned entries excluded', number(coverage.excluded_versioned)],
      ['Other pre-token exclusions', number(coverage.other_pre_token_excluded)],
      ['Extrapolated rows', number(coverage.extrapolated_rows)]
    ])) +
    panel('Feature ablation', '<p>Change in validation log-RMSE for seeds 17 / 41. Positive changes mean larger errors after removal.</p><ul>' +
      changes.join('') + '</ul>') +
    panel('Limits', '<p>Conditional value assumes a token trades. Launch odds describe cohort frequencies and cannot predict an individual launch. Clamping the growth term limits the effect of extreme weeks.</p>' +
      '<a href="method.md">Read the methodology</a>', 'wide') + '</div>';
}

function setRow(slug) {
  state.row = slug;
  save();
  syncDrawer();
}

tabs.forEach(tab => tab.addEventListener('click', () => {
  if (state.view === tab.dataset.tab) return;
  state.view = tab.dataset.tab;
  state.row = null;
  state.sort = state.view === 'live' ? 'mcap_usd' : 'rank';
  state.dir = firstDirection(state.sort);
  save(true);
  render();
}));

for (const key of [...filters, 'watchlist']) {
  byId(key).addEventListener(key === 'q' ? 'input' : 'change', event => {
    state[key] = key === 'watchlist' ? event.target.checked : event.target.value;
    save();
    render();
  });
}

// Delegate clicks so sorting and filtering can replace the entire table.
byId('results').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { slug, sort } = button.dataset;
  if (slug) return setRow(slug);
  if (!sort) return;
  const offset = button.closest('.scroll').scrollLeft;
  state.dir = sort === state.sort ? (state.dir === 'asc' ? 'desc' : 'asc') : firstDirection(sort);
  state.sort = sort;
  save();
  render();
  document.querySelector('.scroll').scrollLeft = offset;
  document.querySelector('[aria-sort] button').focus({ preventScroll: true });
});

byId('close').addEventListener('click', () => setRow(null));
drawer.addEventListener('click', event => {
  if (event.clientX < drawer.getBoundingClientRect().left && event.target === drawer) setRow(null);
});
drawer.addEventListener('close', () => {
  if (!drawer.open && state.row) setRow(null);
});
window.addEventListener('popstate', restore);

byId('date').textContent = 'As of ' + (radar.as_of ?? dash);
byId('source').textContent = [radar.source, byId('date').textContent].filter(Boolean).join(' · ');
byId('totals').innerHTML = terms([
  ['Ranked', number(radar.board_size ?? rows.length)],
  ['Watchlist', number(radar.watchlist_size ?? watched)],
  ['Fit peers', number(peers)]
]);
byId('method').innerHTML = '<b>How to read the board</b> · TVL and 7-day growth estimate value if a token trades. ' +
  'Fit on ' + number(peers) + ' token-bearing peers (R² ' + fixed(fit.r2, 2) + '). Cross-validation log-RMSE ≈ ' +
  seeds.map(value => fixed(value, 2)).join(' / ') + ' (' + scale + ' uncertainty). ' +
  number(watched) + ' of ' + number(radar.watchlist_size ?? watched) +
  ' watchlist protocols ranked. Launch odds are shown independently and do not change rank.';
populateControls();
restore();
