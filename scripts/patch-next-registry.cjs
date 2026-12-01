// Idempotently patches Next.js's get-registry helper so it uses the
// NPM_CONFIG_REGISTRY env var instead of shelling out to
// `npm config get registry`, which hard-fails with ENOWORKSPACES when cwd
// is inside an npm workspace.
const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '..', 'apps', 'web', 'node_modules', 'next', 'dist', 'lib', 'helpers', 'get-registry.js'),
  path.join(__dirname, '..', 'apps', 'web', 'node_modules', 'next', 'dist', 'esm', 'lib', 'helpers', 'get-registry.js'),
];

const registryRe = /let registry = `https:\/\/registry\.npmjs\.org\/`;\s*\n(?:\s*const fromEnv = process\.env\.NPM_CONFIG_REGISTRY;\s*\n\s*if \(fromEnv\) registry = fromEnv\.endsWith\("\/"\) \? fromEnv : `\$\{fromEnv\}\/`;\s*\n)?/g;
const registryReplacement =
  'const fromEnv = process.env.NPM_CONFIG_REGISTRY;\n' +
  '    if (fromEnv) return fromEnv.endsWith("/") ? fromEnv : `${fromEnv}/`;\n' +
  '    let registry = `https://registry.npmjs.org/`;\n';

let patched = 0;
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  let source = fs.readFileSync(file, 'utf8');
  const original = source;

  if (!source.includes('if (fromEnv) return')) {
    source = source.replace(registryRe, registryReplacement);
  }

  // Suppress stderr and tolerate failures from any remaining shell-out.
  source = source.replace(
    /\(0, _child_process\.execSync\)\(`\$\{pkgManager\} config get registry`\)/g,
    '(0, _child_process.execSync)(`${pkgManager} config get registry`, { stdio: ["ignore", "pipe", "ignore"] })'
  );
  source = source.replace(
    /execSync\(`\$\{pkgManager\} config get registry`\)/g,
    'execSync(`${pkgManager} config get registry`, { stdio: ["ignore", "pipe", "ignore"] })'
  );

  // Ensure a catch block exists around the try so a failing shell-out is silent.
  if (!source.includes('} catch (e) {')) {
    source = source.replace(/\}\s*finally\s*\{/g, '} catch (e) { /* ignore */ } finally {');
  }

  if (source !== original) {
    fs.writeFileSync(file, source);
  }
  patched++;
}

console.log(`[patch-next-registry] ${patched}/${files.length} get-registry variant(s) processed.`);
