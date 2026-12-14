#!/usr/bin/env node
// Dev helper: create a meeting through the adapter and print join links for this client and for
// html5, side by side (Gate 1). Reads BBB_SECRET from ~/.bbb-conformance.env and never prints it.
//
//   node scripts/dev-join.mjs [--base http://localhost:3100] [--meeting meet-dev] [--name Alice]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const env = Object.fromEntries(
  fs
    .readFileSync(`${os.homedir()}/.bbb-conformance.env`, 'utf8')
    .split('\n')
    .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]),
);
const secret = process.env.BBB_SECRET ?? env.BBB_SECRET;
if (!secret) throw new Error('BBB_SECRET is not set');
const base = (args.base ?? 'http://localhost:3100').replace(/\/+$/, '');
const api = `${base}/bigbluebutton/api`;
const meetingID = args.meeting ?? 'meet-dev';

const sign = (call, query) => crypto.createHash('sha256').update(call + query + secret).digest('hex');
const url = (call, params) => {
  const q = new URLSearchParams(params).toString();
  return `${api}/${call}?${q}&checksum=${sign(call, q)}`;
};

const create = await fetch(url('create', { meetingID, name: args.title ?? 'Meet dev room', record: 'false' }));
const xml = await create.text();
const code = xml.match(/<returncode>(\w+)<\/returncode>/)?.[1];
console.log(`create ${meetingID}: ${code}${code === 'SUCCESS' ? '' : ` ${xml.match(/<message>(.*?)<\/message>/)?.[1] ?? ''}`}`);

const join = (fullName, role, client) =>
  url('join', { meetingID, fullName, role, ...(client ? { client } : {}) });
console.log(`\nmeet  (moderator): ${join(args.name ?? 'Alice (meet)', 'MODERATOR', 'meet')}`);
console.log(`meet  (viewer):    ${join('Carol (meet)', 'VIEWER', 'meet')}`);
console.log(`html5 (viewer):    ${join('Bob (html5)', 'VIEWER')}`);
