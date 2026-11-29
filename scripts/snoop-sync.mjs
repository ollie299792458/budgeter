#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import {
  confirmSnoopJob,
  listDevices,
  prepareSnoopJob,
  resolveAdbBinary,
} from './lib/snoopAdb.mjs';

function parseArgs(argv) {
  const args = {
    queue: '',
    device: 'emulator-5554',
    adb: '',
    mode: 'review',
  };
  for (let i = 2; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--queue' && argv[i + 1]) args.queue = argv[++i];
    else if (flag === '--device' && argv[i + 1]) args.device = argv[++i];
    else if (flag === '--adb' && argv[i + 1]) args.adb = argv[++i];
    else if (flag === '--mode' && argv[i + 1]) args.mode = argv[++i];
    else if (flag === '--help' || flag === '-h') args.help = true;
  }
  return args;
}

function saveProgress(progressPath, data) {
  fs.writeFileSync(progressPath, JSON.stringify(data, null, 2), 'utf8');
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.help || !opts.queue) {
    console.log(`
Budgeter Snoop Sync CLI (Human-Reviewed ADB Batch Runner)

Usage:
  node scripts/snoop-sync.mjs --queue <snoop-sync-queue.json> [options]

Options:
  --device <serial>   ADB device serial (default: emulator-5554)
  --adb <path>        Path to adb / adb.exe (auto-detects Windows adb.exe in WSL)
  --mode <mode>       review (default) | guided | auto
`);
    process.exit(opts.help ? 0 : 1);
  }

  const queuePath = path.resolve(process.cwd(), opts.queue);
  if (!fs.existsSync(queuePath)) {
    console.error(`Queue file not found: ${queuePath}`);
    process.exit(1);
  }

  const progressPath = queuePath.replace(/\.json$/i, '') + '.progress.json';
  const raw = JSON.parse(
    fs.readFileSync(fs.existsSync(progressPath) ? progressPath : queuePath, 'utf8'),
  );
  const jobs = Array.isArray(raw.jobs) ? raw.jobs : [];
  if (jobs.length === 0) {
    console.log('Queue is empty. Nothing to do.');
    return;
  }

  const adbPath = resolveAdbBinary(opts.adb);
  console.log(`Using ADB: ${adbPath}`);
  const devices = await listDevices(adbPath);
  const targetDevice = devices.find((d) => d.serial === opts.device);
  if (!targetDevice || targetDevice.state !== 'device') {
    console.error(
      `Device "${opts.device}" is not online. Connected devices:`,
      devices.length ? devices : 'none',
    );
    process.exit(1);
  }

  console.log(
    `Connected to ${opts.device}. Mode: ${opts.mode}. Pending jobs: ${
      jobs.filter((j) => j.status !== 'done' && j.status !== 'skipped').length
    }/${jobs.length}\n`,
  );

  const rl = readline.createInterface({ input, output });

  try {
    for (let idx = 0; idx < jobs.length; idx++) {
      const job = jobs[idx];
      if (job.status === 'done' || job.status === 'skipped') continue;

      console.log(
        `[${idx + 1}/${jobs.length}] ${job.merchant} | ${job.fromCategory} -> ${job.toCategory} | ${job.scope} (${job.txIds.length} txns)`,
      );

      const prep = await prepareSnoopJob(adbPath, opts.device, job, opts.mode);
      console.log(`  Stage [${prep.stage}]: ${prep.message}`);

      if (opts.mode === 'auto' && prep.ok && prep.targetNode) {
        const res = await confirmSnoopJob(adbPath, opts.device, job, prep.targetNode.bounds);
        if (res.ok) {
          console.log(`  ✓ ${res.message}\n`);
          job.status = 'done';
          saveProgress(progressPath, { ...raw, jobs });
          continue;
        }
        console.log(`  ! Auto confirm paused: ${res.message}`);
      }

      if (opts.mode === 'guided') {
        const ans = (
          await rl.question('  Tap category in emulator, then [Enter]=done | [s]=skip | [q]=quit: ')
        )
          .trim()
          .toLowerCase();
        if (ans === 'q') break;
        job.status = ans === 's' ? 'skipped' : 'done';
        saveProgress(progressPath, { ...raw, jobs });
        console.log('');
        continue;
      }

      const promptMsg = prep.ok
        ? '  [Enter]=Confirm & apply in Snoop | [m]=Mark done manually | [s]=Skip | [q]=Quit: '
        : '  [m]=Mark done manually | [s]=Skip | [r]=Retry | [q]=Quit: ';

      const ans = (await rl.question(promptMsg)).trim().toLowerCase();
      if (ans === 'q') break;
      if (ans === 'r') {
        idx--;
        continue;
      }
      if (ans === 's') {
        job.status = 'skipped';
        saveProgress(progressPath, { ...raw, jobs });
        console.log('  → Skipped\n');
        continue;
      }
      if (ans === 'm' || !prep.ok) {
        job.status = 'done';
        saveProgress(progressPath, { ...raw, jobs });
        console.log('  ✓ Marked done manually\n');
        continue;
      }

      const conf = await confirmSnoopJob(
        adbPath,
        opts.device,
        job,
        prep.targetNode ? prep.targetNode.bounds : undefined,
      );
      if (conf.ok) {
        job.status = 'done';
        console.log(`  ✓ ${conf.message}\n`);
      } else {
        job.status = 'failed';
        job.lastError = conf.message;
        console.log(`  ✗ ${conf.message}\n`);
      }
      saveProgress(progressPath, { ...raw, jobs });
    }
  } finally {
    rl.close();
  }

  console.log(`Progress saved to ${progressPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
