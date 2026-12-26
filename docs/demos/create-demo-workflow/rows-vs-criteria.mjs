// Holds a demo doc's coverage table against the spec it was written from.
//
//   node rows-vs-criteria.mjs <spec.html> <doc.md>
//
// Counts the spec's criteria (each carries data-trace) and the table's rows, then prints every
// "Not shown" row in full and any row whose link names a heading the doc doesn't have.
import { readFileSync } from 'node:fs';

const [specPath, docPath] = process.argv.slice(2);
const criteria = readFileSync(specPath, 'utf8').match(/<li data-trace=/g) ?? [];
const doc = readFileSync(docPath, 'utf8');

const rows = doc
  .split('\n')
  .filter((line) => line.startsWith('| ') && !/^\| (Criterion|---)/.test(line));
const added = rows.filter((row) => /^\| `?Added/.test(row));
const notShown = rows.filter((row) => row.includes('Not shown'));

const slug = (heading) =>
  heading
    .toLowerCase()
    .replaceAll(/[^\w\s-]/g, '')
    .trim()
    .replaceAll(/\s/g, '-');
const headings = new Set([...doc.matchAll(/^#{2,3} (.+)$/gm)].map((match) => slug(match[1])));
const dangling = rows.flatMap((row) =>
  [...row.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1]).filter((id) => !headings.has(id)),
);

console.log(`criteria in the spec:   ${criteria.length}`);
console.log(`rows for them:          ${rows.length - added.length}`);
console.log(`added rows:             ${added.length}`);
console.log(`links to no section:    ${dangling.length}`);
console.log(`not shown:              ${notShown.length}`);
for (const row of notShown) console.log(`\n${row}`);
