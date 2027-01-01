// Local packaging smoke test for this dependency-free WebView wrapper. No
// Gradle download, key generation, signing, device access or network calls.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'app/src/main');
const id = 'com.studioxos.mobile.beta';

function settings(source) {
  function literal(key, pattern) {
    const entries = source.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith(key + ' '));
    assert.equal(entries.length, 1, 'Expected a single ' + key + ' in app/build.gradle');
    const value = entries[0].slice(key.length).trim();
    assert.match(value, pattern, 'Unsupported ' + key + ' in app/build.gradle');
    return value.replace(/^['"]|['"]$/g, '');
  }
  const number = /^[1-9][0-9]*$/;
  for (const key of ['namespace', 'applicationId']) {
    assert.equal(literal(key, /^['"][a-z0-9.]+['"]$/), id, 'Review beta app and shortcut identifiers together');
  }
  const min = literal('minSdk', number);
  const target = literal('targetSdk', number);
  const compile = literal('compileSdk', number);
  assert.ok(+min >= 30 && +min <= +target && +target <= +compile, 'Check minimum, target and compile SDK levels');
  return { min, target, compile, code: literal('versionCode', number), name: literal('versionName', /^['"][0-9A-Za-z.-]+['"]$/) };
}

function checkPackage(badging, manifest, shortcuts, config) {
  for (const value of [
    "package: name='" + id + "'", "versionCode='" + config.code + "'", "versionName='" + config.name + "'",
    "compileSdkVersion='" + config.compile + "'", "minSdkVersion:'" + config.min + "'", "targetSdkVersion:'" + config.target + "'",
    "launchable-activity: name='" + id + ".StudioActivity'", "application-label:'Studio X OS'",
  ]) assert.ok(badging.includes(value), 'Package metadata mismatch for ' + value);
  assert.match(manifest, /:allowBackup\([^)]*\)=false/);
  assert.match(manifest, /:usesCleartextTraffic\([^)]*\)=false/);
  assert.doesNotMatch(manifest, /:(debuggable|testOnly)\([^)]*\)=true/);
  assert.match(manifest, /android\.app\.shortcuts/);
  for (const action of ['SHOOT', 'TASKS', 'CHAT']) assert.ok(shortcuts.includes('"com.studioxos.' + action + '"'));
  for (const [key, expected] of [['targetPackage', id], ['targetClass', id + '.StudioActivity']]) {
    const targets = Array.from(shortcuts.matchAll(new RegExp(':' + key + '\\([^)]*\\)="([^"]+)"', 'g')), match => match[1]);
    assert.deepEqual(targets, [expected, expected, expected], 'Review packaged launcher shortcut destinations');
  }
}

function run() {
  const config = settings(fs.readFileSync(path.join(root, 'app/build.gradle'), 'utf8'));
  const required = key => {
    const value = process.env[key];
    assert.ok(value && path.isAbsolute(value) && fs.existsSync(value), 'Set ' + key + ' to an existing absolute local path');
    return value;
  };
  const java = required('JAVA_HOME');
  const jar = required('ANDROID_JAR');
  const aapt = required('AAPT2');
  const d8 = required('D8_JAR');
  const command = (file, args, cwd) => execFileSync(file, args, { cwd, encoding: 'utf8' });
  const build = path.join(root, 'build');
  fs.mkdirSync(build, { recursive: true });
  const output = fs.mkdtempSync(path.join(build, 'unsigned-check-'));
  const out = name => path.join(output, name);
  for (const folder of ['gen', 'classes', 'dex']) fs.mkdirSync(out(folder));
  const manifest = fs.readFileSync(path.join(src, 'AndroidManifest.xml'), 'utf8');
  // Gradle normally supplies the package name and project versions.
  fs.writeFileSync(out('AndroidManifest.xml'), manifest.replace('<manifest ', '<manifest package="' + id + '" '));
  const apk = out('studio-check-unsigned.apk');
  command(aapt, ['compile', '--dir', path.join(src, 'res'), '-o', out('resources.zip')]);
  command(aapt, ['link', '-I', jar, '--manifest', out('AndroidManifest.xml'),
    '--min-sdk-version', config.min, '--target-sdk-version', config.target, '--version-code', config.code,
    '--version-name', config.name, '--java', out('gen'), '-A', path.join(src, 'assets'), '-o', apk, out('resources.zip')]);
  const sources = [path.join(src, 'java'), out('gen')].flatMap(folder => fs.readdirSync(folder, { recursive: true })
    .filter(file => file.endsWith('.java')).map(file => path.join(folder, file)));
  command(path.join(java, 'bin/javac'), ['--release', '17', '-encoding', 'UTF-8', '-cp', jar, '-d', out('classes'), ...sources]);
  command(path.join(java, 'bin/jar'), ['--create', '--file', out('compiled.jar'), '-C', out('classes'), '.']);
  command(path.join(java, 'bin/java'), ['-cp', d8, 'com.android.tools.r8.D8', '--release', '--min-api', config.min,
    '--lib', jar, '--lib', java, '--output', out('dex'), out('compiled.jar')]);
  command('zip', ['-q', apk, 'classes.dex'], out('dex'));
  command('unzip', ['-t', apk]);
  const xml = file => command(aapt, ['dump', 'xmltree', apk, '--file', file]);
  checkPackage(command(aapt, ['dump', 'badging', apk]), xml('AndroidManifest.xml'), xml('res/xml/shortcuts.xml'), config);
  assert.deepEqual(execFileSync('unzip', ['-p', apk, 'assets/workspace.js']), fs.readFileSync(path.join(src, 'assets/workspace.js')));
  console.log('Unsigned offline package verified at ' + apk);
}

module.exports = { settings, checkPackage };
if (require.main === module) run();
