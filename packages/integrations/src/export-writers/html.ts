import type { SafeExportBundle } from '@leadgen/core/export';
import type { HtmlStrings } from './types';

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const GRADE_COLOURS: Record<string, string> = {
  A: '#16a34a',
  B: '#84cc16',
  C: '#facc15',
  D: '#f97316',
  F: '#dc2626',
};
const GRADE_RANK: Record<string, number> = { A: 5, B: 4, C: 3, D: 2, F: 1 };

const CSS = `
body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#0f172a}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px}
.meta{color:#475569;font-size:12px}
table{border-collapse:collapse;width:100%;font-size:12px}
th,td{border:1px solid #e2e8f0;padding:4px 8px;text-align:left;vertical-align:top}
th{background:#f1f5f9}th[data-sort]{cursor:pointer}
input[type=search]{padding:6px 8px;border:1px solid #cbd5e1;border-radius:4px;width:280px;margin:8px 0}
.charts{display:flex;gap:32px;flex-wrap:wrap}
.grade{display:inline-block;min-width:20px;text-align:center;border-radius:3px;padding:0 4px;font-weight:700}
`;

const SCRIPT = `
(function(){
  var table=document.getElementById('leads');if(!table)return;
  var body=table.tBodies[0],q=document.getElementById('q');
  if(q)q.addEventListener('input',function(){
    var s=q.value.toLowerCase();
    Array.prototype.forEach.call(body.rows,function(r){
      r.style.display=r.textContent.toLowerCase().indexOf(s)>=0?'':'none';
    });
  });
  Array.prototype.forEach.call(table.tHead.rows[0].cells,function(th,i){
    if(!th.hasAttribute('data-sort'))return;
    th.addEventListener('click',function(){
      var asc=th.getAttribute('aria-sort')!=='ascending',num=th.getAttribute('data-sort')!=='text';
      Array.prototype.forEach.call(th.parentNode.cells,function(h){h.removeAttribute('aria-sort')});
      th.setAttribute('aria-sort',asc?'ascending':'descending');
      var rows=Array.prototype.slice.call(body.rows);
      function v(r){var c=r.cells[i],x=c.getAttribute('data-v');if(x===null)x=c.textContent;
        return num?(x===''||isNaN(+x)?null:+x):x.toLowerCase();}
      rows.sort(function(a,b){var x=v(a),y=v(b);
        if(x===null&&y===null)return 0;if(x===null)return 1;if(y===null)return -1;
        return (x<y?-1:x>y?1:0)*(asc?1:-1);});
      rows.forEach(function(r){body.appendChild(r)});
    });
  });
})();
`;

function barChart(data: [string, number][], colour: (k: string) => string): string {
  const max = Math.max(1, ...data.map(([, n]) => n));
  const h = 18;
  const bars = data
    .map(([k, n], i) => {
      const w = Math.round((n / max) * 160);
      return `<text x="0" y="${i * (h + 4) + 13}" font-size="11">${esc(k)}</text><rect x="110" y="${i * (h + 4)}" width="${w}" height="${h}" fill="${colour(k)}"/><text x="${116 + w}" y="${i * (h + 4) + 13}" font-size="11">${n}</text>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" width="320" height="${data.length * (h + 4)}">${bars}</svg>`;
}

function leadsTable(b: SafeExportBundle): string {
  const gradeIdx = b.leads.columns.findIndex((c) => c.key === 'grade');
  const numeric = new Set(['conversionScore', 'fitScore', 'engagementScore']);
  const head = b.leads.columns
    .map((c) => {
      const kind = c.key === 'grade' ? 'grade' : numeric.has(c.key) ? 'num' : 'text';
      return `<th data-sort="${kind}">${esc(c.header)}</th>`;
    })
    .join('');
  const body = b.leads.rows
    .map((r) => {
      const tds = r
        .map((v, i) => {
          const key = b.leads.columns[i]!.key;
          if (i === gradeIdx && typeof v === 'string') {
            return `<td data-v="${GRADE_RANK[v] ?? ''}"><span class="grade" style="background:${GRADE_COLOURS[v] ?? '#e2e8f0'}">${esc(v)}</span></td>`;
          }
          if (key === 'googleMapsUrl' && typeof v === 'string' && v) {
            return `<td><a href="${esc(v)}">Maps</a></td>`;
          }
          return `<td${typeof v === 'number' ? ` data-v="${v}"` : ''}>${esc(v)}</td>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');
  return `<table id="leads"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function summaryBlocks(b: SafeExportBundle, s: HtmlStrings): string {
  const grades = Object.entries(b.summary.byGrade);
  const stages = Object.entries(b.summary.byStage);
  const countries = Object.entries(b.summary.byCountry);
  const top = b.summary.topLeads
    .map(
      (t) =>
        `<tr><td>${esc(t.label)}</td><td>${esc(t.grade ?? '')}</td><td>${esc(t.conversion ?? '')}</td><td>${esc(t.reasons.join('; '))}</td></tr>`,
    )
    .join('');
  return `<div class="charts"><div><h2>${esc(s.byGrade)}</h2>${barChart(grades, (k) => GRADE_COLOURS[k] ?? '#64748b')}</div>
<div><h2>${esc(s.byStage)}</h2>${barChart(stages, () => '#3b82f6')}</div></div>
<h2>${esc(s.byCountry)}</h2><table><thead><tr><th>Country</th><th>${esc(s.rows)}</th></tr></thead><tbody>${countries.map(([c, n]) => `<tr><td>${esc(c)}</td><td>${n}</td></tr>`).join('')}</tbody></table>
<h2>${esc(s.topLeads)}</h2><table><thead><tr><th>Lead</th><th>Grade</th><th>Score</th><th>Reasons</th></tr></thead><tbody>${top}</tbody></table>`;
}

/** Shared by the HTML export and the PDF (which omits search and script). */
export function renderReport(
  b: SafeExportBundle,
  s: HtmlStrings,
  o: { interactive: boolean },
): string {
  const filters = JSON.stringify(b.filters);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(s.title)}</title><style>${CSS}</style></head><body>
<h1>${esc(s.title)}</h1><div class="meta">${esc(s.generatedAt)}: ${esc(b.generatedAt.toISOString())} | ${esc(s.filters)}: ${esc(filters)} | ${esc(s.rows)}: ${b.rowCount}</div>
${summaryBlocks(b, s)}
${o.interactive ? `<h2>${esc(s.rows)}</h2><input id="q" type="search" placeholder="${esc(s.search)}" aria-label="${esc(s.search)}">${leadsTable(b)}<script>${SCRIPT}</script>` : ''}
</body></html>`;
}

/** one self-contained file */
export function writeHtml(b: SafeExportBundle, s: HtmlStrings): string {
  return renderReport(b, s, { interactive: true });
}
