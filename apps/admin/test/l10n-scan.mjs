// Reads every portal source file and lists the Arabic that would not follow the language (see src/l10n/l10n.mjs).
// Used by l10n-coverage.test.mjs; run `node test/l10n-scan.mjs [path-prefix]` to see the list for some files.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { english } from '../src/l10n/en/index.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const arabic = /[\u0600-\u06FF]/;
/** Calls whose first argument is Arabic on purpose: translated now (t), built for later (fill, msg) or kept (keepArabic). */
const wrappers = new Set(['t', 'fill', 'msg', 'keepArabic']);

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'en' && dir.endsWith('l10n') ? [] : files(path);
    return /\.(tsx|ts|mjs)$/.test(entry.name) && !/\.d\.m?ts$/.test(entry.name) ? [path] : [];
  });
}
/** Files that are Arabic on purpose. The Rider's statement download is the same Arabic document the Rider app gives;
 * the labels it shares with the screen (statementLines) have English in en/finance.mjs. */
const arabicFiles = new Set(['src/app/rider-statement.mjs']);
const calleeName = call => ts.isIdentifier(call.expression) ? call.expression.text : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : '';

/** Every problem as { file, line, kind, text }. */
export function scan(prefix = '') {
  const problems = [];
  for (const path of files(join(root, 'src'))) {
    const file = relative(root, path).split(sep).join('/');
    if ((prefix && !file.startsWith(prefix)) || arabicFiles.has(file)) continue;
    const source = readFileSync(path, 'utf8');
    if (!arabic.test(source)) continue;
    const jsx = file.endsWith('.tsx');
    const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, jsx ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    const report = (node, kind, text) => problems.push({ file, line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1, kind, text: text.trim().slice(0, 120), full: text });
    const visit = node => {
      if (ts.isJsxText(node) && arabic.test(node.text)) report(node, 'jsx-text', node.text);
      else if (ts.isTemplateExpression(node) && [node.head, ...node.templateSpans.map(span => span.literal)].some(part => arabic.test(part.text))) report(node, 'template', node.getText(tree));
      else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && arabic.test(node.text)) {
        const parent = node.parent;
        const wrapped = ts.isCallExpression(parent) && parent.arguments[0] === node && wrappers.has(calleeName(parent));
        const kept = wrapped && calleeName(parent) === 'keepArabic';
        if (ts.isJsxAttribute(parent)) report(node, 'jsx-attribute', node.text);
        else if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) { /* a path */ }
        else if (jsx && !wrapped) report(node, 'unwrapped', node.text);
        // An exact key: a broad template elsewhere must not count as this text's English.
        else if (!kept && !Object.hasOwn(english, node.text)) report(node, 'no-english', node.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = scan(process.argv[2] ?? '');
  for (const p of problems) console.log(`${p.file}:${p.line} ${p.kind}: ${p.text}`);
  const byFile = {};
  for (const p of problems) byFile[p.file] = (byFile[p.file] ?? 0) + 1;
  console.log(`\n${problems.length} problems in ${Object.keys(byFile).length} files`);
}
