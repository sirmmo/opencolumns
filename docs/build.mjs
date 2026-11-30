// Builds the documentation site into _site/ from docs/pages/*.md: each page in the template, with
// a contents sidebar; the reference tables generated from the engine itself (every rule of
// src/defaults.js, every condition of src/script.js), so they cannot drift from the code; the
// simulator's real output on Column Inches (docs/data/); the example game for download.
//
//   cd docs && npm ci && node build.mjs     # then serve _site/ (python3 -m http.server -d ../_site)
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { RULE_TABLE, snake, DEFAULT_WORDS, SYSTEM_FLAGS } from '../src/defaults.js';
import { QUANTITIES } from '../src/script.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = join(root, '_site');
const repo = 'https://github.com/sirmmo/opencolumns';
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const PAGES = [
  ['index', 'Introduction'],
  ['configuring', 'Configuring a world'],
  ['measuring', 'Measuring'],
  ['llm-wire', 'The LLM wire'],
  ['column-inches', 'Column Inches'],
  ['multiplayer', 'Multiplayer'],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const val = (v) => `<code>${esc(Array.isArray(v) ? JSON.stringify(v).replace(/,/g, ', ') : typeof v === 'string' ? `"${v}"` : v)}</code>`;

// Generated parts, put where a page says <!-- name -->.
const GENERATED = {
  rules: () => Object.entries(RULE_TABLE).map(([sec, rules]) => {
    const rows = Object.entries(rules).map(([k, r]) => `<tr><td><code>${snake(k)}</code></td><td>${val(r.value)}</td><td>${esc(r.doc).replace(/`([^`]+)`/g, '<code>$1</code>')}</td></tr>`).join('\n');
    const name = sec === 'favour' ? 'favour' : snake(sec);
    return `<h3 id="rules-${name}"><a class="anchor" href="#rules-${name}" aria-hidden="true">#</a><code>[${name}]</code></h3>\n<div class="table"><table><thead><tr><th>Key</th><th>Default</th><th></th></tr></thead><tbody>\n${rows}\n</tbody></table></div>`;
  }).join('\n'),
  quantities: () => `<div class="table"><table><thead><tr><th>Quantity</th><th>Is</th></tr></thead><tbody>\n${Object.entries(QUANTITIES).map(([k, q]) => `<tr><td><code>${k}</code>${q.outlet ? ' <span class="tag">outlet</span>' : ''}</td><td>${esc(q.doc)}</td></tr>`).join('\n')}\n</tbody></table></div>`,
  words: () => `<p class="words">${Object.entries(DEFAULT_WORDS).map(([k, v]) => `<code>${k}</code> “${esc(v)}”`).join(' · ')}</p>`,
  flags: () => `<p class="words">${Object.entries(SYSTEM_FLAGS).map(([k, v]) => `<code>${k}</code> (${v.scope}) ${esc(v.text)}`).join(' · ')}</p>`,
};
for (const f of existsSync(join(here, 'data')) ? readdirSync(join(here, 'data')) : []) {
  if (f.startsWith('example-') && f.endsWith('.json')) GENERATED[f.replace(/\.json$/, '')] = () => `<pre><code>${esc(readFileSync(join(here, 'data', f), 'utf8'))}</code></pre>`;
  if (f.endsWith('.txt')) GENERATED[`sim:${f.replace(/\.txt$/, '')}`] = () => `<pre class="sim">${esc(readFileSync(join(here, 'data', f), 'utf8').replace(/\n\(\d+\.\d s\)\n.*\n?$/s, '\n').trimEnd())}</pre>`;
}

const slug = (text) => text.toLowerCase().replace(/<[^>]+>/g, '').replace(/&(#\d+|[a-z]+);/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const template = readFileSync(join(here, 'template.html'), 'utf8');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const used = new Set();
for (const [name, title] of PAGES) {
  const toc = [];
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const id = slug(html);
        if (depth === 2 || depth === 3) toc.push({ depth, id, html });
        if (depth === 1) return `<h1>${html}</h1>\n`;
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${html}</h${depth}>\n`;
      },
    },
  });
  let md = readFileSync(join(here, 'pages', `${name}.md`), 'utf8');
  let body = marked.parse(md).replaceAll('<table>', '<div class="table"><table>').replaceAll('</table>', '</table></div>');
  body = body.replace(/<!--\s*([\w:-]+)\s*-->/g, (m, k) => {
    if (!GENERATED[k]) throw new Error(`${name}.md: nothing generates <!-- ${k} -->`);
    used.add(k);
    const html = GENERATED[k]();
    if (k === 'rules') {
      // Their entries go in the contents under the heading before the tables.
      const at = toc.findIndex((t) => /engine/i.test(t.id) && /rules/i.test(t.id));
      toc.splice(at < 0 ? toc.length : at + 1, 0, ...Object.keys(RULE_TABLE).map((sec) => ({ depth: 3, id: `rules-${snake(sec)}`, html: `[${snake(sec)}]` })));
    }
    return html;
  });
  const nav = PAGES.map(([n, t]) => `<a href="${n === 'index' ? './' : `${n}.html`}"${n === name ? ' aria-current="page"' : ''}>${t}</a>`).join('\n');
  const contents = toc.map((t) => `<a class="d${t.depth}" href="#${t.id}">${t.html.replace(/<\/?code>/g, '')}</a>`).join('\n');
  const i = PAGES.findIndex(([n]) => n === name);
  const next = PAGES[i + 1] ? `<a class="next" href="${PAGES[i + 1][0]}.html">Next: ${PAGES[i + 1][1]} →</a>` : '';
  const page = template
    .replaceAll('{{title}}', name === 'index' ? 'OpenColumns' : `${title} · OpenColumns`)
    .replaceAll('{{repo}}', repo)
    .replaceAll('{{version}}', version)
    .replace('{{nav}}', nav)
    .replace('{{contents}}', contents)
    .replace('{{content}}', body)
    .replace('{{next}}', next)
    .replace('{{page}}', name);
  writeFileSync(join(out, name === 'index' ? 'index.html' : `${name}.html`), page);
}
// Every rule, condition and reference is documented: the generated tables are all on some page.
for (const k of ['rules', 'quantities', 'words', 'flags']) if (!used.has(k)) throw new Error(`no page includes <!-- ${k} -->`);

cpSync(join(here, 'style.css'), join(out, 'style.css'));
cpSync(join(here, 'fonts'), join(out, 'fonts'), { recursive: true });
if (existsSync(join(here, 'img'))) cpSync(join(here, 'img'), join(out, 'img'), { recursive: true });
// The example game, to read and download.
cpSync(join(root, 'examples', 'carrowmere'), join(out, 'examples', 'carrowmere'), { recursive: true });
writeFileSync(join(out, '.nojekyll'), '');
console.log(`_site: OpenColumns ${version}, ${PAGES.length} pages`);
