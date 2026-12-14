(() => {
  function start() {
    const data = window.RADAR
    if (!data || document.getElementById('evidence-style')) return
    const o = data.odds ?? {}, f = data.fit ?? {}, v = data.validation ?? {}, s = data.farm_summary ?? {}
    const accounts = Array.isArray(data.accounting) ? data.accounting : []
    const find = selector => document.querySelector(selector)
    const fixed = (n, digits = 3) => Number.isFinite(n) ? n.toFixed(digits) : '—'
    const money = n => Number.isFinite(n) ? '$' + n.toLocaleString('en-US',{maximumFractionDigits:2}) : '—'
    // Keep snapshot strings in text nodes.
    function element(tag, text) {
      const node = document.createElement(tag)
      if (text != null) node.textContent = text
      return node
    }
    const style = element('style', `
      #evidence-strip,#validation-panel,#farm-budget {
        color:#063f3a;background:#faf7eb;border:1px solid #c1d1c5;
        border-left:4px solid #063f3a;padding:10px 16px;margin:12px 0;
        font:13px/1.42 system-ui,sans-serif;font-variant-numeric:tabular-nums;
        overflow-wrap:anywhere;box-sizing:border-box;max-width:100%
      }
      #evidence-strip h2,#validation-panel h2 {
        display:inline;color:#063f3a;font:600 18px/1.3 Georgia,serif;margin:0 15px 0 0
      }
      #evidence-strip span {font-weight:600}
      #evidence-strip div {margin-top:2px}
      #evidence-strip {padding-block:6px}
      #validation-panel table {display:table;width:100%;min-width:0;border-collapse:collapse;margin:12px 0;font:inherit;color:inherit}
      #validation-panel :is(td,th) {padding:6px;text-align:left;white-space:normal;border-bottom:1px solid #c1d1c5;color:inherit;background:transparent}
      #validation-panel th {background:#e5ede5}
      #validation-panel p {margin:6px 0}
      #farm-budget {font-weight:600}
      @media(max-width:680px) {
        #evidence-strip h2 {display:block;margin-bottom:4px}
        #evidence-strip,#validation-panel,#farm-budget {padding:8px;font-size:12px}
        #validation-panel {overflow-x:auto}
        #validation-panel :is(td,th) {padding:4px}
      }
    `)
    style.id = 'evidence-style'
    document.head.append(style)

    const ranges = `${money(s.capital_min)}–${money(s.capital_max)} capital · ${money(s.gas_min)}–${money(s.gas_max)} gas · ${s.days_min ?? '—'}–${s.days_max ?? '—'} days`
    const valuation = `${f.n_comps ?? '—'} non-CEX peers · CV log-RMSE ${fixed(v.cv_rmse_seed17)} / ${fixed(v.cv_rmse_seed41)} · median error ${fixed(v.median_factor,2)}×`
    const strip = element('section')
    strip.id = 'evidence-strip'
    const total = data.coverage?.total ?? accounts.reduce((n,a)=>n+(a.count ?? 0),0)
    const cv = Number.isInteger(o.cv_repeats) ? o.cv_repeats + '×5-fold' : '5-fold'
    strip.append(element('h2',`Evidence first — all ${total} protocols accounted for`),
      element('span', accounts.map(a=>a.count+' '+a.label).join(' · ')),
      element('div',`Launch odds · ${cv} Brier ${fixed(o.cv_brier)} vs ${fixed(o.base_brier)} base · AUC ${fixed(o.cv_auc)} · Walk-forward Brier ${fixed(o.walk_brier)} vs ${fixed(o.walk_base_brier)} base · AUC ${fixed(o.walk_auc)}`),
      element('div',`Valuation · ${valuation}`))
    const controls = find('#controls')
    if (controls) controls.before(strip)
    else find('#totals')?.after(strip)

    function table(headers, rows) {
      const node = element('table')
      const head = node.createTHead().insertRow()
      for (const title of headers) head.append(element('th',title))
      const body = node.createTBody()
      for (const cells of rows) {
        const row = body.insertRow()
        for (const cell of cells) row.append(element('td',cell ?? '—'))
      }
      return node
    }

    const results = find('#results')
    const modelTab = '[data-tab="model"]'
    let selected
    function renderPanel() {
      const current = find(modelTab)?.getAttribute('aria-current')
      const active = selected ?? (current != null && current !== 'false')
      if (!active) {
        results?.querySelector('#validation-panel')?.remove()
        return
      }
      if (!results || results.querySelector('#validation-panel')) return
      const panel = element('section')
      panel.id = 'validation-panel'
      panel.append(element('h2','Accounting & validation'),
        element('p','Odds reflect cohort frequency by category, age, TVL size, chain identity and recorded-token signal, growth and name markers. Only training rows inform each fold’s category and chain maps. Valuation excludes CEX peers.'),
        table(['Group','Count','Reason'],accounts.map(a=>[a.label,a.count,a.reason])),
        table(['Odds test','Brier','Base Brier (train rate)','AUC','n'],[
          [cv,fixed(o.cv_brier),fixed(o.base_brier),fixed(o.cv_auc),o.global_n],
          ['Walk-forward',fixed(o.walk_brier),fixed(o.walk_base_brier),fixed(o.walk_auc),o.walk_n]
        ]),
        element('p',`Valuation · R² ${fixed(f.r2)} · ${valuation} (seeds 17 / 41)`),
        element('p',`${s.farm ?? '—'} farm · ${s.thin ?? '—'} thin · ${s.skip ?? '—'} skip · ${ranges}`))
      results.append(panel)
    }
    // Coalesce replacements and skip our own insertions on the next frame.
    function debounce(render) {
      let frame
      return () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(render)
      }
    }
    const refresh = debounce(renderPanel)
    if (results) new MutationObserver(refresh).observe(results,{childList:true,subtree:true})
    document.addEventListener('click',event=>{
      const tab = event.target.closest?.('[data-tab]')
      if (!tab) return
      selected = tab.matches(modelTab)
      refresh()
    },true)
    const button = find(modelTab)
    if (button) new MutationObserver(()=>{
      selected = undefined
      refresh()
    }).observe(button,{attributes:true,attributeFilter:['aria-current']})
    renderPanel()

    const dialog = find('dialog#detail')
    if (!dialog) return
    function renderBudget() {
      const old = dialog.querySelector('#farm-budget')
      const plan = dialog.querySelector('#plan')
      const name = dialog.querySelector('#detail-name')?.textContent.trim()
      const row = Array.isArray(data.rows) && data.rows.find(p=>p.name===name)
      const budget = row?.farm_plan
      if (!dialog.open || !plan || !budget) {
        old?.remove()
        return
      }
      const expected = Math.round(row.launch_odds * row.implied_value_usd)
      const line = `Farm budget: ${money(budget.capital_usd)} capital + ${money(budget.gas_budget_usd)} gas = ${money(budget.total_cost_usd)} over ${budget.days ?? '—'} days (${budget.weekly_actions ?? '—'} weekly actions, gas ${fixed(budget.cost_share*100,1)}% of capital) · Expected value (odds-weighted) ${money(expected)}`
      if (old?.textContent === line && plan.previousElementSibling === old) return
      old?.remove()
      const note = element('div',line)
      note.id = 'farm-budget'
      plan.before(note)
    }
    new MutationObserver(debounce(renderBudget)).observe(dialog,{
      attributes:true,attributeFilter:['open'],childList:true,characterData:true,subtree:true
    })
    renderBudget()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',start,{once:true})
  else start()
})()
