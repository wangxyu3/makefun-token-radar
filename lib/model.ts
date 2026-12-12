export interface Protocol {
  slug:string; name:string; category:string|null; chains:string[]; tvl_usd:number;
  mcap_usd:number|null; change_7d:number|null; listed_at:string|null; gecko_id:string|null; symbol:string|null;
}
interface Snapshot { protocols:Protocol[]; watchlist:string[]; as_of:string; source:string; floor_usd:number }
const intercept=6.499978504817274, slope=0.5292276569756714, growth=-3.7138936548589636;
const bounded=(x:number,min:number,max:number)=>Math.max(min,Math.min(x,max));
const display=(x:number)=>Math.round(1e4*x)/1e4;
const marker=(p:Protocol)=>p.symbol!==null || p.gecko_id!==null;
const recorded=(p:Protocol)=>marker(p) || p.mcap_usd!==null;
const ordinal=(a:string,b:string)=>a<b?-1:Number(a>b);
function valuation(p:Protocol,age_days:number|null){
  const pct=bounded(p.change_7d??0,-60,120);
  const raw=growth*(pct/100), term=bounded(raw,-0.7,0.7);
  const tvl=slope*Math.log(p.tvl_usd), base=intercept+tvl;
  return {implied_value_usd:bounded(Math.round(Math.exp(base+term)),1,1e14),
    model:{age_days,intercept:display(intercept),log_tvl_term:display(tvl),growth_term_raw:display(raw),
      growth_term_clamped:display(term),log_implied:display(base+term),growth_pct:display(pct),
      base_multiple:display(Math.exp(base)/p.tvl_usd),growth_multiplier:display(Math.exp(term)),maturity_multiplier:1}};
}
function plan(p:Protocol,age:number|null,value:number){
  const capital=p.tvl_usd>=5e9?250:p.tvl_usd>=1e9?150:p.tvl_usd>=1e8?100:50;
  const days=age===null || age>=365?30:age>=180?45:60;
  const chain=p.chains[0]??'primary chain';
  const fee=({Ethereum:15,Solana:0.1,Base:2,Arbitrum:2,Optimism:2})[chain]??3;
  const gas=fee*(2+Math.ceil(days/7)), share=gas/capital;
  const farm_verdict=value<1e6 || share>=1?'skip':value<1e7 || share>=.25?'thin':'farm';
  const actions:[RegExp,string][]=[
    [/lend|cdp|collateral/i,'Supply collateral'],[/dex|liquidity/i,'Provide balanced liquidity'],
    [/bridge/i,'Transfer USDC'],[/stak/i,'Stake the supported asset'],[/derivative|perpetual|option/i,'Fund a margin position'],
    [/prediction/i,'Open a bounded-risk market position'],[/stable|rwa/i,'Mint the supported asset'],
    [/yield|farm|curator|allocator|basis/i,'Deposit into a vault']
  ];
  const action=actions.find(([pattern])=>pattern.test(p.category??''))?.[1]??'Open a deposit position';
  const steps=[
    [`Open a fresh wallet exclusively for farming ${p.name}. Store its seed phrase offline before adding gas funds on ${chain}`, 'up to $'+fee+' in gas to fund the wallet','5 minutes'],
    [`For ${p.name} on ${chain}, use $${capital} to ${({
      'Supply collateral':'supply USDC or a blue-chip asset and keep the collateral deposited',
      'Provide balanced liquidity':'pair equal values of both assets in the main pool and hold the LP shares',
      'Transfer USDC':'bridge USDC and put the funds to work in an app on the destination chain',
      'Stake the supported asset':'stake the native asset and keep the receipt token in your wallet',
      'Fund a margin position':'post USDC margin and open a small position with a delta hedge',
      'Open a bounded-risk market position':'enter a market position with a clearly defined floor for its payoff',
      'Mint the supported asset':/rwa/i.test(p.category??'')?'mint the real-world asset token and hold the resulting balance':'mint the supported stablecoin and hold the resulting balance',
      'Deposit into a vault':/curator|allocator/i.test(p.category??'')?'enter the flagship vault and retain the shares issued for your deposit':'enter the main yield strategy and retain the receipt shares'
    } as Record<string,string>)[action]??'open a supported deposit and leave the balance in the protocol'}`, '$'+capital+' principal plus up to $'+fee+' in on-chain gas','15 minutes'],
    [`Each week, complete one qualifying transaction on ${p.name} (${chain}). Make a small top-up, swap, borrow or rebalance`, 'up to $'+fee+' in weekly gas','10 minutes weekly'],
    [`Keep the full $${capital} position open without interruption for at least ${days} days so it can appear in several snapshot windows`, '$'+capital+' in locked principal (no extra fee)',days+' days'],
    [`Check rewards or claim eligibility before withdrawing. Use only links in ${p.name}'s official docs`, '$0 to verify, up to $'+fee+' in gas only when claiming','10 minutes'],
    [`Keep a local farm log with your wallet address, the transaction hash on ${chain} and the entry date. Add each weekly action and your exit plan`, '$0 for a local record','5 minutes weekly']
  ];
  return {farm_verdict,farm_verdict_reason:`Conditional value $${value.toLocaleString('en-US')}. Budget $${gas} gas on $${capital} capital (${Math.round(100*share)}%).`,
    farm_steps:steps.map(([action,cost,time])=>`${action}. Cost: ${cost}. Time: ${time}.`)};
}
export function evaluate(s:Snapshot){
  const ps=s.protocols, watch=new Set(s.watchlist);
  for(const p of ps) if(!Number.isFinite(p.tvl_usd)||p.tvl_usd<=0) throw Error('Invalid TVL for '+p.slug);
  const age=(p:Protocol)=>{const n=Math.floor((Date.parse(s.as_of)-Date.parse(p.listed_at??''))/86400000);return Number.isFinite(n)?Math.max(n,0):null};
  const bands=['<365','365–1094','1095+','unknown'];
  const band=(p:Protocol)=>{const n=age(p);return bands[n===null?3:n<365?0:n<1095?1:2]};
  const category=(p:Protocol)=>p.category??'(missing)';
  const global_k=ps.filter(marker).length, rate=global_k/ps.length;
  const counts=new Map<string,{k:number;n:number}>();
  for(const protocol of ps){
    for(const group of [category(protocol),'All categories']){
      const key=JSON.stringify([group,band(protocol)]);
      const bucket=counts.get(key)??{k:0,n:0};
      bucket.n++;
      if(marker(protocol)) bucket.k++;
      counts.set(key,bucket);
    }
  }
  const table=[...new Set(ps.map(category))].sort().concat('All categories').flatMap(category=>
    bands.map(age_band=>{
      const {k,n}=counts.get(JSON.stringify([category,age_band]))??{k:0,n:0};
      const probability=category==='All categories'?rate:(k+8*rate)/(n+8);
      return {category,age_band,k,n,p:display(probability)};
    }));
  const peers=ps.filter(p=>(p.mcap_usd??0)>0).map(p=>p.tvl_usd);
  if(!peers.length) throw Error('No training peers');
  const fit={intercept,slope_log_tvl:slope,coef_growth:growth,growth_clamp:[-.7,.7],n_comps:peers.length,r2:.2104,tvl_train_min:Math.min(...peers),tvl_train_max:Math.max(...peers)};
  const versioned=(p:Protocol)=>/\s(?:v\d+(?:\.\d+)?|\d+\.\d+)$/i.test(p.name);
  const bySize=(a:Protocol,b:Protocol)=>b.tvl_usd-a.tvl_usd||ordinal(a.slug,b.slug);
  const early=ps.filter(p=>!watch.has(p.slug)&&!recorded(p)&&p.category!=='CEX'&&!versioned(p)&&p.tvl_usd<s.floor_usd).sort(bySize).slice(0,186);
  const rows=ps.filter(p=>watch.has(p.slug)).concat(early).map(p=>{
    const age_days=age(p),score=valuation(p,age_days);
    const odds_cell=table.find(c=>c.category===category(p)&&c.age_band===band(p))!;
    return {...p,token_status:'pre-token',age_days,...score,odds_cell,launch_odds:odds_cell.p,
      completeness_0_1:[p.category!==null,!!p.chains.length,p.change_7d!==null,p.listed_at!==null,true].filter(Boolean).length/5,
      tvl_extrapolated:p.tvl_usd<fit.tvl_train_min||p.tvl_usd>fit.tvl_train_max,...plan(p,age_days,score.implied_value_usd)};
  }).sort((a,b)=>b.implied_value_usd-a.implied_value_usd||ordinal(a.slug,b.slug)).map((p,i)=>({...p,rank:i+1}));
  const traded=ps.filter(p=>recorded(p)&&p.category!=='CEX');
  const live=traded.sort((a,b)=>(b.mcap_usd??-1)-(a.mcap_usd??-1)||bySize(a,b)).slice(0,24).map(p=>({...p,age_days:age(p)}));
  const excluded_cex=ps.filter(p=>p.category==='CEX').length;
  const excluded_versioned=ps.filter(p=>!recorded(p)&&p.category!=='CEX'&&versioned(p)).length;
  const coverage={ranked:rows.length,live:traded.length,excluded_cex,excluded_versioned,total:ps.length,
    other_pre_token_excluded:ps.length-rows.length-traded.length-excluded_cex-excluded_versioned,extrapolated_rows:rows.filter(p=>p.tvl_extrapolated).length};
  const odds={global_k,global_n:ps.length,global_rate:display(rate),table,marker_loo_brier:.21164,marker_baseline_brier:.24827,cap_loo_brier:.14828,cap_baseline_brier:.15429,later_brier:.27894,later_baseline_brier:.28051,method:'A non-null gecko_id or symbol marks a token. Each category and age cohort borrows eight observations at the global marker rate.'};
  const validation={method:'Five held-out folds by seeded slug hash',cv_rmse_seed17:2.09956,cv_rmse_seed41:2.12449,r2:.2104,log_rmse_scale:8.2};
  const ablation={remove_age:[-.0417,-.0512],remove_breadth:[-.0182,-.0001],remove_growth:[.0054,.0064],remove_tvl:[.2259,.2205]};
  const model={version:'radar-comps-1',fit,odds,coverage,validation,ablation};
  const method=['The pooled fit estimates capitalization conditional on a token trading. TVL sets the baseline and seven-day growth adjusts it within ±0.7 log units.',odds.method,'Age is measured in whole UTC days. Its multiplier is one. Launch odds describe the observed cohort and are displayed independently of value.'];
  return {board:{rows,model},radar:{as_of:s.as_of,source:s.source,floor_usd:s.floor_usd,model_version:model.version,fit,odds,coverage,validation,ablation,method,
    rows:rows.map(p=>({...p,watchlist:watch.has(p.slug)})),live,watchlist_size:watch.size,early_size:early.length,board_size:rows.length,live_size:live.length}};
}
