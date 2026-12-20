// What extensions.gnome.org checks in an upload (https://gjs.guide/extensions/review-guidelines/): the metadata, the licence, the
// contents of the zip that pack.sh makes, and what disable() leaves behind on the extension and on the Shell's own actors.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {harness, test, ok, eq, filesIn, defer, ext, inst, enable, disable, fresh, sleep, UUID, skip} from './lib.js';

const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);

async function spawn(argv, env = {}) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE});
    for (const [key, value] of Object.entries(env))
        launcher.setenv(key, value, true);
    const process = launcher.spawnv(argv);
    const output = await new Promise((resolve, reject) => process.communicate_utf8_async(null, null, (p, res) => {
        try {
            resolve(p.communicate_utf8_finish(res)[1]);
        } catch (e) {
            reject(e);
        }
    }));
    return [process.get_successful(), output];
}

async function execute(argv, env = {}) {
    const [success, output] = await spawn(argv, env);
    ok(success, `${argv.join(' ')}: ${output}`);
    return output;
}

// pack.sh's zip, installed into a data directory of its own: what a user gets from the website.
async function installedPackage() {
    if (!GLib.find_program_in_path('gnome-extensions'))
        skip('no gnome-extensions tool');
    const tmp = GLib.dir_make_tmp('onebar-pack-XXXXXX');
    defer(() => execute(['rm', '-rf', tmp]));
    await execute(['bash', `${ext().path}/pack.sh`, tmp]);
    await execute(['gnome-extensions', 'install', '--force', `${tmp}/${UUID}.shell-extension.zip`],
        // (It unpacks into the cache directory and renames from there: that fails across file systems.)
        {XDG_DATA_HOME: `${tmp}/data`, XDG_CACHE_HOME: `${tmp}/cache`});
    return Gio.File.new_for_path(`${tmp}/data/gnome-shell/extensions/${UUID}`);
}

export const run = harness(async () => {
    await test('metadata.json: a namespace of ours, the repository as url, no key the website sets or does not know', () => {
        const metadata = JSON.parse(read(`${ext().path}/metadata.json`));
        eq(metadata.uuid, 'one-bar@shawnbale.github.io');
        eq(metadata.name, 'one-bar');
        eq(metadata.url, 'https://github.com/shawnbale/one-bar');
        eq(Object.keys(metadata).sort(), ['description', 'name', 'settings-schema', 'shell-version', 'url', 'uuid', 'version-name']);
        ok(/^(?!^[. ]+$)[a-zA-Z0-9 .]{1,16}$/.test(metadata['version-name']), 'version-name is one the website takes');
    });

    await test('the documentation writes the name as one-bar', () => {
        const root = Gio.File.new_for_path(ext().path), docs = filesIn(root.get_child('docs')).map(file => `docs/${file}`);
        ok(docs.length >= 4, `the pages in docs/: ${docs}`);
        for (const file of ['README.md', 'SPEC.md', ...docs]) {
            const wrong = read(`${ext().path}/${file}`).split('\n').filter(line => line.includes('One Bar'));
            eq(wrong, [], `${file}: lines with another spelling`);
        }
    });

    await test('pack.sh fails, and says so, when a file it lists is missing', async () => {
        const tmp = GLib.dir_make_tmp('onebar-nopack-XXXXXX');
        defer(() => execute(['rm', '-rf', tmp]));
        const files = 'pack.sh metadata.json extension.js stylesheet.css LICENSE picker schemas';
        await execute(['bash', '-c', `mkdir "$2/tree" && cd "$1" && cp -r ${files} "$2/tree"`, 'copy', ext().path, tmp]);
        const [success, output] = await spawn(['bash', `${tmp}/tree/pack.sh`, `${tmp}/out`]);
        ok(!success, 'pack.sh fails without the shell directory');
        ok(output.includes('shell'), `it names the file: ${output}`);
        ok(!GLib.file_test(`${tmp}/out/${UUID}.shell-extension.zip`, GLib.FileTest.EXISTS), 'it builds no zip');
    });

    await test('the package holds the licence and the code, and nothing that is not needed to run', async () => {
        const dir = await installedPackage(), files = filesIn(dir);
        for (const needed of ['LICENSE', 'extension.js', 'metadata.json', 'stylesheet.css', 'shell/bar.js', 'picker/color-picker.js',
            'schemas/org.gnome.shell.extensions.one-bar.gschema.xml'])
            ok(files.includes(needed), `${needed} is in the package: ${files}`);
        const extra = files.filter(f => !/\.js$|^(LICENSE|metadata\.json|stylesheet\.css|schemas\/(org\.gnome\.shell\.extensions\.one-bar\.gschema\.xml|gschemas\.compiled))$/.test(f) ||
            /^tests\/|\.test\.js$/.test(f));
        eq(extra, [], 'files that do not belong in it');
    });

    await test('pack.sh works from any directory, into a path with spaces or one that does not exist yet, and without .git', async () => {
        if (!GLib.find_program_in_path('gnome-extensions') || !GLib.find_program_in_path('unzip'))
            skip('no gnome-extensions or unzip tool');
        const tmp = GLib.dir_make_tmp('onebar-pack-XXXXXX');
        defer(() => execute(['rm', '-rf', tmp]));
        const names = async zip => (await execute(['unzip', '-Z1', zip])).split('\n').filter(Boolean).sort();
        const zip = `${UUID}.shell-extension.zip`;
        // A copy of the sources only: no .git, no worktree directories (what a release tarball holds).
        const copy = `${tmp}/copy`;
        await execute(['mkdir', copy]);
        await execute(['bash', '-c', 'tar -C "$1" --exclude=.git --exclude=.claude -cf - . | tar -C "$2" -xf -', 'x', ext().path, copy]);
        ok(!GLib.file_test(`${copy}/.git`, GLib.FileTest.EXISTS), 'the copy has no .git');
        const out = `${tmp}/with space/not yet/there`;
        await execute(['bash', '-c', 'cd / && bash "$1/pack.sh" "$2"', 'x', copy, out]);
        const reference = await names(`${out}/${zip}`);
        ok(reference.includes('LICENSE') && reference.includes('shell/actors.js') && reference.includes('picker/color-picker.js'), `${reference}`);
        // The same from the repository itself, with a relative output directory.
        await execute(['bash', '-c', 'cd "$1" && bash ./pack.sh ../rel-out', 'x', copy]);
        eq(await names(`${tmp}/rel-out/${zip}`), reference, 'same contents from the repository with a relative directory');
        // A relative directory is relative to where it is run, not to the repository.
        await execute(['bash', '-c', 'cd "$1" && bash copy/pack.sh other/out', 'x', tmp]);
        eq(await names(`${tmp}/other/out/${zip}`), reference, 'same contents with a relative directory from elsewhere');
    });

    await test('every file a packaged script imports or runs is in the package', async () => {
        const dir = await installedPackage(), files = filesIn(dir);
        for (const file of files.filter(f => f.endsWith('.js'))) {
            const code = read(dir.get_child(file).get_path()), here = file.includes('/') ? file.replace(/[^/]*$/, '') : '';
            for (const [, target] of code.matchAll(/from '(\.[^']+)'/g)) {
                const path = dir.resolve_relative_path(`${here}${target}`);
                ok(path.query_exists(null), `${file} imports ${target}`);
            }
            for (const [, target] of code.matchAll(/\$\{[\w.]*path\}\/([\w/-]+\.js)/g))
                ok(files.includes(target), `${file} runs ${target}`);
        }
        ok(files.some(f => f.endsWith('color-picker.js')), 'the color picker is there');
    });

    await test('every packaged script names its licence, and the standalone one starts as the guidelines ask', async () => {
        const dir = await installedPackage();
        for (const file of filesIn(dir).filter(f => f.endsWith('.js'))) {
            const lines = read(dir.get_child(file).get_path()).split('\n');
            ok(lines.slice(0, 3).some(l => l === '// SPDX-License-Identifier: GPL-3.0-or-later'), `${file} has an SPDX line`);
            ok(lines.every(l => l.length <= 120), `${file} has no line over 120 characters`);
            if (file.endsWith('color-picker.js'))
                eq(lines[0], '#!@GJS@ -m');
        }
    });

    await test('disable() keeps no object, function or timer id on the extension (the bar, the dash, the settings, ...)', async () => {
        for (const position of ['left', 'bottom']) {
            await fresh({position, 'auto-hide': true});
            await sleep(300);   // the auto-hide timer is armed
            const extension = inst();
            await disable();
            const kept = Object.keys(extension).filter(k => k !== 'metadata' &&
                (extension[k] !== null && ['object', 'function'].includes(typeof extension[k]) || /timer|source/i.test(k) && extension[k]));
            eq(kept, [], `kept after disable() at ${position}`);
        }
    });

    await test('disable() leaves no property of ours on the Shell\'s own actors', async () => {
        await fresh({position: 'left', 'text-color': '#ff0000'});
        await sleep(300);
        const {statusArea} = Main.panel;
        const marked = () => [...Object.values(statusArea).map(a => a?.get_first_child?.()),
            ...statusArea.activities.get_first_child().get_children().map(a => a?._dot)]
            .filter(a => a && Object.keys(a).some(k => k.startsWith('_oneBar'))).length;
        ok(marked() > 0, 'the bar marks some while it is enabled');
        await disable();
        eq(marked(), 0, 'marked after disable()');
        await enable();
    });
});
