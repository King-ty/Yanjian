#!/usr/bin/env node
// Local debug HAP signer using the official OpenHarmony SDK debug CA (OpenHarmony.p12)
// and a locally generated app keypair stored OUTSIDE the repository.
// Never prints key material or generated passwords.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const SDK = process.env.DEVECO_SDK_HOME || '/Applications/DevEco-Studio.app/Contents/sdk';
const LIB = path.join(SDK, 'default/openharmony/toolchains/lib');
const SIGN_JAR = path.join(LIB, 'hap-sign-tool.jar');
const OH_P12 = path.join(LIB, 'OpenHarmony.p12');
const OH_PROFILE_PEM = path.join(LIB, 'OpenHarmonyProfileDebug.pem');
const OH_PUBLIC_STORE_PASS = '123456'; // Published default password of SDK debug OpenHarmony.p12.

const PWD_FLAGS = new Set(['-keyPwd', '-keystorePwd', '-issuerKeyPwd', '-issuerKeystorePwd', '-storePassword', '-keyPassword']);
function run(cmd, args) {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    const masked = args.map((a, i) => (i > 0 && PWD_FLAGS.has(args[i - 1]) ? '***' : a));
    const detail = err && err.stderr ? String(err.stderr).slice(-600) : '';
    throw new Error(cmd + ' failed: ' + detail);
  }
}

function ensureMaterial(workDir, caSubj) {
  fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
  const pwdFile = path.join(workDir, '.key-pwd');
  let pwd = '';
  if (fs.existsSync(pwdFile)) {
    pwd = fs.readFileSync(pwdFile, 'utf8').trim();
  } else {
    pwd = crypto.randomBytes(18).toString('base64url') + 'Aa1';
    fs.writeFileSync(pwdFile, pwd, { mode: 0o600 });
  }

  const keyAlias = 'yanjian-local-app';
  const p12 = path.join(workDir, 'yanjian-app-key.p12');
  const rootCer = path.join(workDir, 'oh-root.cer');
  const subCer = path.join(workDir, 'oh-subca.cer');
  const certChain = path.join(workDir, 'yanjian-app-cert-chain.cer');
  const leafCer = path.join(workDir, 'yanjian-app-leaf.cer');
  if (!fs.existsSync(p12)) {
    run('java', ['-jar', SIGN_JAR, 'generate-keypair', '-keyAlias', keyAlias, '-keyPwd', pwd, '-keyAlg', 'ECC', '-keySize', 'NIST-P-256', '-keystoreFile', p12, '-keystorePwd', pwd, '-pwdInputMode', '0']);
  }
  if (!fs.existsSync(rootCer)) {
    fs.writeFileSync(rootCer, run('keytool', ['-exportcert', '-rfc', '-alias', 'openharmony application root ca', '-keystore', OH_P12, '-storepass', OH_PUBLIC_STORE_PASS]));
  }
  if (!fs.existsSync(subCer)) {
    fs.writeFileSync(subCer, run('keytool', ['-exportcert', '-rfc', '-alias', 'openharmony application ca', '-keystore', OH_P12, '-storepass', OH_PUBLIC_STORE_PASS]));
  }
  if (!fs.existsSync(certChain)) {
    run('java', ['-jar', SIGN_JAR, 'generate-app-cert',
      '-keyAlias', keyAlias, '-keyPwd', pwd,
      '-issuer', caSubj, '-issuerKeyAlias', 'openharmony application ca', '-issuerKeyPwd', OH_PUBLIC_STORE_PASS,
      '-subject', 'C=CN,O=Yanjian,CN=Yanjian Local Debug',
      '-signAlg', 'SHA256withECDSA',
      '-keystoreFile', p12, '-keystorePwd', pwd,
      '-issuerKeystoreFile', OH_P12, '-issuerKeystorePwd', OH_PUBLIC_STORE_PASS,
      '-rootCaCertFile', rootCer, '-subCaCertFile', subCer,
      '-outForm', 'cert', '-outFile', leafCer,
      '-validity', '3650', '-pwdInputMode', '0']);
    // hap-sign-tool expects root -> subCA -> leaf chain order (matching OpenHarmonyProfileDebug.pem).
    const rootPem = fs.readFileSync(rootCer, 'utf8').trim();
    const subPem = fs.readFileSync(subCer, 'utf8').trim();
    const leafPem = fs.readFileSync(leafCer, 'utf8').trim();
    fs.writeFileSync(certChain, rootPem + '\n' + subPem + '\n' + leafPem + '\n');
  }
  return { pwd, keyAlias, p12, rootCer, subCer, certChain };
}

function firstPemBlock(text) {
  const m = text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/);
  if (!m) throw new Error('No PEM certificate block found');
  return m[0] + '\n';
}

export function signHarmonyHap(opts) {
  const unsignedHap = opts.unsignedHap;
  const outHap = opts.outHap || unsignedHap.replace(/-unsigned\.hap$/, '-signed.hap');
  const bundleName = opts.bundleName || 'app.yanjian.mobile';
  const udid = opts.udid || '';
  const caSubj = opts.caSubject || 'CN=OpenHarmony Application CA,OU=OpenHarmony Team,O=OpenHarmony,C=CN';
  const workDir = opts.workDir || path.join(os.homedir(), '.config/yanjian-signing/harmony');

  const mat = ensureMaterial(workDir, caSubj);
  const tpl = JSON.parse(fs.readFileSync(path.join(LIB, 'UnsgnedDebugProfileTemplate.json'), 'utf8'));
  tpl.uuid = crypto.randomUUID();
  tpl.validity = { 'not-before': Math.floor(Date.now() / 1000) - 3600, 'not-after': Math.floor(Date.now() / 1000) + 10 * 365 * 86400 };
  tpl.type = 'debug';
  tpl['bundle-info']['bundle-name'] = bundleName;
  tpl['bundle-info']['development-certificate'] = firstPemBlock(fs.readFileSync(path.join(workDir, 'yanjian-app-leaf.cer'), 'utf8'));
  tpl['debug-info'] = { 'device-ids': udid ? [udid] : [], 'device-id-type': 'udid' };
  tpl.acls = { 'allowed-acls': [] };
  tpl.permissions = { 'restricted-permissions': [] };

  const profileJson = path.join(workDir, `profile-${bundleName}.json`);
  const profileP7b = path.join(workDir, `profile-${bundleName}.p7b`);
  fs.writeFileSync(profileJson, JSON.stringify(tpl, null, 2), { mode: 0o600 });

  run('java', ['-jar', SIGN_JAR, 'sign-profile', '-mode', 'localSign', '-keyAlias', 'openharmony application profile debug', '-keyPwd', OH_PUBLIC_STORE_PASS, '-profileCertFile', OH_PROFILE_PEM, '-inFile', profileJson, '-signAlg', 'SHA256withECDSA', '-keystoreFile', OH_P12, '-keystorePwd', OH_PUBLIC_STORE_PASS, '-outFile', profileP7b, '-pwdInputMode', '0']);

  run('java', ['-jar', SIGN_JAR, 'sign-app', '-mode', 'localSign', '-keyAlias', mat.keyAlias, '-keyPwd', mat.pwd, '-appCertFile', mat.certChain, '-profileFile', profileP7b, '-profileSigned', '1', '-inFile', unsignedHap, '-signAlg', 'SHA256withECDSA', '-keystoreFile', mat.p12, '-keystorePwd', mat.pwd, '-outFile', outHap, '-compatibleVersion', '12', '-pwdInputMode', '0']);
  if (!fs.existsSync(outHap)) throw new Error('Signed HAP not produced');
  return outHap;
}

function main() {
  const args = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i += 2) {
    const k = args[i]; const v = args[i + 1];
    if (v === undefined) throw new Error('Missing value for ' + k);
    if (k === '--unsigned') opts.unsignedHap = v;
    else if (k === '--out') opts.outHap = v;
    else if (k === '--udid') opts.udid = v;
    else if (k === '--bundle') opts.bundleName = v;
    else if (k === '--ca-subject') opts.caSubject = v;
    else throw new Error('Unknown flag ' + k);
  }
  if (!opts.unsignedHap) throw new Error('Required --unsigned <path.hap>');
  const out = signHarmonyHap(opts);
  console.log('Signed HarmonyOS debug HAP:', out, 'bytes=', fs.statSync(out).size);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPathSafe(import.meta.url)) {
  try { main(); } catch (e) { console.error('sign-harmony-local failed:', e instanceof Error ? e.message : String(e)); process.exit(1); }
}

function fileURLToPathSafe(u) { return new URL(u).pathname; }
