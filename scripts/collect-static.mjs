// Collects the static files (JS/CSS) of every built frontend CX into
// public/<cx>/ so that one Fastly service can serve them, and writes for each
// CX a consumer zip, consumer/<cx>.zip, that holds only the
// .client-extension-config.json (baseURL pointing at Fastly) and
// WEB-INF/liferay-plugin-package.properties. Deploying the
// zip to DXP registers the CX; the browser loads its files from Fastly.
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
const consumerDir = path.join(rootDir, 'consumer');
const publicDir = path.join(rootDir, 'public');

for (const dir of [consumerDir, publicDir]) {
	fs.rmSync(dir, {force: true, recursive: true});
	fs.mkdirSync(dir, {recursive: true});
}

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

	for (const cet of Object.values(config)) {
		cet.baseURL = `${baseURL}/${cxName}`;
		cet.typeSettings = cet.typeSettings.map((setting) =>
			setting.replace(/[^\s=,]+\.[0-9a-f]{40}\.[a-z0-9]+/g, unhash)
		);

		delete cet.buildTimestamp;
	}

	fs.writeFileSync(path.join(tmpDir, configFile), JSON.stringify(config, null, '\t') + '\n');

	// DXP needs WEB-INF/liferay-plugin-package.properties to deploy the zip.
	// Drop the frontend line: the consumer zip has no static/ folder.

	const pluginPackageFile = path.join(tmpDir, 'WEB-INF', 'liferay-plugin-package.properties');

	fs.writeFileSync(
		pluginPackageFile,
		fs
			.readFileSync(pluginPackageFile, 'utf8')
			.split('\n')
			.filter((line) => !line.startsWith('Liferay-Client-Extension-Frontend='))
			.join('\n')
	);

	execFileSync('zip', ['-q', path.join(consumerDir, `${cxName}.zip`), configFile, 'WEB-INF/liferay-plugin-package.properties'], {cwd: tmpDir});

	fs.rmSync(tmpDir, {force: true, recursive: true});

	index.push({cxName, files});

	console.log(`${cxName}: ${files.join(', ')}`);
}

const links = index
	.map(
		({cxName, files}) =>
			`<li><b>${cxName}</b>: ` +
			files
				.map((file) => `<a href="${cxName}/${file}">${file}</a>`)
				.join(', ') +
			'</li>'
	)
	.join('\n');

fs.writeFileSync(
	path.join(publicDir, 'index.html'),
	`<!doctype html><meta charset="utf-8"><title>Shared client extensions</title>\n<h1>Shared client extensions</h1>\n<ul>\n${links}\n</ul>\n`
);
