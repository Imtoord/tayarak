// deploy/backup/backup.sh with stand-ins for the PostgreSQL programs and for time, so no server or container is needed.
// The real programs run in .github/workflows/images.yml.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, describe, it } from 'node:test';

const source = readFileSync(new URL('../deploy/backup/backup.sh', import.meta.url), 'utf8');
const stamp = ms => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
const labs = [];
after(() => { for (const dir of labs) rmSync(dir, { recursive: true, force: true }); });

// Each stand-in writes what it was asked to $LAB/calls. $LAB/slot is the state of the replication slot on the "server",
// $LAB/clock the time in seconds. The script's `sleep 60` moves the clock ten minutes and is one
// round: the slot is lost after round $LOSE_AT and the receiver ends after $ROUNDS.
const programs = {
  id: 'echo 1000',
  date: '/bin/date -u -d "@$(cat "$LAB/clock")" "$2"',
  sleep: `echo $(( $(cat "$LAB/clock") + $1 * 10 )) > "$LAB/clock"; [ "$1" = 60 ] || exit 0
echo x >> "$LAB/rounds"; round=$(( $(wc -l < "$LAB/rounds") ))
if [ "$round" -eq "$LOSE_AT" ]; then echo lost > "$LAB/slot"; fi
if [ "$round" -ge "$ROUNDS" ]; then touch "$LAB/stop"; /bin/sleep 1; fi`,
  pg_isready: 'exit 0',
  pg_receivewal: `echo "receivewal $*" >> "$LAB/calls"
case "$*" in
  *--drop-slot*) if rm "$LAB/drop-fails" 2> /dev/null; then exit 1; fi; echo missing > "$LAB/slot";;
  *--create-slot*) if [ "$(cat "$LAB/slot")" = missing ]; then echo ok > "$LAB/slot"; fi;;
  *) while [ ! -f "$LAB/stop" ]; do /bin/sleep 0.2; done;;
esac`,
  pg_basebackup: `echo "basebackup" >> "$LAB/calls"; [ ! -f "$LAB/disk-full" ] || exit 1
mkdir -p "$2"; echo 'START WAL LOCATION: 0/9000028 (file 000000010000000000000009)' > "$2/backup_label"; tar -czf "$2/base.tar.gz" -C "$2" backup_label`,
  pg_archivecleanup: 'exit 0',
  psql: `case "$*" in
  *pg_replication_slots*) cat "$LAB/slot";;
  *) cat > /dev/null; for a in "$@"; do case $a in ok=*|detail=?*) echo "recorded $a" >> "$LAB/calls";; esac; done;;
esac`,
};
function run({ slot, bases = [], wal = [], aside = [], reports = [], rounds, env = {}, diskFull = false, dropFails = false }) {
  const dir = mkdtempSync(join(tmpdir(), 'tayarak-backup-')).replaceAll('\\', '/'), bin = `${dir}/bin`, now = Date.now();
  labs.push(dir);
  for (const d of ['bin', 'backups/wal', 'backups/base', 'drill-reports']) mkdirSync(`${dir}/${d}`, { recursive: true });
  for (const [name, body] of Object.entries(programs)) { writeFileSync(`${bin}/${name}`, `#!/bin/sh\n${body}\n`); chmodSync(`${bin}/${name}`, 0o755); }
  for (const hours of bases) { const base = `${dir}/backups/base/${stamp(now - hours * 3_600_000)}`; mkdirSync(base); writeFileSync(`${base}/START_WAL`, '000000010000000000000001'); utimesSync(base, (now - hours * 3_600_000) / 1000, (now - hours * 3_600_000) / 1000); }
  for (const hours of aside) mkdirSync(`${dir}/backups/wal-until-${stamp(now - hours * 3_600_000)}`);
  for (const file of wal) writeFileSync(`${dir}/backups/wal/${file}`, 'wal');
  reports.forEach((text, i) => writeFileSync(`${dir}/drill-reports/${i}-drill.status`, text));
  writeFileSync(`${dir}/clock`, String(Math.floor(now / 1000))); writeFileSync(`${dir}/slot`, `${slot}\n`); writeFileSync(`${dir}/calls`, '');
  if (diskFull) writeFileSync(`${dir}/disk-full`, '');
  if (dropFails) writeFileSync(`${dir}/drop-fails`, '');
  // The two volumes become folders of this lab; relative, because tar reads the colon of a Windows path as a host name.
  writeFileSync(`${dir}/backup.sh`, source.replaceAll('/backups', 'backups').replaceAll('/drill-reports', 'drill-reports'));
  // A script that ends before its last round is started again, as compose does (`restart: unless-stopped`).
  let log = '';
  for (let start = 0; start < 3 && !log.includes('wal_receiver.stopped'); start++) { const result = spawnSync('sh', ['backup.sh'], { cwd: dir, encoding: 'utf8', timeout: 240_000, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? process.env.Path}`, LAB: '.', ROUNDS: String(rounds), LOSE_AT: '0', BACKUP_DB_PASSWORD: 'synthetic', ...env } }); log += result.stdout + result.stderr; }
  const calls = readFileSync(`${dir}/calls`, 'utf8').trim().split('\n'), list = path => existsSync(`${dir}/${path}`) ? readdirSync(`${dir}/${path}`).sort() : [];
  assert.match(log, /wal_receiver\.stopped/, log);
  return { calls, count: text => calls.filter(c => c.includes(text)).length, log, folders: list('backups').filter(n => n.startsWith('wal-until-')), bases: list('backups/base'), list };
}

describe('deploy/backup/backup.sh', () => {
  it('keeps streaming on a healthy slot, with no extra base backup before the interval is over', () => {
    const r = run({ slot: 'ok', bases: [1], wal: ['000000010000000000000008'], rounds: 2 });
    assert.deepEqual([r.count('--drop-slot'), r.count('--synchronous'), r.count('basebackup'), r.folders.length], [0, 1, 0, 0], r.log);
    assert.deepEqual(r.list('backups/wal'), ['000000010000000000000008']);
  });
  for (const [when, lab] of [['while the backup was stopped', { slot: 'lost', rounds: 2 }], ['while it runs', { slot: 'ok', rounds: 3, env: { LOSE_AT: '1' } }]]) it(`makes a new slot and a base backup at once when the server dropped its WAL ${when}`, () => {
    const r = run({ bases: [1], wal: ['000000010000000000000008'], ...lab });
    assert.equal(r.count('--drop-slot'), 1, r.log); assert.ok(r.count('--create-slot') >= 1);
    assert.equal(r.count('basebackup'), 1, 'the hour-old backup cannot be rolled forward over the gap');
    assert.equal(r.bases.length, 2); assert.equal(r.folders.length, 1);
    assert.deepEqual(r.list(`backups/${r.folders[0]}`), ['000000010000000000000008'], 'the older backup keeps its WAL'); assert.deepEqual(r.list('backups/wal'), []);
    assert.deepEqual(r.calls.filter(c => c.startsWith('recorded')).sort(), ['recorded ok=false', 'recorded ok=true'], 'the staff page shows the break and the new backup');
    assert.ok(r.calls.indexOf(r.calls.find(c => c.includes('--drop-slot'))) < r.calls.findLastIndex(c => c.includes('--synchronous')), 'streaming starts again on the new slot');
  });
  it('takes the base backup only after the dead slot is replaced, when dropping it fails the first time', () => {
    const r = run({ slot: 'ok', bases: [1], wal: ['000000010000000000000008'], rounds: 4, env: { LOSE_AT: '1' }, dropFails: true });
    assert.deepEqual([r.count('--drop-slot'), r.count('basebackup'), r.folders.length], [2, 1, 1], r.log);
    assert.ok(r.calls.indexOf('basebackup') > r.calls.findLastIndex(c => c.includes('--create-slot')), 'one taken earlier could not be rolled forward: the WAL up to the new slot is missing, and nothing would say so');
  });
  it('starts quietly on an empty server, and drops WAL set aside once no kept backup needs it', () => {
    const first = run({ slot: 'missing', rounds: 1 });
    assert.deepEqual([first.count('basebackup'), first.count('ok=false'), first.folders.length], [1, 0, 0], first.log);
    const later = run({ slot: 'ok', bases: [80, 50, 30], aside: [60], rounds: 1, env: { BACKUP_KEEP: '2' } });
    assert.equal(later.count('basebackup'), 1); assert.equal(later.bases.length, 2); assert.deepEqual(later.folders, []);
  });
  it('records a restore drill with its detail in moments, and without a detail that the table would refuse', () => {
    const report = (detail, at = '2026-12-24T19:09:16Z') => `kind=RESTORE_DRILL\nok=true\nat=${at}\nname=20261224T154906Z\nbytes=\nseconds=9\ndetail=${detail}\n`;
    const counts = '{"migrations":141,"User":42}', longest = `{"note":"${'x'.repeat(1988)}"}`, started = Date.now();
    assert.equal(longest.length, 1999, 'the table keeps 2000 bytes, and jsonb puts a space after the colon');
    // A UTF-8 locale, as in the PostgreSQL image: that is where a heavy pattern shows.
    const r = run({ slot: 'ok', bases: [1], rounds: 1, env: { LC_ALL: 'C.UTF-8' }, reports: [report(counts), report(longest), report(longest.replace('x', 'xxx')), report('not JSON'), report('', 'yesterday')] });
    // One heavy pattern in the script took five minutes and 600 MB for each file on the staging server.
    assert.ok(Date.now() - started < 30_000, `took ${Date.now() - started} ms`);
    assert.equal(r.count('recorded ok=true'), 4, r.log); assert.deepEqual(r.calls.filter(c => c.startsWith('recorded detail=')), [counts, longest].map(d => `recorded detail=${d}`));
    assert.deepEqual(r.list('drill-reports'), ['4-drill.status.rejected'], 'one without a time can never be inserted');
  });
  it('waits half an hour after a failed base backup instead of filling the history with one a minute', () => {
    const r = run({ slot: 'ok', bases: [30], rounds: 6, diskFull: true });
    assert.equal(r.count('basebackup'), 2, 'at 0 and 30 of 60 minutes'); assert.equal(r.count('recorded ok=false'), 2);
  });
});
