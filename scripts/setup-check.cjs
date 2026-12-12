#!/usr/bin/env node
/**
 * Freshness checks shared by educore-setup.bat and educore-diag.bat.
 *
 *   node scripts/setup-check.cjs <check>
 *
 * Prints one status line and exits 0 when up to date, 1 when the step must
 * run again (missing or out of date), 2 when the check itself could not run.
 *
 *   deps     node_modules installed from the current package-lock.json
 *   prisma   generated Prisma client matches apps/api/prisma/schema.prisma
 *   api      apps/api/dist is newer than every API source file
 *   web      apps/web/.next build is newer than every Web source file
 *   db       database tables match schema.prisma (read-only comparison)
 *   env      every setting in .env.example is in .env (names only, values never printed);
 *            `env --fix` appends the missing ones that have a default in .env.example
 *
 * Without these, re-running setup after updating the code skipped install,
 * generate and build because the OLD outputs existed, so the old code kept
 * running.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const API = path.join(ROOT, 'apps', 'api');
const WEB = path.join(ROOT, 'apps', 'web');

const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'coverage', '.git', '_dead_code_removed', 'storage', '.turbo']);

function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** Newest file (mtime) under the given files/dirs, ignoring build output and dependencies. */
function newest(paths) {
  let best = { file: null, time: 0 };
  const visit = (p) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(path.basename(p))) return;
      for (const name of fs.readdirSync(p)) visit(path.join(p, name));
    } else if (st.mtimeMs > best.time) {
      best = { file: p, time: st.mtimeMs };
    }
  };
  paths.forEach(visit);
  return best;
}

const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

function staleAgainst(output, sources, what) {
  const built = mtime(output);
  if (built == null) return { ok: false, msg: `MISSING - ${what} has not been built yet` };
  const src = newest(sources);
  // 2s slack: zip extraction and some file systems round timestamps.
  if (src.file && src.time > built + 2000) {
    return { ok: false, msg: `OUT OF DATE - ${rel(src.file)} changed after the last build` };
  }
  return { ok: true, msg: 'up to date' };
}

const checks = {
  // Compares content, not timestamps: a git pull touching package.json for a
  // script change must not force a multi-minute npm install.
  deps() {
    const readJson = (f) => {
      try {
        return JSON.parse(fs.readFileSync(f, 'utf8'));
      } catch {
        return null;
      }
    };
    const installed = readJson(path.join(ROOT, 'node_modules', '.package-lock.json'));
    if (!installed) return { ok: false, msg: 'MISSING - dependencies are not installed' };
    const lock = readJson(path.join(ROOT, 'package-lock.json'));
    if (!lock?.packages) return { ok: true, msg: 'installed (no package-lock.json to compare)' };

    // 1. Every dependency declared in a package.json is recorded in the lockfile.
    const workspaces = { '': ROOT, 'apps/api': API, 'apps/web': WEB };
    for (const [key, dir] of Object.entries(workspaces)) {
      const pkg = readJson(path.join(dir, 'package.json'));
      const locked = lock.packages[key];
      if (!pkg || !locked) continue;
      for (const field of ['dependencies', 'devDependencies']) {
        for (const [dep, range] of Object.entries(pkg[field] ?? {})) {
          if ((locked[field] ?? {})[dep] !== range) {
            return { ok: false, msg: `OUT OF DATE - ${key || 'root'} package.json now needs ${dep}@${range}` };
          }
        }
      }
    }
    // 2. Every locked package is installed at the locked version (platform-only
    //    optional packages are legitimately absent).
    for (const [key, entry] of Object.entries(lock.packages)) {
      if (!key.includes('node_modules/') || entry.link || entry.optional) continue;
      const have = installed.packages?.[key];
      if (!have) return { ok: false, msg: `OUT OF DATE - ${key.replace(/^.*node_modules\//, '')} is not installed` };
      if (entry.version && have.version && have.version !== entry.version) {
        return { ok: false, msg: `OUT OF DATE - ${key.replace(/^.*node_modules\//, '')} ${have.version} installed, ${entry.version} required` };
      }
    }
    return { ok: true, msg: 'match package-lock.json' };
  },

  prisma() {
    const schemaFile = path.join(API, 'prisma', 'schema.prisma');
    // Workspaces hoist the client to the root; a per-app install keeps it in apps/api.
    const generated = [
      path.join(ROOT, 'node_modules', '.prisma', 'client', 'schema.prisma'),
      path.join(API, 'node_modules', '.prisma', 'client', 'schema.prisma'),
    ].find((f) => fs.existsSync(f));
    if (!generated) return { ok: false, msg: 'MISSING - Prisma client has not been generated' };
    // Whitespace-insensitive: `prisma format` re-aligns columns without changing the model.
    const norm = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').split('\n')
      .map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
    if (norm(generated) !== norm(schemaFile)) {
      return { ok: false, msg: 'OUT OF DATE - schema.prisma changed after the last prisma generate' };
    }
    return { ok: true, msg: 'matches schema.prisma' };
  },

  api() {
    return staleAgainst(
      path.join(API, 'dist', 'src', 'main.js'),
      [path.join(API, 'src'), path.join(API, 'prisma', 'schema.prisma'), path.join(API, 'package.json'), path.join(API, 'tsconfig.json'), path.join(API, 'nest-cli.json')],
      'the API',
    );
  },

  web() {
    return staleAgainst(
      path.join(WEB, '.next', 'BUILD_ID'),
      [
        path.join(WEB, 'src'),
        path.join(WEB, 'public'),
        path.join(WEB, 'package.json'),
        path.join(WEB, 'next.config.mjs'),
        path.join(WEB, 'tailwind.config.ts'),
        path.join(WEB, 'postcss.config.js'),
        path.join(WEB, 'tsconfig.json'),
      ],
      'the Web app',
    );
  },

  db() {
    const url = readEnv(path.join(ROOT, '.env')).DATABASE_URL;
    if (!url) return { ok: false, code: 2, msg: 'cannot check - DATABASE_URL is not set in .env' };
    const bin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'prisma.cmd' : 'prisma');
    if (!fs.existsSync(bin)) return { ok: false, code: 2, msg: 'cannot check - Prisma CLI is not installed' };
    // Read-only: compares the live database with schema.prisma, changes nothing.
    const r = spawnSync(
      bin,
      ['migrate', 'diff', '--from-url', url, '--to-schema-datamodel', path.join(API, 'prisma', 'schema.prisma'), '--exit-code'],
      { cwd: API, encoding: 'utf8', shell: process.platform === 'win32', timeout: 60000 },
    );
    if (r.status === 0) return { ok: true, msg: 'in sync with schema.prisma' };
    if (r.status === 2) return { ok: false, msg: 'OUT OF DATE - tables differ from schema.prisma (setup runs prisma db push)' };
    const why = `${r.stderr || r.stdout || ''}`.split('\n').map((l) => l.trim()).filter(Boolean).pop() || 'unknown error';
    return { ok: false, code: 2, msg: `cannot check - ${why.slice(0, 120)}` };
  },

  // A code update can add settings to .env.example, but an existing .env is never
  // replaced, so they would stay missing. Keys whose example value is blank (secrets,
  // optional integrations) are only reported: a blank line would override code defaults.
  env(fix) {
    const envFile = path.join(ROOT, '.env');
    const example = readEnvLines(path.join(ROOT, '.env.example'));
    if (!example.length) return { ok: true, msg: 'no .env.example to compare' };
    if (!fs.existsSync(envFile)) return { ok: false, msg: 'MISSING - .env does not exist' };
    const have = readEnv(envFile);
    const missing = example.filter((e) => !(e.key in have));
    if (!missing.length) return { ok: true, msg: 'all settings from .env.example are present' };
    const withDefault = missing.filter((e) => e.value !== '');
    const blank = missing.filter((e) => e.value === '').map((e) => e.key);
    const optional = blank.length ? ` (optional, not set: ${blank.join(', ')})` : '';
    if (!fix) {
      if (!withDefault.length) return { ok: true, msg: `all required settings are present${optional}` };
      return { ok: false, msg: `OUT OF DATE - not in .env: ${withDefault.map((e) => e.key).join(', ')}${optional}` };
    }
    if (withDefault.length) {
      const text = fs.readFileSync(envFile, 'utf8');
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const block = ['# Added from .env.example by educore-setup.bat', ...withDefault.flatMap((e) => [...e.comments, e.line])];
      fs.writeFileSync(envFile, text.replace(/(\r?\n)*$/, '') + eol + eol + block.join(eol) + eol);
    }
    const parts = [];
    if (withDefault.length) parts.push(`added ${withDefault.map((e) => e.key).join(', ')} with their default values`);
    if (blank.length) parts.push(`not set (fill in only if you use them): ${blank.join(', ')}`);
    return { ok: true, msg: parts.join('; ') };
  },
};

/** KEY=VALUE lines of an env file, each with the comment lines just above it. */
function readEnvLines(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  let comments = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) {
      out.push({ key: m[1], value: m[2].replace(/^(['"])(.*)\1$/, '$2'), line: line.trim(), comments });
      comments = [];
    } else if (/^\s*#/.test(line)) {
      comments.push(line.trim());
    } else {
      comments = [];
    }
  }
  return out;
}

/** Minimal KEY=VALUE reader (quotes stripped); values are never printed. */
function readEnv(file) {
  const out = {};
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const name = process.argv[2];
if (!checks[name]) {
  console.log(`usage: node scripts/setup-check.cjs <${Object.keys(checks).join('|')}>`);
  process.exit(2);
}
let result;
try {
  result = checks[name](process.argv[3] === '--fix');
} catch (e) {
  result = { ok: false, code: 2, msg: `cannot check - ${e.message}` };
}
console.log(result.msg);
process.exit(result.ok ? 0 : result.code ?? 1);
