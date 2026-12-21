// Makes site/shared/engine.js: src/notes.js, store.js and api.js joined for the browser.
// The demo on GitHub Pages runs the real data code with it, on a pretend disk that lives in the
// browser tab, with made-up meetings already written up. Don't edit the copy; run "npm run build".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = ['notes', 'store', 'api'];

// The few Node calls that src/store.js makes, done in memory.
const SHIMS = `var disk = new Map();
var nodeFs = {
  mkdirSync: function () {},
  writeFileSync: function (f, data) { disk.set(f, data); },
  renameSync: function (a, b) { disk.set(b, disk.get(a)); disk.delete(a); },
  readFileSync: function (f) { if (!disk.has(f)) { var e = new Error('missing'); e.code = 'ENOENT'; throw e; } return disk.get(f); },
  rmSync: function (f) { disk.delete(f); },
};
var nodePath = {
  join: function () { return Array.prototype.slice.call(arguments).join('/'); },
  basename: function (p) { return String(p).split(/[\\\\/]/).pop(); },
  extname: function (p) { var b = nodePath.basename(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
};
var nodeCrypto = {
  randomBytes: function (n) {
    var a = crypto.getRandomValues(new Uint8Array(n));
    return { toString: function (enc) {
      if (enc === 'hex') return Array.from(a, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
      return btoa(String.fromCharCode.apply(null, a)).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    } };
  },
};
var process = { pid: 1 };`;

export function browserEngine() {
  const parts = MODULES.map((name) => {
    let src = fs.readFileSync(path.join(root, 'src', `${name}.js`), 'utf8');
    const names = [...src.matchAll(/^export (?:const|async function|function|class) (\w+)/gm)].map((m) => m[1]);
    src = src
      .replace(/^import (\w+) from 'node:(\w+)';$/gm, (_, v, mod) => `const ${v} = node${mod[0].toUpperCase()}${mod.slice(1)};`)
      .replace(/^import \{([^}]+)\} from '\.\/(\w+)\.js';$/gm, (_, list, mod) => `const {${list}} = mods.${mod};`)
      .replace(/^export \{[^}]*\};$/gm, '')
      .replace(/^export /gm, '');
    if (/^\s*(import|export)\b/m.test(src)) throw new Error(`src/${name}.js has an import or export that this build can't join.`);
    return `mods.${name} = (function () {\n${src}\nreturn { ${names.join(', ')} };\n})();`;
  });
  return `// Made from src/ by scripts/build-engine.mjs. Don't edit this copy; run "npm run build".\n(function () {\n'use strict';\n${SHIMS}\nvar mods = {};\n${parts.join('\n')}\nwindow.InkhornEngine = { Store: mods.store.Store, InputError: mods.store.InputError, handle: mods.api.handle, appState: mods.api.appState, notes: mods.notes, disk: disk };\n})();\n`;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(path.join(root, 'site/shared'), { recursive: true });
  fs.writeFileSync(path.join(root, 'site/shared/engine.js'), browserEngine());
  console.log('site/shared/engine.js');
}
