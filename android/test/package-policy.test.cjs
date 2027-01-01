const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { settings, checkPackage } = require('./unsigned-package.cjs');

const source = fs.readFileSync(path.join(__dirname, '../app/build.gradle'), 'utf8');
const config = settings(source);
const app = 'com.studioxos.mobile.beta';
const badging = [
  "package: name='" + app + "' versionCode='" + config.code + "' versionName='" + config.name + "' compileSdkVersion='" + config.compile + "'",
  "minSdkVersion:'" + config.min + "'", "targetSdkVersion:'" + config.target + "'",
  "application-label:'Studio X OS'", "launchable-activity: name='" + app + ".StudioActivity'",
].join('\n');
const manifest = 'android:allowBackup(0x1)=false\nandroid:usesCleartextTraffic(0x2)=false\nandroid.app.shortcuts';
const shortcuts = ['SHOOT', 'TASKS', 'CHAT'].map(action =>
  'android:name(0x3)="com.studioxos.' + action + '"\nandroid:targetClass(0x4)="' + app + '.StudioActivity"\nandroid:targetPackage(0x5)="' + app + '"'
).join('\n');

test('offline packaging reads the checked-in Gradle settings and rejects ambiguous projects', () => {
  assert.equal(config.min, '30');
  assert.ok(Number(config.target) >= 36);
  for (const invalid of [
    source + '\nversionCode 4', source.replace('minSdk 30', 'minSdk 28'),
    source.replace(/applicationId .*/, "applicationId 'different.package'"),
    source.replace(/versionName .*/, 'versionName localConfig.version'),
    source.replace(/targetSdk .*/, 'targetSdk 100'),
  ]) assert.throws(() => settings(invalid));
});

test('packaged privacy defaults, SDKs, launcher and version must match the project', () => {
  assert.doesNotThrow(() => checkPackage(badging, manifest, shortcuts, config));
  for (const changed of [manifest.replace('false', 'true'), manifest.replace('usesCleartextTraffic', 'other'),
    manifest + '\nandroid:debuggable(0x7)=true', manifest + '\nandroid:testOnly(0x8)=true']) {
    assert.throws(() => checkPackage(badging, changed, shortcuts, config));
  }
  for (const term of ['StudioActivity', 'versionName', 'compileSdkVersion', 'minSdkVersion', 'targetSdkVersion']) {
    assert.throws(() => checkPackage(badging.replace(term, 'other'), manifest, shortcuts, config));
  }
});

test('each launcher shortcut keeps its intended action, beta package and activity', () => {
  for (const term of ['SHOOT', 'TASKS', 'CHAT', 'targetClass', 'targetPackage', 'StudioActivity']) {
    assert.throws(() => checkPackage(badging, manifest, shortcuts.replace(term, 'unknown'), config));
  }
});
