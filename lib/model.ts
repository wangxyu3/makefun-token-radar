export type Protocol = {
  slug: string, name: string, category: string | null, chains: string[],
  tvl_usd: number, mcap_usd: number | null, change_7d: number | null,
  listed_at: string | null, gecko_id: string | null, symbol: string | null
}
export type Snapshot = {
  protocols: Protocol[], watchlist: string[], as_of: string, source: string, floor_usd: number
}

const marker = (p: Protocol) => p.symbol != null || p.gecko_id != null
const recorded = (p: Protocol) => marker(p) || p.mcap_usd != null
const versioned = (p: Protocol) => /\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name)
const bounded = (x:number, lo:number, hi:number) => Math.max(lo, Math.min(hi,x))
const display = (x:number) => Number(x.toFixed(4))
const ordinal = (a:string,b:string) => a < b ? -1 : a > b ? 1 : 0
const mean = (xs:number[]) => xs.reduce((a,b)=>a+b,0)/xs.length
const dot = (a:number[],b:number[]) => a.reduce((s,x,i)=>s+x*b[i],0)
const growth = (p:Protocol) => bounded(p.change_7d ?? 0,-60,120)/100
const category = (p:Protocol) => p.category ?? 'Unknown'
const ageDays = (asOf:string,p:Protocol) => p.listed_at
  ? Math.floor((Date.parse(asOf)-Date.parse(p.listed_at))/86400000) : null

function fnvHash(str:string) {
  let h = 2166136261
  for (let i=0;i<str.length;i++) h = Math.imul(h ^ str.charCodeAt(i),16777619)
  return h >>> 0
}

// Pivot on the largest remaining magnitude before eliminating each column.
function solveLinear(A:number[][], b:number[]) {
  const m = A.map((row,i)=>[...row,b[i]])
  const n = b.length
  for (let i=0;i<n;i++) {
    let pivot=i
    for (let j=i+1;j<n;j++) if (Math.abs(m[j][i])>Math.abs(m[pivot][i])) pivot=j
    ;[m[i],m[pivot]]=[m[pivot],m[i]]
    if (Math.abs(m[i][i])<1e-12) continue
    for (let j=i+1;j<n;j++) {
      const ratio=m[j][i]/m[i][i]
      for (let k=i;k<=n;k++) m[j][k]-=ratio*m[i][k]
    }
  }
  const x=Array(n).fill(0)
  for (let i=n-1;i>=0;i--) {
    if (Math.abs(m[i][i])<1e-12) continue
    let v=m[i][n]
    for (let j=i+1;j<n;j++) v-=m[i][j]*x[j]
    x[i]=v/m[i][i]
  }
  return x as number[]
}

// Shared normal equations for OLS and weighted Newton steps.
function equations(X:number[][], y:number[], weights?:number[], ridge=0) {
  const b=X[0].map(()=>0)
  const A=b.map((_,i)=>b.map((_,j)=>i===j && i>0 ? ridge : 0))
  X.forEach((row,r)=>row.forEach((x,i)=>{
    if (x===0) return
    b[i]+=x*y[r]
    row.forEach((z,j)=>{ A[i][j]+=x*z*(weights?.[r] ?? 1) })
  }))
  return {A,b}
}

function auc(scores:number[], labels:number[]) {
  const order=scores.map((_,i)=>i).sort((i,j)=>scores[i]-scores[j])
  let rankSum=0, positives=0
  for (let i=0;i<order.length;) {
    let end=i+1
    while (end<order.length && scores[order[end]]===scores[order[i]]) end++
    const rank=(i+1+end)/2
    while (i<end) {
      const label=labels[order[i++]]
      rankSum+=rank*label
      positives+=label
    }
  }
  return (rankSum-positives*(positives+1)/2)/(positives*(labels.length-positives))
}
const brier = (scores:number[],labels:number[]) => mean(scores.map((x,i)=>(x-labels[i])**2))

function folds(data:Protocol[],seed:number) {
  const ids=data.map(p=>fnvHash(seed+p.slug)%5)
  return Array.from({length:5},(_,i)=>({
    train:data.filter((_,j)=>ids[j]!==i), test:data.filter((_,j)=>ids[j]===i)
  }))
}

type Age = (p:Protocol)=>number|null
function valuation(peers:Protocol[], age:Age) {
  const target=(p:Protocol)=>Math.log(p.mcap_usd!)
  function curve(train:Protocol[],variant='full') {
    function features(p:Protocol) {
      const x=[1]
      if (variant!=='noTVL') x.push(Math.log(p.tvl_usd))
      if (variant!=='noGrowth') x.push(growth(p))
      if (variant==='age') x.push(Math.log1p(age(p) ?? 0),Number(age(p)==null))
      if (variant==='breadth') x.push(Math.log1p(p.chains.length))
      return x
    }
    const {A,b}=equations(train.map(features),train.map(target))
    const beta=solveLinear(A,b)
    function terms(p:Protocol) {
      const x=features(p)
      const log_tvl_term=variant==='noTVL'?0:beta[1]*x[1]
      const growth_term_raw=variant==='noGrowth'?0:beta[variant==='noTVL'?1:2]*growth(p)
      const growth_term_clamped=bounded(growth_term_raw,-0.7,0.7)
      const log_implied=dot(x,beta)-growth_term_raw+growth_term_clamped
      return {log_tvl_term,growth_term_raw,growth_term_clamped,log_implied}
    }
    return {beta,terms,residual:(p:Protocol)=>target(p)-terms(p).log_implied}
  }
  const full=curve(peers)
  const [intercept,slope_log_tvl,coef_growth]=full.beta
  const center=mean(peers.map(target))
  const r2=display(1-mean(peers.map(p=>full.residual(p)**2))/mean(peers.map(p=>(target(p)-center)**2)))
  const sizes=peers.map(p=>p.tvl_usd)
  const fit={intercept,slope_log_tvl,coef_growth,growth_clamp:[-0.7,0.7],n_comps:peers.length,
    r2,tvl_train_min:Math.min(...sizes),tvl_train_max:Math.max(...sizes)}
  function cv(seed:number,variant='full') {
    const errors=folds(peers,seed).flatMap(({train,test})=>test.map(curve(train,variant).residual))
    return {errors,rmse:Math.sqrt(mean(errors.map(x=>x*x)))}
  }
  const first=cv(17), second=cv(41)
  const abs=first.errors.map(Math.abs).sort((a,b)=>a-b)
  const median=(abs[Math.floor((abs.length-1)/2)]+abs[Math.floor(abs.length/2)])/2
  const validation={method:'Five held-out folds by seeded slug hash',
    cv_rmse_seed17:display(first.rmse),cv_rmse_seed41:display(second.rmse),r2,
    log_rmse_scale:Number(Math.exp((first.rmse+second.rmse)/2).toFixed(2)),
    cv_mae_log:display(mean(abs)),median_factor:display(Math.exp(median))}
  // Removal compares the smaller model with the model containing the feature.
  const ablation={
    remove_age:[display(first.rmse-cv(17,'age').rmse)],
    remove_breadth:[display(first.rmse-cv(17,'breadth').rmse)],
    remove_growth:[display(cv(17,'noGrowth').rmse-first.rmse)],
    remove_tvl:[display(cv(17,'noTVL').rmse-first.rmse)]
  }
  function value(p:Protocol) {
    const t=full.terms(p)
    const model={age_days:age(p),intercept:display(intercept),growth_pct:growth(p)*100,
      log_tvl_term:display(t.log_tvl_term),growth_term_raw:display(t.growth_term_raw),
      growth_term_clamped:display(t.growth_term_clamped),log_implied:display(t.log_implied),
      base_multiple:display(Math.exp(intercept+t.log_tvl_term)/p.tvl_usd),
      growth_multiplier:display(Math.exp(t.growth_term_clamped)),maturity_multiplier:1}
    return {model,implied_value_usd:bounded(Math.round(Math.exp(t.log_implied)),1,1e14)}
  }
  return {fit,validation,ablation,value}
}

const label=(p:Protocol)=>Number(marker(p))
const chainNames=[
  'Ethereum','Arbitrum','Binance','Base','Solana','Avalanche','Polygon','Optimism',
  'Bitcoin','Hyperliquid L1','Monad','Tron','Robinhood Chain','Linea','Plasma','Sonic',
  'Sui','Ripple','Mantle','Fantom','Scroll','Berachain','xDai','Arc','Celo','zkSync Era',
  'Cardano','Unichain','TON','Sei','X Layer','Stellar','Flare','Doge','Litecoin','Near',
  'Aptos','Kava','Blast','Cronos'
]
function logistic(train:Protocol[],age:Age) {
  // Fit both priors and the category vocabulary on this training split alone.
  const y=train.map(label), rate=mean(y)
  type Counts=Map<string,{k:number,n:number}>
  const categories:Counts=new Map(), chains:Counts=new Map()
  function add(map:Counts,key:string,outcome:number) {
    const c=map.get(key) ?? {k:0,n:0}
    c.k+=outcome
    c.n++
    map.set(key,c)
  }
  train.forEach((p,i)=>{
    add(categories,category(p),y[i])
    for (const chain of new Set(p.chains)) add(chains,chain,y[i])
  })
  const top=[...categories].sort((a,b)=>b[1].n-a[1].n || ordinal(a[0],b[0]))
    .slice(0,20).map(([name])=>name)
  const logit=(p:number)=>Math.log(p/(1-p))
  const globalLogit=logit(rate)
  function shrunk(map:Counts,key:string,weight:number) {
    const c=map.get(key)
    return c?logit((c.k+weight*rate)/(c.n+weight)):globalLogit
  }
  function features(p:Protocol) {
    const cat=shrunk(categories,category(p),60)
    const signals=p.chains.map(chain=>shrunk(chains,chain,30)-globalLogit)
    const logTVL=Math.log10(p.tvl_usd)-7.5
    const a=age(p)
    const logAge=a==null?0:Math.log1p(a)-6.2
    // Age enters nonlinearly: very young and long-running protocols differ
    // sharply in recorded-token frequency, so add its square and tail flags.
    return [1,logTVL,logAge,Number(a==null),
      Math.log1p(p.chains.length),growth(p),Number(p.change_7d==null),Number(versioned(p)),
      Number(/\b(wrapped|staked|staking)\b/i.test(p.name)),cat,
      logAge*logAge,Number(a!=null&&a>=1095),Number(a!=null&&a<180),
      logTVL*logAge,cat*logAge,cat*logTVL,
      ...chainNames.map(chain=>Number(p.chains.includes(chain))),
      signals.length?Math.max(...signals):0,signals.length?mean(signals):0,
      ...top.map(name=>Number(category(p)===name))]
  }
  const X=train.map(features)
  const beta=X[0].map(()=>0)
  const predict=(x:number[])=>1/(1+Math.exp(-dot(x,beta)))
  for (let iter=0;iter<50;iter++) {
    const q=X.map(predict)
    const {A,b}=equations(X,y.map((v,i)=>v-q[i]),q.map(v=>v*(1-v)),3)
    const step=solveLinear(A,b.map((v,i)=>i?v-3*beta[i]:v))
    step.forEach((v,i)=>{beta[i]+=v})
    if (Math.max(...step.map(Math.abs))<1e-8) break
  }
  return {rate,score:(p:Protocol)=>predict(features(p))}
}

function launch(data:Protocol[],age:Age) {
  const {rate,score}=logistic(data,age)
  function validate(splits:{train:Protocol[],test:Protocol[]}[]) {
    const scores:number[]=[], labels:number[]=[], base:number[]=[]
    for (const {train,test} of splits) {
      const model=logistic(train,age)
      for (const p of test) {
        scores.push(model.score(p))
        labels.push(label(p))
        base.push(model.rate)
      }
    }
    return {loss:brier(scores,labels),baseline:brier(base,labels),
      auc:auc(scores,labels),n:labels.length}
  }
  // Average out-of-fold metrics across ten deterministic five-fold partitions.
  const repeats=Array.from({length:10},(_,i)=>validate(folds(data,i+1)))
  const cv={
    loss:display(mean(repeats.map(r=>r.loss))),
    baseline:display(mean(repeats.map(r=>r.baseline))),
    auc:display(mean(repeats.map(r=>r.auc)))
  }
  const dated=data.filter(p=>p.listed_at).sort((a,b)=>ordinal(a.listed_at!,b.listed_at!))
  const cut=(i:number)=>Math.floor(dated.length*i/10)
  const forward=validate(Array.from({length:5},(_,i)=>({
    train:dated.slice(0,cut(i+5)),test:dated.slice(cut(i+5),cut(i+6))
  })))
  const walk={loss:display(forward.loss),baseline:display(forward.baseline),
    auc:display(forward.auc),n:forward.n}
  const bands=['<365','365–1094','1095+','unknown']
  function band(p:Protocol) {
    const a=age(p)
    return bands[a==null?3:a<365?0:a<1095?1:2]
  }
  const categories=[...new Set(data.map(category))].sort(ordinal)
  const table=[...categories,'All categories'].flatMap(c=>bands.map(age_band=>{
    const all=c==='All categories'
    const group=data.filter(p=>(all||category(p)===c)&&band(p)===age_band)
    const n=group.length,k=group.filter(marker).length
    return {category:c,age_band,k,n,p:display(all?rate:(k+8*rate)/(n+8))}
  }))
  const odds={global_k:data.filter(marker).length,global_n:data.length,global_rate:display(rate),table,
    marker_loo_brier:cv.loss,marker_baseline_brier:cv.baseline,cap_loo_brier:cv.loss,
    cap_baseline_brier:cv.baseline,later_brier:walk.loss,later_baseline_brier:walk.baseline,
    cv_repeats:repeats.length,cv_brier:cv.loss,cv_auc:cv.auc,base_brier:cv.baseline,walk_brier:walk.loss,
    walk_auc:walk.auc,walk_n:walk.n,walk_base_brier:walk.baseline,
    method:'Ridge logistic regression estimates cohort frequency of recorded token markers from category, age, TVL size, chain breadth, chain identity, chain recorded-token signal, growth and name markers.'}
  return {odds,score,cell:(p:Protocol)=>table.find(t=>t.category===category(p)&&t.age_band===band(p))}
}

function action(c:string) {
  if (/lend|cdp|collateral/i.test(c)) return 'supply collateral'
  if (/dex|liquidity/i.test(c)) return 'provide balanced LP liquidity'
  if (/bridge/i.test(c)) return 'bridge USDC and deploy it'
  if (/stak/i.test(c)) return 'stake and keep the receipt'
  if (/derivative|perpetual|option/i.test(c)) return 'post margin and delta hedge'
  if (/prediction/i.test(c)) return 'open a bounded-risk position'
  if (/stable|rwa/i.test(c)) return 'mint and hold'
  if (/yield|farm|curator|allocator|basis/i.test(c)) return 'make a vault or strategy deposit'
  return 'open a deposit'
}

function farm(p:Protocol,age:number|null,value:number) {
  const size=p.tvl_usd
  const capital=size>=5e9?250:size>=1e9?150:size>=1e8?100:50
  const days=age==null||age>=365?30:age>=180?45:60
  const chain=p.chains[0]??'primary chain'
  const fees:Record<string,number>={Ethereum:15,Solana:0.1,Base:2,Arbitrum:2,Optimism:2}
  const fee=fees[chain]??3
  const weekly_actions=Math.ceil(days/7)
  const gas=display(fee*(2+weekly_actions)),share=gas/capital
  const farm_verdict=value<1e6||share>=1?'skip':value<1e7||share>=0.25?'thin':'farm'
  const farm_steps=[
    `Create a fresh wallet, back up the seed offline and fund gas on ${chain}. Cost: up to $${fee} gas. Time: 5 min.`,
    `Deploy $${capital} on ${p.name} to ${action(category(p))}. Cost: $${capital} principal + up to $${fee} gas. Time: 15 min.`,
    `Make a qualifying transaction each week. Cost: up to $${fee} weekly gas. Time: 10 min weekly.`,
    `Hold the full position uninterrupted across snapshot windows. Cost: $${capital} locked principal. Time: ${days} days.`,
    `Check rewards and claim eligibility via official docs only. Cost: $0 to verify, up to $${fee} claim gas. Time: 10 min.`,
    `Keep a local farm log with wallet, transaction hash, dates and exit plan. Cost: $0. Time: 5 min weekly.`
  ]
  return {farm_steps,farm_verdict,
    farm_verdict_reason:`Conditional value $${value.toLocaleString('en-US')}. Budget $${gas} gas on $${capital} capital (${Math.round(share*100)}%) over ${days} days.`,
    farm_plan:{capital_usd:capital,gas_budget_usd:gas,total_cost_usd:display(capital+gas),days,weekly_actions,cost_share:display(share)}}
}

export function evaluate(s:Snapshot) {
  const {protocols:data,as_of,source,floor_usd}=s
  if (data.some(p=>!Number.isFinite(p.tvl_usd)||p.tvl_usd<=0)) throw Error('Invalid TVL')
  const peers=data.filter(p=>p.category!=='CEX' && (p.mcap_usd??0)>0)
  if (!peers.length) throw Error('No valuation peers')
  const age=(p:Protocol)=>ageDays(as_of,p)
  const {fit,validation,ablation,value}=valuation(peers,age)
  const {odds,score,cell}=launch(data,age)
  const watched=new Set(s.watchlist)
  const watch=data.filter(p=>watched.has(p.slug))
  const early=data.filter(p=>!watched.has(p.slug)&&!recorded(p)&&p.category!=='CEX'&&!versioned(p)&&p.tvl_usd<floor_usd)
    .sort((a,b)=>b.tvl_usd-a.tvl_usd||ordinal(a.slug,b.slug)).slice(0,186)
  const rows=[...watch,...early].map(p=>{
    const v=value(p)
    return {...p,token_status:'pre-token',age_days:age(p),...v,odds_cell:cell(p),launch_odds:display(score(p)),
      completeness_0_1:[!!p.category,p.chains.length>0,p.change_7d!=null,!!p.listed_at,true].filter(Boolean).length/5,
      tvl_extrapolated:p.tvl_usd<fit.tvl_train_min||p.tvl_usd>fit.tvl_train_max,
      ...farm(p,age(p),v.implied_value_usd),watchlist:watched.has(p.slug)}
  }).sort((a,b)=>b.implied_value_usd-a.implied_value_usd||ordinal(a.slug,b.slug))
    .map((p,i)=>({...p,rank:i+1}))
  const comparators=data.filter(p=>recorded(p)&&p.category!=='CEX')
  const live=comparators.sort((a,b)=>(b.mcap_usd??-1)-(a.mcap_usd??-1)||b.tvl_usd-a.tvl_usd)
    .slice(0,24).map(p=>({...p,age_days:age(p)}))
  const excluded_cex=data.filter(p=>p.category==='CEX').length
  const excluded_versioned=data.filter(p=>!recorded(p)&&p.category!=='CEX'&&versioned(p)).length
  const other=data.length-rows.length-comparators.length-excluded_cex-excluded_versioned
  const coverage={ranked:rows.length,live:comparators.length,excluded_cex,excluded_versioned,total:data.length,
    other_pre_token_excluded:other,extrapolated_rows:rows.filter(p=>p.tvl_extrapolated).length}
  const floor=floor_usd%1e6===0?`$${floor_usd/1e6}M`:`$${floor_usd}`
  const accounting=[
    {key:'ranked',label:'Ranked pre-token',count:rows.length,reason:`${watch.length} watchlist at/above the ${floor} floor plus ${early.length} eligible early protocols below it`},
    {key:'live',label:'Live tokened',count:coverage.live,reason:'Token marker recorded; shown separately as comparators, never ranked as pre-token'},
    {key:'cex',label:'CEX',count:excluded_cex,reason:'Centralised exchanges are not farmable pre-token protocols'},
    {key:'versioned',label:'Versioned pre-token',count:excluded_versioned,reason:'A V2-style successor of a protocol whose token already trades'},
    {key:'excluded',label:'Wrapped / bridged / staked & other ineligible',count:other,reason:'At/above the floor but failed watchlist eligibility (wrapped, staked, bridged or exchange-branded products)'}
  ]
  const count=(v:string)=>rows.filter(p=>p.farm_verdict===v).length
  const capital=rows.map(p=>p.farm_plan.capital_usd),gas=rows.map(p=>p.farm_plan.gas_budget_usd)
  const days=rows.map(p=>p.farm_plan.days)
  const f={farm:count('farm'),thin:count('thin'),skip:count('skip'),capital_min:Math.min(...capital),
    capital_max:Math.max(...capital),gas_min:Math.min(...gas),gas_max:Math.max(...gas),
    days_min:Math.min(...days),days_max:Math.max(...days)}
  const method=[
    `All ${data.length} protocols accounted for — ${accounting.map(a=>a.count+' '+a.label).join(', ')}.`,
    `Log market cap equals intercept plus weighted log TVL and growth across ${fit.n_comps} non-CEX token-bearing protocols. R² ${fit.r2}, CV log-RMSE ${validation.cv_rmse_seed17} and ${validation.cv_rmse_seed41}, median error ${validation.median_factor}×. Age affects odds and expected value only.`,
    `${odds.method} ${odds.cv_repeats}× five-fold Brier ${odds.cv_brier} vs ${odds.base_brier}, AUC ${odds.cv_auc}. Walk-forward Brier ${odds.walk_brier} vs ${odds.walk_base_brier} training-rate base, AUC ${odds.walk_auc} (n=${odds.walk_n}). This frequency cannot predict a specific launch.`,
    `${f.farm} farm, ${f.thin} thin, ${f.skip} skip. $${f.capital_min}–$${f.capital_max} capital, $${f.gas_min}–$${f.gas_max} gas, ${f.days_min}–${f.days_max} days. Every step costed.`,
    `Conditional value assumes a token trades. Growth is clamped to −60% through 120% and its log contribution to ±0.7. ${coverage.extrapolated_rows} extrapolated rows flagged.`
  ]
  const version='radar-comps-3'
  const metrics={fit,odds,coverage,validation,ablation,accounting,farm_summary:f}
  return {board:{rows,model:{version,...metrics}},radar:{as_of,source,floor_usd,model_version:version,
    ...metrics,method,rows,live,watchlist_size:watch.length,early_size:early.length,board_size:rows.length,live_size:live.length}}
}
