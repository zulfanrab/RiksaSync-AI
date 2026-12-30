import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { transform as lightningTransform } from 'lightningcss';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const LEGACY_BROWSER_TARGETS = {
  chrome: 87 << 16,
  edge: 88 << 16,
  firefox: 78 << 16,
  safari: 14 << 16,
};

const EARLY_CHROME_TW_VAR_FALLBACK =
  '@supports not (content-visibility:auto){*,:before,:after,::backdrop{--tw-border-style:solid;--tw-translate-x:0;--tw-translate-y:0;--tw-scale-x:1;--tw-scale-y:1;--tw-shadow:0 0 #0000;--tw-inset-shadow:0 0 #0000;--tw-ring-shadow:0 0 #0000;--tw-inset-ring-shadow:0 0 #0000;--tw-ring-offset-shadow:0 0 #0000;--tw-gradient-from:#0000;--tw-gradient-via:#0000;--tw-gradient-to:#0000;--tw-gradient-from-position:0%;--tw-gradient-via-position:50%;--tw-gradient-to-position:100%}}';

/**
 * Unwraps `@layer ... { ... }` blocks and removes `@layer ...;` statements while
 * preserving rule declaration order so browsers lacking CSS Cascade Layers
 * (Chromium/Edge < 99, Firefox < 97) still apply all Tailwind styles.
 */
function unwrapAtLayers(input: string): string {
  let out = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      out += input.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = skipQuotedString(input, i);
      out += input.slice(i, end);
      i = end;
      continue;
    }

    if (
      input.startsWith('@layer', i) &&
      (i === 0 || /[\s{};]/.test(input[i - 1])) &&
      /[\s{;]/.test(input[i + 6] ?? '')
    ) {
      const { headerEnd, kind, bodyStart, bodyEnd } = scanAtRule(input, i);
      if (kind === 'statement') {
        i = headerEnd;
        continue;
      }
      if (kind === 'block') {
        out += unwrapAtLayers(input.slice(bodyStart, bodyEnd));
        i = bodyEnd + 1;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

function skipQuotedString(css: string, start: number): number {
  const quote = css[start];
  let i = start + 1;
  while (i < css.length) {
    if (css[i] === '\\') {
      i += 2;
      continue;
    }
    if (css[i] === quote) return i + 1;
    i++;
  }
  return css.length;
}

function stripCssComments(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '\\') {
      out += css.slice(i, i + 2);
      i += 2;
    } else if (ch === '"' || ch === "'") {
      const end = skipQuotedString(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      i = close === -1 ? css.length : close + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function splitLeadingImports(css: string): { leadingImports: string; rest: string } {
  let i = 0;
  while (i < css.length) {
    while (i < css.length && /\s/.test(css[i])) i++;
    if (!css.startsWith('@import', i) || !/[\s"'u]/.test(css[i + 7] ?? '')) {
      break;
    }
    const { headerEnd, kind } = scanAtRule(css, i);
    if (kind !== 'statement') break;
    i = headerEnd;
  }
  return { leadingImports: css.slice(0, i), rest: css.slice(i) };
}

function findMatchingBrace(css: string, openBrace: number): number {
  let depth = 0;
  for (let i = openBrace; i < css.length; i++) {
    const ch = css[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '"' || ch === "'") {
      i = skipQuotedString(css, i) - 1;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}' && --depth === 0) {
      return i;
    }
  }
  return css.length - 1;
}

function scanAtRule(
  css: string,
  start: number,
):
  | { kind: 'statement'; headerEnd: number; bodyStart: 0; bodyEnd: 0 }
  | { kind: 'block'; headerEnd: number; bodyStart: number; bodyEnd: number }
  | { kind: 'eof'; headerEnd: number; bodyStart: 0; bodyEnd: 0 } {
  for (let i = start; i < css.length; i++) {
    const ch = css[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '"' || ch === "'") {
      i = skipQuotedString(css, i) - 1;
    } else if (ch === ';') {
      return { kind: 'statement', headerEnd: i + 1, bodyStart: 0, bodyEnd: 0 };
    } else if (ch === '{') {
      const closeBrace = findMatchingBrace(css, i);
      return { kind: 'block', headerEnd: i + 1, bodyStart: i + 1, bodyEnd: closeBrace };
    }
  }
  return { kind: 'eof', headerEnd: css.length, bodyStart: 0, bodyEnd: 0 };
}

function buildTransformFallbackDeclaration(body: string): string | null {
  const hasVarTranslate = /translate\s*:\s*var\(--tw-translate-x\)/.test(body);
  const hasVarScale = /scale\s*:\s*var\(--tw-scale-x\)/.test(body);
  if (hasVarTranslate || hasVarScale) {
    return 'transform:translate(var(--tw-translate-x,0),var(--tw-translate-y,0)) scale(var(--tw-scale-x,1),var(--tw-scale-y,1))';
  }
  const literalScale = body.match(/(?:^|;)\s*scale\s*:\s*([^;}]+)/);
  if (literalScale) {
    return `transform:scale(${literalScale[1].trim()})`;
  }
  const literalRotate = body.match(/(?:^|;)\s*rotate\s*:\s*([^;}]+)/);
  if (literalRotate) {
    return `transform:rotate(${literalRotate[1].trim()})`;
  }
  return null;
}

/**
 * Generates `transform:` fallbacks wrapped in `@supports not (translate:0)` for
 * individual CSS transform utilities (`translate:`, `scale:`, `rotate:`) needed
 * on Chromium/Edge 87-103 and Safari 14.0.
 */
function collectTransformFallbacks(css: string): string {
  const out: string[] = [];
  let ruleStart = 0;
  let parenDepth = 0;
  let i = 0;

  while (i < css.length) {
    const ch = css[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipQuotedString(css, i);
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i++;
      continue;
    }
    if (parenDepth === 0 && ch === ';') {
      ruleStart = i + 1;
      i++;
      continue;
    }
    if (parenDepth === 0 && ch === '{') {
      const prelude = css.slice(ruleStart, i).trim();
      const close = findMatchingBrace(css, i);
      const body = css.slice(i + 1, close);

      if (prelude) {
        if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
          const nested = collectTransformFallbacks(body);
          if (nested) out.push(`${prelude}{${nested}}`);
        } else if (!prelude.startsWith('@')) {
          const decl = buildTransformFallbackDeclaration(body);
          if (decl) out.push(`${prelude}{${decl}}`);
        }
      }

      i = close + 1;
      ruleStart = i;
      continue;
    }
    i++;
  }

  return out.join('');
}

function transformCssForLegacyBrowsers(rawCss: string, fileName: string): string {
  // 1. Strip comments cleanly and unwrap @layer for Chrome/Edge < 99 and Firefox < 97
  let css = unwrapAtLayers(stripCssComments(rawCss));

  // 2. Remove `in oklab` / `in oklch` interpolation modifiers on gradients (unsupported in Chrome/Edge < 111)
  css = css.replace(/(--tw-gradient-position:[^;}]*?)\s+in\s+(?:oklab|oklch)\b/g, '$1');

  // 3. Preserve leading @import statements (including URLs containing ';') before seeding --tw-* vars
  const { leadingImports, rest: bodyCss } = splitLeadingImports(css);
  const transformFallbacks = collectTransformFallbacks(bodyCss);
  const fallbackBlock = transformFallbacks
    ? `@supports not (translate:0){${transformFallbacks}}`
    : '';

  const assembled = `${leadingImports}${EARLY_CHROME_TW_VAR_FALLBACK}${bodyCss}${fallbackBlock}`;

  // 4. Downlevel oklch() colors to hex/sRGB (+ progressive P3/Lab in @supports),
  //    logical properties, :is() prefixes, and -webkit-backdrop-filter via LightningCSS.
  const result = lightningTransform({
    filename: fileName,
    code: Buffer.from(assembled),
    minify: true,
    targets: LEGACY_BROWSER_TARGETS,
  });

  return Buffer.from(result.code).toString('utf8');
}

function legacyBrowserCssCompatPlugin(): Plugin {
  return {
    name: 'legacy-browser-css-compat',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type === 'asset' && fileName.endsWith('.css')) {
          const raw =
            typeof chunk.source === 'string'
              ? chunk.source
              : Buffer.from(chunk.source).toString('utf8');
          chunk.source = transformCssForLegacyBrowsers(raw, fileName);
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const versionMeta = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'public/version.json'), 'utf8'),
  );
  const convertApiSecret =
    process.env.VITE_CONVERTAPI_SECRET ||
    process.env.CONVERTAPI_SECRET ||
    env.VITE_CONVERTAPI_SECRET ||
    env.CONVERTAPI_SECRET ||
    '';

  return {
    plugins: [react(), tailwindcss(), legacyBrowserCssCompatPlugin()],
    worker: {
      format: 'es',
    },
    optimizeDeps: {
      exclude: ['onnxruntime-web'],
    },
    build: {
      target: ['es2020', 'chrome87', 'edge88', 'firefox78', 'safari14'],
      cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('canvg')) {
              return 'vendor-pdf';
            }
            if (id.includes('docxtemplater') || id.includes('pizzip') || id.includes('file-saver')) {
              return 'vendor-docx';
            }
            if (id.includes('xlsx')) {
              return 'vendor-xlsx';
            }
            if (id.includes('@supabase')) {
              return 'vendor-supabase';
            }
            if (id.includes('motion') || id.includes('framer-motion') || id.includes('lucide-react')) {
              return 'vendor-ui';
            }
            return undefined;
          },
        },
      },
    },
    define: {
      __APP_VERSION_META__: JSON.stringify(versionMeta),
      'import.meta.env.VITE_CONVERTAPI_SECRET': JSON.stringify(convertApiSecret),
      'import.meta.env.CONVERTAPI_SECRET': JSON.stringify(convertApiSecret),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
