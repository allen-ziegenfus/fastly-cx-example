// Collects the static files of every built frontend CX into public/<cx>/ so
// that one Fastly service can serve them, and writes for each CX a consumer
// definition whose baseURL points at the Fastly service:
//
// - <cx>.zip: only the .client-extension-config.json. Deploy it to DXP (deploy
//   folder or CX upload) to register the CX without its files.
// - client-extension.yaml: for a consumer workspace (no assemble block).
// - <cx>.client-extension-config.json: the same definition, unzipped.
//
// Usage: node scripts/collect-static.mjs <public base URL>
//
// File names keep no content hash: consumers reference stable names, and
// publish-content purges the Fastly cache on every publish.

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const baseURL = (process.argv[2] || process.env.CDN_BASE_URL || '').replace(/\/$/, '');

if (!baseURL) {
	console.error('Usage: node scripts/collect-static.mjs <public base URL>');
	process.exit(2);
}

const rootDir = path.resolve(import.meta.dirname, '..');
const publicDir = path.join(rootDir, 'public');

fs.rmSync(publicDir, {force: true, recursive: true});
fs.mkdirSync(publicDir, {recursive: true});

const hashPattern = /\.[0-9a-f]{40}(\.[a-z0-9]+)$/;

const unhash = (fileName) => fileName.replace(hashPattern, '$1');

const zips = fs
	.readdirSync(path.join(rootDir, 'client-extensions'))
	.map((name) => path.join(rootDir, 'client-extensions', name, 'dist', `${name}.zip`))
	.filter((zip) => fs.existsSync(zip));

if (!zips.length) {
	console.error('No CX zips found. Run ./gradlew build first.');
	process.exit(1);
}

const index = [];

for (const zip of zips) {
	const cxName = path.basename(zip, '.zip');
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `${cxName}-`));

	execFileSync('unzip', ['-q', zip, '-d', tmpDir]);

	const staticDir = path.join(tmpDir, 'static');

	if (!fs.existsSync(staticDir)) {
		console.warn(`Skipping ${cxName}: no static/ folder (not a frontend CX)`);

		continue;
	}

	const cxPublicDir = path.join(publicDir, cxName);

	fs.mkdirSync(cxPublicDir, {recursive: true});

	const files = [];

	for (const entry of fs.readdirSync(staticDir, {recursive: true, withFileTypes: true})) {
		if (!entry.isFile()) {
			continue;
		}

		const relativePath = path.relative(staticDir, path.join(entry.parentPath, entry.name));
		const target = path.join(cxPublicDir, path.dirname(relativePath), unhash(entry.name));

		fs.mkdirSync(path.dirname(target), {recursive: true});
		fs.copyFileSync(path.join(entry.parentPath, entry.name), target);

		files.push(path.relative(cxPublicDir, target));
	}

	const configFile = fs.readdirSync(tmpDir).find((name) => name.endsWith('.client-extension-config.json'));
	const config = JSON.parse(fs.readFileSync(path.join(tmpDir, configFile), 'utf8'));

	const cxBaseURL = `${baseURL}/${cxName}`;
	const yaml = [];

	for (const [pid, cet] of Object.entries(config)) {
		const id = pid.split('~')[1];

		cet.baseURL = cxBaseURL;
		cet.typeSettings = cet.typeSettings.map((setting) =>
			setting.replace(/[^\s=,]+\.[0-9a-f]{40}\.[a-z0-9]+/g, unhash)
		);

		delete cet.buildTimestamp;

		yaml.push(`${id}:`, `    baseURL: ${cxBaseURL}`, `    name: ${cet.name}`, `    type: ${cet.type}`);

		const lists = {};

		for (const setting of cet.typeSettings) {
			const [key, ...rest] = setting.split('=');

			(lists[key] ||= []).push(...rest.join('=').split('\n'));
		}

		for (const key of Object.keys(lists).sort()) {
			const values = lists[key];

			if (['cssURLs', 'urls'].includes(key) || values.length > 1) {
				yaml.push(`    ${key}:`, ...values.map((value) => `        - ${value}`));
			}
			else {
				yaml.push(`    ${key}: ${values[0]}`);
			}
		}
	}

	fs.writeFileSync(
		path.join(cxPublicDir, `${cxName}.client-extension-config.json`),
		JSON.stringify(config, null, '\t') + '\n'
	);
	fs.writeFileSync(path.join(cxPublicDir, 'client-extension.yaml'), yaml.join('\n') + '\n');

	execFileSync('zip', ['-j', '-q', path.join(cxPublicDir, `${cxName}.zip`), path.join(cxPublicDir, `${cxName}.client-extension-config.json`)]);

	fs.rmSync(tmpDir, {force: true, recursive: true});

	index.push({cxName, files});

	console.log(`${cxName}: ${files.join(', ')}`);
}

const links = index
	.map(
		({cxName, files}) =>
			`<li><b>${cxName}</b>: ` +
			[`${cxName}.zip`, ...files, 'client-extension.yaml', `${cxName}.client-extension-config.json`]
				.map((file) => `<a href="${cxName}/${file}">${file}</a>`)
				.join(', ') +
			'</li>'
	)
	.join('\n');

fs.writeFileSync(
	path.join(publicDir, 'index.html'),
	`<!doctype html><meta charset="utf-8"><title>Shared client extensions</title>\n<h1>Shared client extensions</h1>\n<ul>\n${links}\n</ul>\n`
);
