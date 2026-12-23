#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Entry point for every maintainer action in deepseek-harness-win7. Lazy-imports subcommands so
// `--help` is instant and one broken tool never hides the rest of the CLI.
const COMMANDS = {
  doctor: { file: 'doctor.mjs', summary: 'report what this repo needs and what is missing' },
  toolchain: {
    group: {
      prepare: { file: 'toolchain/prepare.mjs', summary: 'prepare isolated Node 24.22.3 + pnpm 11.28.5 + pwsh 7.2.24 under .cache/toolchain' },
    },
  },
  upstream: {
    group: {
      sync: { file: 'upstream/sync.mjs', summary: 'fetch the pinned commit into .cache/upstream.git' },
      bump: { file: 'upstream/bump.mjs', summary: 'try/move the upstream pin: verify sequential series first, --apply to reroll' },
    },
  },
  work: {
    group: { prepare: { file: 'work/prepare.mjs', summary: 'rebuild work/ = pin + overlay + patch series' } },
  },
  patch: {
    group: {
      lint: { file: 'patch/lint.mjs', summary: 'enforce patch contract (topics, trailers, naming)' },
      verify: { file: 'patch/verify.mjs', summary: 'classify patches against a ref (exact / 3way / conflict)' },
      reroll: { file: 'patch/reroll.mjs', summary: 'rewrite patches/ from commits stacked in work/' },
    },
  },
  overlay: {
    group: { check: { file: 'overlay/check.mjs', summary: 'additive-only + namespace rules' } },
  },
  audit: { file: 'audit/surface.mjs', summary: 'scan Win7 risk surfaces and diff vs baseline' },
  check: { file: 'check.mjs', summary: 'patch contract + overlay + sequential series + API table + Win7 surface audit' },
  build: { file: 'build/run.mjs', summary: 'run a build recipe from config/build.json (install | kit | prepare-pe | build-only | app | dist)' },
  kit: {
    group: {
      build: { file: 'kit/build.mjs', summary: 'compile win7fixups.dll and complete api-set forwarders' },
      smoke: { file: 'kit/smoke.mjs', summary: 'compile and run kit semantic smoke tests in both delegation and emulation modes' },
      install: { file: 'kit/install.mjs', summary: 'copy the compat kit into a target directory' },
      ucrt: { file: 'kit/ucrt.mjs', summary: 'verify and stage pinned Microsoft app-local UCRT/VC runtime DLLs' },
    },
  },
  win7: {
    group: {
      imports: { file: 'win7/imports.mjs', summary: 'read PE import tables; list what Win7 will refuse' },
      depends: { file: 'win7/depends.mjs', summary: 'run YY.Depends.Analyzer over PE binaries' },
      symbols: { file: 'win7/symbols.mjs', summary: 'verify the API table against real Windows export dumps' },
      subsystem: { file: 'win7/subsystem.mjs', summary: 'scan or lower the PE subsystem floor' },
      relink: { file: 'win7/relink.mjs', summary: 'retarget reviewed in-place import names' },
      shimimports: { file: 'win7/shimimports.mjs', summary: 're-attribute unresolvable import descriptors onto the kit module' },
      inspect: { file: 'win7/inspect.mjs', summary: 'print what a PE asks of the OS' },
      procprng: { file: 'win7/procprng.mjs', summary: "point Chromium's checked ProcessPrng lookup at the compat kit" },
      lookup: { file: 'win7/lookup.mjs', summary: 'point a dynamic GetProcAddress lookup for a Win7-missing API at the kit' },
      useragent: { file: 'win7/useragent.mjs', summary: 'fix Chromium Sec-CH-UA-Platform-Version pre-WIN10 NOTREACHED branch' },
      graph: { file: 'win7/graph.mjs', summary: 'follow the load chain (static, delay, forwards); report unsatisfiable imports' },
      runcheck: { file: 'win7/runcheck.mjs', summary: 'start rewritten images on the build host and fail on loader status codes' },
      apply: { file: 'win7/apply.mjs', summary: 'run the full ordered Win7 PE compatibility pass on a tree and stage kit/UCRT/VC DLLs' },
      hostprobe: { file: 'win7/hostprobe.mjs', summary: 'drive real Windows 7 verification over SSH (clean PATH, module-origin and GUI checks)' },
      llmprobe: { file: 'win7/llmprobe.mjs', summary: 'verify real Win7 headless agent chat and file-tool calling against a local OpenAI-compatible model (--base-url, --model)' },
      upgradeprobe: { file: 'win7/upgradeprobe.mjs', summary: 'verify real Win7 installer upgrades (same-path, relocation, previous version) and full official isolation' },
      coexistprobe: { file: 'win7/coexistprobe.mjs', summary: 'verify real official (VxKex-adapted) vs our Win7 (no VxKex) side-by-side coexistence on Windows 7' },
    },
  },
  posix: { file: 'runtime/stage-posix.mjs', summary: 'stage MinGit into a runtime directory, provide bash.exe and Win7-shim msys binaries' },
  pwsh: { file: 'runtime/stage-pwsh.mjs', summary: 'stage portable PowerShell 7.2.24 into a runtime directory' },
  runtime: {
    group: {
      electron: { file: 'runtime/prepare-electron.mjs', summary: 'build pristine Win7-patched Electron source dir from verified zip (resets cumulative reports)' },
      'cache-primary': { file: 'runtime/cache-primary.mjs', summary: 'pre-fetch and place upstream primary-runtime locked assets into sha256 cache' },
      posix: { file: 'runtime/stage-posix.mjs', summary: 'stage MinGit POSIX runtime into a target directory' },
      pwsh: { file: 'runtime/stage-pwsh.mjs', summary: 'stage portable PowerShell 7.2.24 into a target directory' },
    },
  },
  package: {
    group: {
      check: { file: 'package/check.mjs', summary: 'read packed app.asar and runtime trees; assert what the shipped app contains and its Win7 wiring' },
      'install-check': { file: 'package/installcheck.mjs', summary: 'silently run the NSIS installer into a scratch dir, assert on the installed tree, then uninstall' },
      manifest: { file: 'package/manifest.mjs', summary: 'fingerprint or diff a packaged tree (sha256 manifest)' },
    },
  },
  vendor: {
    group: { fetch: { file: 'vendor/fetch.mjs', summary: 'download and sha256-verify third-party build artifacts' } },
  },
  lockfile: { file: 'lockfile/sync.mjs', summary: 'save | use the resolved lockfile of the patched tree' },
  release: {
    group: {
      prepare: { file: 'release/prepare.mjs', summary: 'assemble release notes and release metadata from pin, series and gates' },
      upload: { file: 'release/upload.mjs', summary: 'publish local verified installer and notes to GitHub release with server sha256 digest verification' },
      prune: { file: 'release/prune.mjs', summary: 'keep only the latest N non-draft GitHub releases (default 2), deleting older releases and their tags' },
    },
  },
  ci: {
    group: {
      gate: { file: 'ci/upstream-gate.mjs', summary: 'decide whether upstream-sync should run' },
      'release-gate': { file: 'ci/release-gate.mjs', summary: 'decide whether release CI should build and emit target upstream commit' },
    },
  },
};

function parseArgs(argv) {
  const out = { _: [] };
  const put = (k, v) => {
    if (k in out) out[k] = Array.isArray(out[k]) ? [...out[k], v] : [out[k], v];
    else out[k] = v;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > -1) {
        const key = arg.slice(0, eq);
        const raw = arg.slice(eq + 1);
        put(key, isBooleanFlag(key.slice(2)) && (raw === 'false' || raw === '0') ? false : raw);
      } else if (argv[i + 1] && !argv[i + 1].startsWith('--') && !isBooleanFlag(arg.slice(2))) {
        put(arg, argv[++i]);
      } else {
        put(arg, true);
      }
    } else {
      out._.push(arg);
    }
  }
  return out;
}

const BOOL_FLAGS = new Set([
  'apply', 'help', 'report-only', 'update-baseline', 'dry-run', 'fast', 'write', 'next', 'prune',
  'clean', 'all-machines', 'list-api-sets', 'emit', 'emit-def', 'system', 'fetch', 'ps72', 'fresh',
  'keep-installed', 'skip-install', 'skip-old', 'skip-official-install', 'reuse-installers',
  'verify', 'force', 'force-fetch', 'ci-build',
]);
function isBooleanFlag(name) { return BOOL_FLAGS.has(name) || name.startsWith('no-'); }

function usage() {
  console.log('deepseek-harness-win7 — patch project for DeepSeek Harness (dsh) on Windows 7 SP1 x64\n');
  console.log('usage: node tools/cli.mjs <command> [subcommand] [flags]\n');
  for (const [name, entry] of Object.entries(COMMANDS)) {
    if (entry.summary) {
      console.log(`  ${name.padEnd(10)} ${entry.summary}`);
      continue;
    }
    console.log(`  ${name}`);
    for (const [sub, item] of Object.entries(entry.group)) console.log(`    ${sub.padEnd(14)} ${item.summary}`);
  }
  console.log('\n  typical loop:  make toolchain vendor sync work check   (patch series healthy)');
  console.log('                 make kit build-dist                     (build + package + Win7 gates)\n');
}

async function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    usage();
    return 0;
  }
  const [head, maybeSub] = argv;
  const entry = COMMANDS[head];
  if (!entry) {
    console.error(`unknown command: ${head}\n`);
    usage();
    return 2;
  }
  let file;
  let positional;
  if (entry.file) {
    file = entry.file;
    positional = argv.slice(1);
  } else {
    const sub = entry.group[maybeSub];
    if (!sub) {
      console.error(`unknown subcommand: ${head} ${maybeSub ?? ''} (have: ${Object.keys(entry.group).join(', ')})`);
      return 2;
    }
    file = sub.file;
    positional = argv.slice(2);
  }
  const mod = await import(`./${file}`);
  const args = parseArgs(positional);
  const result = await mod.run(args);
  return result?.ok === false ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    if (error?.userVisible) console.error(`\n${error.message}`);
    else console.error(error);
    process.exit(1);
  },
);
