import {parseArgs} from 'node:util';
import {cpSync,mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {evaluate} from './lib/model.ts';
import {buildDossier} from './vendor/makefun-board.ts';

const {values}=parseArgs({options:{input:{type:'string',default:'/input'},output:{type:'string',default:process.env.MAKEFUN_OUTPUT_DIR??'/output'}}});
const input=values.input!, output=values.output!;
const snapshot=statSync(input).isDirectory()?join(input,'snapshot.json'):input;
const {board,radar}=evaluate(JSON.parse(readFileSync(snapshot,'utf8')));
const root=dirname(fileURLToPath(import.meta.url));
mkdirSync(output,{recursive:true});
const slugs=new Set(board.rows.map(row=>row.slug));
if(slugs.size!==board.rows.length || radar.rows.filter(row=>row.watchlist).length!==radar.watchlist_size)
  throw Error('Board membership failed validation');
for(const dir of ['dashboard','screenshots']) cpSync(join(root,dir),join(output,dir),{recursive:true});
writeFileSync(join(output,'dashboard','method.md'),['# Model method',...radar.method,'## Fitted equation',
  `ln(cap) = ${radar.fit.intercept} + ${radar.fit.slope_log_tvl} ln(TVL) + clamp(${radar.fit.coef_growth} g, -0.7, 0.7), where g is seven-day change clipped to [-60, 120] and divided by 100. Missing growth contributes zero.`,
  `The fit uses ${radar.fit.n_comps} positive-cap observations. Cross-validation RMSE in log dollars was ${radar.validation.cv_rmse_seed17} and ${radar.validation.cv_rmse_seed41}. Values outside the fitted TVL range are flagged.`].join('\n\n')+'\n');
writeFileSync(join(output,'board.json'),JSON.stringify(board)+'\n');
writeFileSync(join(output,'data.js'),'window.RADAR='+JSON.stringify(radar)+';\n');
const dossier=buildDossier(output,{text_max_bytes:65536,screenshots:{max:4,max_bytes:524288},dashboard:{max_files:400,max_bytes:4194304}});
writeFileSync(join(output,'dossier.json'),dossier);
console.log(`Wrote ${board.rows.length} ranked protocols to ${output}`);
