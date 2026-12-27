/** Summarises a result file of eval.ts: node scripts/report.ts results/pilot.jsonl */
import { readFileSync } from 'node:fs';

const rows: any[] = readFileSync(process.argv[2], 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return sorted.length % 2
    ? sorted[Math.floor(middle)]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
const unique = (key: string): string[] => [...new Set(rows.map((row) => row[key]))].sort();
const tokens = ({ usage }: any) =>
  usage.input_tokens +
  usage.cache_creation_input_tokens +
  usage.cache_read_input_tokens +
  usage.output_tokens;

const ACTIONS = /^browser_(click|type|fill_form|select_option|press_key|hover|drag|drop)$/;
const count = (row: any, pattern: RegExp) =>
  row.calls.filter((call: any) => pattern.test(call.name)).length;

const summarise = (list: any[]) => {
  const good = list.filter((row) => row.success && row.usage);
  const of = (read: (row: any) => number) => (good.length ? median(good.map(read)) : NaN);
  const actions = list.reduce((sum, row) => sum + count(row, ACTIONS), 0);
  const webmcp = list.reduce((sum, row) => sum + count(row, /^webmcp_/), 0);
  return {
    success: `${list.filter((row) => row.success).length}/${list.length}`,
    turns: of((row) => row.turns),
    seconds: Math.round(of((row) => row.durationMs) / 1000),
    kTokens: Math.round(of(tokens) / 1000),
    cost: Number(of((row) => row.cost).toFixed(4)),
    'page action share': actions + webmcp ? Number((actions / (actions + webmcp)).toFixed(2)) : 0,
  };
};

const table = (keys: string[]) => {
  const groups = Map.groupBy(rows, (row) => keys.map((key) => row[key]).join(' '));
  console.table(
    Object.fromEntries([...groups].sort().map(([key, list]) => [key, summarise(list)])),
  );
};

console.log('Medians are over successful runs only.');
table(['group']);
table(['model', 'group']);

console.log('Successes per task');
console.table(
  Object.fromEntries(
    unique('model').flatMap((model) =>
      unique('group').map((group) => [
        `${model} ${group}`,
        Object.fromEntries(
          unique('task').map((task) => {
            const list = rows.filter(
              (row) => row.model === model && row.group === group && row.task === task,
            );
            return [task, `${list.filter((row) => row.success).length}/${list.length}`];
          }),
        ),
      ]),
    ),
  ),
);

console.log('Failures');
rows
  .filter((row) => !row.success)
  .forEach((row) => console.log(row.id, row.end, row.problems.join('; ').slice(0, 200)));

console.log('Total cost', rows.reduce((sum, row) => sum + (row.cost ?? 0), 0).toFixed(2));
