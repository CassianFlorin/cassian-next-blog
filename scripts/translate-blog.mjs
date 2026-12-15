#!/usr/bin/env node

/**
 * 博客文章正文自动翻译脚本 (DeepL Free API) - AST/语义感知保护版
 *
 * 特性：
 * 1. 严格使用 gray-matter 解析与序列化 Frontmatter，彻底避免 YAML 缩进格式错误。
 * 2. 占位保护代码块、数学公式、行内代码、自定义 JSX 标签（<Callout>, <StepProgress> 等）。
 * 3. 正文合成一篇送出。DeepL 只在同一条 text 内共享上下文，按空行拆开会让指代各自猜测。
 *    无中文段落仍只放占位符，原文不进入请求。单篇超过请求体积时按二级标题再切块。
 * 4. 标题、摘要、tldr 另一次请求，并把中文正文作为 context。context 不计费、不输出。
 * 5. 保护 MDX 中的 HTML 实体（&lt;, &gt;, &#123;, &#125;），防止被解析器误当作 JSX 表达式。
 * 6. 内容 Hash 缓存机制，翻译过的文章下次 0 字符消耗。
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BLOG_DIR = path.join(__dirname, '../data/blog');
const I18N_BLOG_ROOT = path.join(__dirname, '../data/blog-i18n');
const PUBLIC_DIR = path.join(__dirname, '../public');

const TARGET_LOCALES = {
  en: 'EN-US',
  de: 'DE',
  ja: 'JA',
};

const MAX_RETRIES = 5;
const COMMENT_BATCH_SIZE = 30;
const RETRY_SLEEP_MS = 150;
// DeepL 文本接口的请求体上限是 128 KiB。留出 JSON 与 context 的空间。
const TEXT_BUDGET_BYTES = 96 * 1024;
const CONTEXT_BUDGET_BYTES = 32 * 1024;

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// 参数解析
const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const isForce = args.includes('--force');

function getArgValue(flag) {
  const index = args.indexOf(flag);
  return index !== -1 && args[index + 1] ? args[index + 1] : null;
}

function parseTargetLocales(raw) {
  if (!raw || raw === 'all') return Object.keys(TARGET_LOCALES);
  const items = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of items) {
    if (!(item in TARGET_LOCALES)) {
      console.error(
        `❌ 错误: 不支持的语言 "${item}"，可选值为: ${Object.keys(TARGET_LOCALES).join(', ')}, all`,
      );
      process.exit(1);
    }
  }
  return [...new Set(items)];
}

const selectedLocales = parseTargetLocales(getArgValue('--locale'));
const targetSlug = getArgValue('--slug');
const limitArg = getArgValue('--limit');
const limitCount = limitArg ? parseInt(limitArg, 10) : Infinity;

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
使用方式:
  node scripts/translate-blog.mjs [options]

环境变量:
  DEEPL_AUTH_KEY 或 DEEPL_API_KEY   DeepL API 密钥（以 :fx 结尾为免费版）

选项:
  --locale <list>  目标语言（en, de, ja, 逗号分隔，或 all；默认 all）
  --dry-run        仅检查并输出待翻译文章与预估字符数，不调用 API
  --slug <slug>    仅翻译指定的一篇文章
  --limit <n>      单次每种语言最多翻译 n 篇文章
  --force          强制重新翻译（忽略 Hash 缓存）
  --help, -h       显示此帮助信息
`);
  process.exit(0);
}

const authKey = process.env.DEEPL_AUTH_KEY || process.env.DEEPL_API_KEY;

function requireAuthKey() {
  if (authKey || isDryRun) return;
  console.error(`
❌ 错误: 未找到 DeepL API 密钥。
请通过环境变量提供密钥：
  export DEEPL_AUTH_KEY="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx:fx"
  node scripts/translate-blog.mjs

如果你想仅预览待翻译文章，可以运行：
  node scripts/translate-blog.mjs --dry-run
`);
  process.exit(1);
}

function getDeepLEndpoint(key = '') {
  return key.trim().endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://api.deepl.com/v2/translate';
}

function getUsageEndpoint(key = '') {
  return key.trim().endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/usage'
    : 'https://api.deepl.com/v2/usage';
}

function sha256(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function byteLength(text) {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * 占位符按插入顺序编号。还原时从外向内替换，避免外层原文里再出现内层编号。
 */
export function createPlaceholderStore() {
  const placeholders = new Map();
  let counter = 0;

  function store(text) {
    const id = counter++;
    const key = `___KEEP_${id}___`;
    placeholders.set(key, text);
    return `<keep id="k${id}">${key}</keep>`;
  }

  return { placeholders, store };
}

/**
 * 扫描并替换 JSX 组件标签（<Callout ...>, </Callout>, <ErrorDisplay ... /> 等），
 * 正确跳过引号字符串与 {...} 表达式内的 '>'，避免属性值中出现 '>' 时提前截断。
 */
function protectJsxComponentTags(text, store) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('<', i);
    if (start === -1) {
      out += text.slice(i);
      break;
    }
    const rest = text.slice(start);
    const openMatch = rest.match(/^<\/?([A-Z][a-zA-Z0-9]*)(?=[\s/>])/);
    if (!openMatch) {
      out += text.slice(i, start + 1);
      i = start + 1;
      continue;
    }

    let cursor = start + openMatch[0].length;
    let quote = null;
    let braceDepth = 0;
    let closedAt = -1;

    while (cursor < text.length) {
      const ch = text[cursor];
      if (quote) {
        if (ch === '\\' && cursor + 1 < text.length) {
          cursor += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        braceDepth++;
      } else if (ch === '}') {
        if (braceDepth > 0) braceDepth--;
      } else if (ch === '>' && braceDepth === 0) {
        closedAt = cursor;
        break;
      }
      cursor++;
    }

    if (closedAt === -1) {
      out += text.slice(i, start + 1);
      i = start + 1;
      continue;
    }

    out += text.slice(i, start);
    out += store(text.slice(start, closedAt + 1));
    i = closedAt + 1;
  }
  return out;
}

/**
 * 保护正文中的不可翻译节点（代码块、行内代码、公式、pre/code、JSX 标签、链接 URL）
 */
export function protectMarkdown(content) {
  const { placeholders, store } = createPlaceholderStore();

  let protectedText = content;

  // 1. 保护代码块 ```lang ... ```
  protectedText = protectedText.replace(/```[\s\S]*?```/g, (match) =>
    store(match),
  );

  // 2. 先保护行内代码 `...`（放在公式前，避免 `$VAR` 拆断反引号）
  protectedText = protectedText.replace(/`[^`\n]+`/g, (match) => store(match));

  // 3. 保护数学公式 $$ ... $$ 和 $ ... $
  protectedText = protectedText.replace(/\$\$[\s\S]*?\$\$/g, (match) =>
    store(match),
  );
  protectedText = protectedText.replace(/\$[^$\n]+\$/g, (match) =>
    store(match),
  );

  // 4. 整体保护 <pre>...</pre> 与 <code>...</code>，避免标签开闭分离或跨空行截断
  protectedText = protectedText.replace(
    /<pre\b[^>]*>[\s\S]*?<\/pre>/gi,
    (match) => store(match),
  );
  protectedText = protectedText.replace(
    /<code\b[^>]*>[\s\S]*?<\/code>/gi,
    (match) => store(match),
  );

  // 5. 保护 MDX 中的 {' '} 空格表达式
  protectedText = protectedText.replace(/\{\s*['"]\s*['"]\s*\}/g, (match) =>
    store(match),
  );

  // 6. 保护自定义 JSX 组件标签（支持引号与花括号嵌套）
  protectedText = protectJsxComponentTags(protectedText, store);

  // 7. 保护 HTML 标签与注释
  protectedText = protectedText.replace(/<!--[\s\S]*?-->/g, (match) =>
    store(match),
  );
  protectedText = protectedText.replace(
    /<\/?(div|span|details|summary|table|thead|tbody|tr|th|td|a|p|code|pre|h1|h2|h3|h4|h5|h6)[^>]*>/gi,
    (match) => store(match),
  );

  // 8. 保护 Markdown 链接中的 URL 路径 [text](url) -> 仅翻译 text，保持 url 占位
  protectedText = protectedText.replace(
    /(\[[^\]]+\])\(([^)\s]+)\)/g,
    (match, text, url) => {
      const urlPlaceholder = store(url);
      return `${text}(${urlPlaceholder})`;
    },
  );

  return { protectedText, placeholders, store };
}

const PURE_KEEP = /^<keep id="(?:k\d+|___KEEP_\d+___)">___KEEP_\d+___<\/keep>$/;

export function shouldTranslateParagraph(paragraph) {
  const trimmed = paragraph.trim();
  if (!trimmed || !/[\u4e00-\u9fa5]/.test(trimmed)) return false;
  return !PURE_KEEP.test(trimmed);
}

/**
 * 把不需要翻译的段落收成占位符，其余中文保持原有顺序拼成一篇。
 * DeepL 对数组里的每一条 text 单独翻译，拼成一篇后段与段才共享上下文。
 */
export function assembleDocument(protectedText, store) {
  return protectedText
    .split(/\n\n+/)
    .map((paragraph) => {
      if (!paragraph.trim() || shouldTranslateParagraph(paragraph)) {
        return paragraph;
      }
      return store(paragraph);
    })
    .join('\n\n');
}

/**
 * 超长正文按二级标题切开，切不开再按段落切。拼回后与原文一致。
 */
export function splitDocument(text, maxBytes) {
  if (byteLength(text) <= maxBytes) return [text];

  const sections = text.split(/(?=^## )/m);
  const chunks = [];
  let current = '';

  function flush() {
    if (!current) return;
    chunks.push(current);
    current = '';
  }

  for (const section of sections) {
    if (byteLength(section) > maxBytes) {
      flush();
      chunks.push(...splitOversizedSection(section, maxBytes));
      continue;
    }
    if (current && byteLength(current + section) > maxBytes) flush();
    current += section;
  }
  flush();
  return chunks;
}

function splitOversizedSection(section, maxBytes) {
  const tokens = [];
  const separator = /\n\n+/g;
  let last = 0;
  let match = separator.exec(section);
  while (match) {
    tokens.push(section.slice(last, match.index + match[0].length));
    last = match.index + match[0].length;
    match = separator.exec(section);
  }
  tokens.push(section.slice(last));

  const pieces = [];
  let current = '';
  for (const token of tokens) {
    if (!current || byteLength(current + token) <= maxBytes) {
      current += token;
      continue;
    }
    pieces.push(current);
    current = token;
  }
  if (current) pieces.push(current);
  return pieces;
}

export function fitToBytes(text, maxBytes) {
  if (!text || byteLength(text) <= maxBytes) return text || '';
  let end = text.length;
  while (end > 0 && byteLength(text.slice(0, end)) > maxBytes) {
    end = Math.floor(end * 0.9) || end - 1;
  }
  const sliced = text.slice(0, end);
  const breakAt = sliced.lastIndexOf('\n\n');
  return breakAt > 0 ? sliced.slice(0, breakAt) : sliced;
}

export function keepMarkers(text) {
  return [...text.matchAll(/___KEEP_\d+___/g)].map((match) => match[0]);
}

function keepCounts(markers) {
  const counts = new Map();
  for (const marker of markers) {
    counts.set(marker, (counts.get(marker) || 0) + 1);
  }
  return counts;
}

export function assertKeepsSurvived(source, translated) {
  const before = keepCounts(keepMarkers(source));
  const after = keepCounts(keepMarkers(translated));
  const sameSize = before.size === after.size;
  const sameCounts =
    sameSize &&
    [...before].every(([marker, count]) => after.get(marker) === count);
  if (!sameCounts) {
    throw new Error('DeepL 改动了占位符，已中止这篇文章的写入');
  }
}

function plainContext(text) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/[<>&]/g, ' ');
}

const HAS_ZH_RE = /[\u4e00-\u9fa5]/;
const KEEP_TOKEN_SPLIT_RE =
  /(<keep id="(?:k\d+|___KEEP_\d+___)">___KEEP_\d+___<\/keep>)/g;

function isKeepOrTagError(error) {
  return (
    Boolean(error && error.tagHandling === true) ||
    /占位符/.test(String(error && error.message))
  );
}

async function translatePiece(
  text,
  context,
  targetLang = 'EN-US',
  translateFn = translateTexts,
) {
  const [translated] = await translateFn([text], context, targetLang);
  assertKeepsSurvived(text, translated);
  return translated;
}

/**
 * 终极兜底：将段落按 <keep> 占位符拆成纯文本片段，只翻译含中文的片段再原位拼回。
 * 保留片段首尾空白，避免译文与占位符粘连；从结构上保证 0 占位符丢失。
 */
export async function translateAroundKeeps(
  fragment,
  context,
  targetLang = 'EN-US',
  translateFn = translateTexts,
) {
  const tokens = fragment.split(KEEP_TOKEN_SPLIT_RE);
  const items = [];
  for (let i = 0; i < tokens.length; i += 2) {
    if (!HAS_ZH_RE.test(tokens[i])) continue;
    const match = tokens[i].match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!match || !match[2]) continue;
    items.push({ index: i, lead: match[1], core: match[2], tail: match[3] });
  }
  if (items.length === 0) return fragment;

  for (let i = 0; i < items.length; i += COMMENT_BATCH_SIZE) {
    const batch = items.slice(i, i + COMMENT_BATCH_SIZE);
    await sleep(RETRY_SLEEP_MS);
    const translated = await translateFn(
      batch.map((item) => item.core),
      context,
      targetLang,
    );
    batch.forEach((item, idx) => {
      tokens[item.index] = `${item.lead}${translated[idx]}${item.tail}`;
    });
  }
  return tokens.join('');
}

async function splitAndTranslate(
  text,
  separator,
  joiner,
  context,
  targetLang,
  translateFn,
  fallbackFn,
) {
  const parts = text.split(separator);
  if (parts.filter((part) => HAS_ZH_RE.test(part)).length < 2) {
    return null;
  }
  const pieces = [];
  for (const part of parts) {
    if (!part.trim() || !HAS_ZH_RE.test(part)) {
      pieces.push(part);
      continue;
    }
    await sleep(RETRY_SLEEP_MS);
    pieces.push(await fallbackFn(part, context, targetLang, translateFn));
  }
  return pieces.join(joiner);
}

async function translateBySentencesOrKeeps(
  text,
  context,
  targetLang,
  translateFn,
  skipPiece = false,
) {
  if (!skipPiece) {
    try {
      return await translatePiece(text, context, targetLang, translateFn);
    } catch (error) {
      if (!isKeepOrTagError(error)) throw error;
    }
  }

  const bySentence = await splitAndTranslate(
    text,
    /(?<=[。！？])/,
    '',
    context,
    targetLang,
    translateFn,
    async (sentence) => {
      try {
        return await translatePiece(sentence, context, targetLang, translateFn);
      } catch (sentenceError) {
        if (!isKeepOrTagError(sentenceError)) throw sentenceError;
        console.warn('  - 仍有占位符冲突，改为剥离占位符逐片翻译');
        return translateAroundKeeps(sentence, context, targetLang, translateFn);
      }
    },
  );
  if (bySentence !== null) {
    console.warn('  - 这一段仍丢掉占位符，按句子重试完成');
    return bySentence;
  }

  if (/<keep\b/.test(text)) {
    console.warn('  - 仍有占位符冲突，改为剥离占位符逐片翻译');
    return translateAroundKeeps(text, context, targetLang, translateFn);
  }
  throw new Error('DeepL 改动了占位符，已中止这篇文章的写入');
}

async function translateParagraphWithFallbacks(
  paragraph,
  context,
  targetLang,
  translateFn,
) {
  try {
    return await translatePiece(paragraph, context, targetLang, translateFn);
  } catch (error) {
    if (!isKeepOrTagError(error)) throw error;
  }

  const byLine = await splitAndTranslate(
    paragraph,
    '\n',
    '\n',
    context,
    targetLang,
    translateFn,
    translateBySentencesOrKeeps,
  );
  if (byLine !== null) {
    console.warn('  - 这一段仍丢掉占位符，改为按行重试');
    return byLine;
  }

  return translateBySentencesOrKeeps(
    paragraph,
    context,
    targetLang,
    translateFn,
    true,
  );
}

export async function translatePreservingKeeps(
  text,
  context,
  targetLang = 'EN-US',
  translateFn = translateTexts,
) {
  try {
    return await translatePiece(text, context, targetLang, translateFn);
  } catch (error) {
    if (!isKeepOrTagError(error)) throw error;
    const byParagraph = await splitAndTranslate(
      text,
      /\n\n+/,
      '\n\n',
      context,
      targetLang,
      translateFn,
      translateParagraphWithFallbacks,
    );
    if (byParagraph !== null) {
      console.warn('  - 整篇没有完整译出，按段落重试完成');
      return byParagraph;
    }
    return translateParagraphWithFallbacks(
      text,
      context,
      targetLang,
      translateFn,
    );
  }
}

/**
 * 将单独成行的块级 HTML/JSX 标签前后插入空行（跳过围栏代码块内部，且不拆分行内 code/span/a），
 * 使它们在按段落切分时作为独立段落被过滤，绝不送 DeepL。
 */
export function separateBlockTags(text) {
  return text
    .split(/(```[\s\S]*?```)/g)
    .map((chunk, index) => {
      if (index % 2 === 1) return chunk;
      return chunk.replace(
        /^([ \t]*<\/?(?:div|details|summary|table|thead|tbody|tr|th|td|pre|h[1-6]|[A-Z][a-zA-Z0-9]*)[^>]*>[ \t]*)$/gm,
        '\n\n$1\n\n',
      );
    })
    .join('');
}

/**
 * 还原占位符
 */
function unwrapKeeps(text) {
  let current = text;
  let previous = '';
  while (current !== previous) {
    previous = current;
    current = current.replace(/<keep[^>]*>([\s\S]*?)<\/keep>/gi, '$1');
  }
  return current;
}

export function restoreMarkdown(text, placeholders) {
  let restored = text.replace(/&lt;(\/?keep\b[^&]*?)&gt;/gi, '<$1>');
  const entries = [...placeholders.entries()].reverse();

  // 先剥外壳再用回调替换，避免 id 属性污染与替换文本中的 $1/$$ 被误展开。
  for (let guard = 0; guard <= entries.length; guard++) {
    restored = unwrapKeeps(restored);
    let changed = false;
    for (const [key, original] of entries) {
      if (!restored.includes(key)) continue;
      restored = restored.replaceAll(key, () => original);
      changed = true;
    }
    if (!changed) break;
  }

  return unwrapKeeps(restored);
}

function isCodeLikeLine(line) {
  if (!line.trim() || /^#{1,6} /.test(line)) return false;
  return (
    /^\s*(\/\/|\/\*|\*\/|\*|import |package |public |private |const |let |var |function |return |if |for |while |class |export |curl |source |\$|[{}]|fi\b|then\b|esac\b)/.test(
      line,
    ) ||
    /<\/|\/>|\(\)|{};|;|2>&1/.test(line) ||
    /^\s{2,}\S/.test(line)
  );
}

/**
 * DeepL 有时会在真正的代码围栏前再吐出一段围栏里已有的代码。
 * 只删掉紧挨围栏、且大多数行能在围栏正文里对上的那一段。
 */
export function stripDuplicatedCodeBeforeFences(text) {
  const marks = [...text.matchAll(/^```.*$/gm)];
  if (marks.length < 2) return text;

  let result = '';
  let cursor = 0;
  for (let index = 0; index + 1 < marks.length; index += 2) {
    const open = marks[index];
    const close = marks[index + 1];
    const pre = text.slice(cursor, open.index);
    const body = text.slice(open.index + open[0].length, close.index);
    const lines = pre.split('\n');
    const bodyLines = body
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const inBody = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      if (bodyLines.includes(trimmed)) return true;
      return (
        trimmed.length >= 12 &&
        bodyLines.some((bodyLine) => bodyLine.endsWith(trimmed))
      );
    };
    let start = lines.length;
    const keptLines = [];
    for (let lineIndex = lines.length - 1; lineIndex >= 0; lineIndex--) {
      const line = lines[lineIndex];
      if (!line.trim()) {
        if (keptLines.length > 0) start = lineIndex;
        continue;
      }
      if (!isCodeLikeLine(line) && !inBody(line)) break;
      keptLines.push(line);
      start = lineIndex;
    }
    const nonempty = keptLines.filter((line) => line.trim());
    const hits = nonempty.filter((line) => inBody(line));
    const drop =
      hits.length > 0 &&
      hits.length / nonempty.length >= 0.5 &&
      (hits.length >= 2 || /[<{;]/.test(hits.join('\n')));

    if (drop) {
      const kept = lines.slice(0, start).join('\n').replace(/\n*$/, '');
      result += kept ? `${kept}\n\n` : '';
    } else {
      result += pre;
    }
    result += text.slice(open.index, close.index + close[0].length);
    cursor = close.index + close[0].length;
  }
  result += text.slice(cursor);
  return result;
}

/**
 * 如果存在同目录按语言子目录存放的配图（例如 /static/images/<subdir>/<locale>/<file>），
 * 自动把正文里的图片路径改写成对应语言版本；不存在则保持原路径（如共享 cover.png）。
 */
export function localizeImagePaths(markdown, locale, publicDir = PUBLIC_DIR) {
  return markdown.replace(
    /(!\[[^\]]*\]\()(\/static\/images\/(.+?)\/([^/)\s]+))(\))/g,
    (match, prefix, originalUrl, subdir, filename, suffix) => {
      const localizedRel = path.posix.join(
        'static/images',
        subdir,
        locale,
        filename,
      );
      if (fs.existsSync(path.join(publicDir, localizedRel))) {
        return `${prefix}/${localizedRel}${suffix}`;
      }
      return match;
    },
  );
}

const FENCED_CODE_BLOCK_RE =
  /(^[ \t]*```[^\n]*\n)([\s\S]*?)(^[ \t]*```[ \t]*$)/gm;
const LINE_COMMENT_RE = /^([ \t]*(?:#(?!!)|\/\/|--)[ \t]+)(.+)$/;
const BLOCK_COMMENT_RE = /^([ \t]*\/\*[ \t]*)(.+?)([ \t]*\*\/[ \t]*)$/;

function matchChineseCommentLine(line) {
  const lineMatch = line.match(LINE_COMMENT_RE);
  if (lineMatch && /[\u4e00-\u9fa5]/.test(lineMatch[2])) {
    return { prefix: lineMatch[1], comment: lineMatch[2], suffix: '' };
  }
  const blockMatch = line.match(BLOCK_COMMENT_RE);
  if (blockMatch && /[\u4e00-\u9fa5]/.test(blockMatch[2])) {
    return {
      prefix: blockMatch[1],
      comment: blockMatch[2],
      suffix: blockMatch[3],
    };
  }
  return null;
}

/**
 * 提取围栏代码块中含有中文的纯注释行（去重），供独立批量翻译使用
 */
export function extractCodeBlockComments(markdown) {
  const seen = new Set();
  const comments = [];
  for (const match of markdown.matchAll(FENCED_CODE_BLOCK_RE)) {
    for (const line of match[2].split('\n')) {
      const parsed = matchChineseCommentLine(line);
      if (parsed && !seen.has(parsed.comment)) {
        seen.add(parsed.comment);
        comments.push(parsed.comment);
      }
    }
  }
  return comments;
}

/**
 * 将代码块内已翻译的中文注释行按映射回填，保持缩进、注释符号与代码行完全不变
 */
export function replaceCodeBlockComments(markdown, translationMap) {
  if (!translationMap || translationMap.size === 0) return markdown;
  return markdown.replace(
    FENCED_CODE_BLOCK_RE,
    (full, openFence, body, closeFence) => {
      const updatedBody = body
        .split('\n')
        .map((line) => {
          const parsed = matchChineseCommentLine(line);
          if (!parsed) return line;
          const translated = translationMap.get(parsed.comment);
          return translated !== undefined
            ? `${parsed.prefix}${translated}${parsed.suffix}`
            : line;
        })
        .join('\n');
      return `${openFence}${updatedBody}${closeFence}`;
    },
  );
}

/**
 * DeepL 会把较长的占位符换行，链接的右括号就被拆开。
 * 行内代码后面多出来的空行会把句子和表格拆开，这里并回去。
 * 组件标签前残留的 ">、句号或冒号后直接接大写，也在这里修掉。代码块保持原样。
 */
export function repairTranslatedProse(text, locale = 'en') {
  const normalized = stripDuplicatedCodeBeforeFences(
    text.replace(/```">```/g, '```'),
  );
  const chunks = normalized.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return chunks
    .map((chunk, index) => {
      if (index % 2 === 1) return chunk;
      let prose = chunk;
      const previous = index > 0 ? chunks[index - 1] : '';
      const previousIsInline =
        previous.startsWith('`') && !previous.startsWith('```');
      if (previousIsInline && /^\n\n+/.test(prose)) {
        const rest = prose.replace(/^\n+/, '');
        const startsBlock = /^(?:#{1,6} |```|---|\*\*\*|[*+-] |\d+\. |\|)/.test(
          rest,
        );
        if (rest && !startsBlock) {
          const glue = /^[,.;:)\]}]/.test(rest) ? '' : ' ';
          prose = glue + rest;
        }
      }
      prose = prose.replace(/">(?=<)/g, '');
      const linksFixed = prose.replace(
        /\[([^\]]*)\]\(\s*([^)\s]+)\s*\)/g,
        (_, label, url) =>
          `[${label.replace(/\s*\n\s*/g, ' ').trim()}](${url})`,
      );
      if (locale === 'ja') return linksFixed;
      return linksFixed
        .replace(/([A-Za-z0-9])\.(?=[A-Z])/g, '$1. ')
        .replace(/:(?=[A-Z])/g, ': ');
    })
    .join('');
}

/**
 * 转义非 keep 标签的 & 和 <，确保送给 DeepL 的是合法的 XML
 */
function escapeXmlForDeepL(text) {
  let s = text.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/g, '&amp;');
  s = s.replace(/<(?!keep\b|\/keep>)/gi, '&lt;');
  return s;
}

function unescapeXmlFromDeepL(text) {
  // 只反转义由我们转出的 &amp;，保持 &lt; 和 &gt; 避免被 MDX 误判为 JSX 标签
  return text.replaceAll('&amp;', '&');
}

/**
 * 调用 DeepL API 翻译单批文本
 */
async function translateTexts(
  texts,
  context = '',
  targetLang = 'EN-US',
  { plainText = false } = {},
) {
  if (texts.length === 0) return [];

  const endpoint = getDeepLEndpoint(authKey);
  const preparedTexts = plainText
    ? texts
    : texts.map((t) => escapeXmlForDeepL(t));
  const payload = {
    text: preparedTexts,
    source_lang: 'ZH',
    target_lang: targetLang,
    ...(plainText ? {} : { tag_handling: 'xml', ignore_tags: ['keep'] }),
  };
  if (context) payload.context = context;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${authKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        const error = new Error(
          `DeepL API responded with ${response.status} ${response.statusText}: ${errorText}`,
        );
        error.status = response.status;
        if (response.status === 456) {
          error.quotaExceeded = true;
        }
        if (response.status === 400 && /Tag handling/.test(errorText)) {
          error.tagHandling = true;
        }
        throw error;
      }

      const data = await response.json();
      if (!data.translations || data.translations.length !== texts.length) {
        throw new Error(
          `DeepL 返回 ${data.translations ? data.translations.length : 0} 条，请求了 ${texts.length} 条`,
        );
      }
      return data.translations.map((item) =>
        plainText ? item.text : unescapeXmlFromDeepL(item.text),
      );
    } catch (err) {
      if (err.tagHandling || err.quotaExceeded) throw err;
      console.warn(
        `⚠️  翻译批次失败 (第 ${attempt}/${MAX_RETRIES} 次重试): ${err.message}`,
      );
      if (attempt === MAX_RETRIES) throw err;
      const backoff = err.status === 429 ? 5000 * attempt : 2000 * attempt;
      await sleep(backoff);
    }
  }
}

export function postprocessTranslatedMdx(
  translatedProtectedBody,
  placeholders,
  locale = 'en',
) {
  let restoredBody = repairTranslatedProse(
    restoreMarkdown(translatedProtectedBody, placeholders),
    locale,
  );

  // MDX 后处理安全清洗：
  // 1. 折叠跨行的行内标签，避免 MDX 误判为未闭合段落
  restoredBody = restoredBody.replace(
    /<(div|p|h[1-6]|span|summary|th|td|strong|em)([^>]*)>\s*\n\s*([^<\n]+?)\s*<\/\1>/g,
    '<$1$2>$3</$1>',
  );
  // 2. 清理 div 内部多余空行，防止打断段落导致未闭合错误
  restoredBody = restoredBody.replace(
    /(<div[^>]*>)([\s\S]*?)(<\/div>)/g,
    (match, open, inner, close) => {
      if (!inner.includes('\n#') && !inner.includes('\n##')) {
        return `${open}${inner.replace(/\n\s*\n+/g, '\n')}${close}`;
      }
      return match;
    },
  );

  // 4. 清理连续闭合标签或开始标签之间的多余空行，防止在 MDX 中打断容器
  restoredBody = restoredBody.replace(
    /(<\/[a-zA-Z0-9]+>)[ \t]*\n\s*\n+([ \t]*<\/[a-zA-Z0-9]+>)/g,
    '$1\n$2',
  );
  restoredBody = restoredBody.replace(
    /(<[a-zA-Z0-9]+[^>]*>)[ \t]*\n\s*\n+([ \t]*<[a-zA-Z0-9]+[^>]*>)/g,
    '$1\n$2',
  );
  // 5. 清理连续 3 个及以上的换行
  return restoredBody.replace(/\n{3,}/g, '\n\n');
}

/**
 * 翻译单篇文章
 */
async function translatePost(file, locale = 'en') {
  const targetLang = TARGET_LOCALES[locale];
  const targetDir = path.join(I18N_BLOG_ROOT, locale);
  const filePath = path.join(BLOG_DIR, file);
  const rawContent = fs.readFileSync(filePath, 'utf-8');
  const parsed = matter(rawContent);
  const slug = file.replace(/\.mdx$/, '');

  console.log(`\n📄 [${locale} -> ${targetLang}] 正在处理文章: ${file}`);

  const separatedContent = separateBlockTags(parsed.content);
  const { protectedText, placeholders, store } =
    protectMarkdown(separatedContent);
  const hasTranslatableBody = protectedText
    .split(/\n\n+/)
    .some(shouldTranslateParagraph);
  const document = hasTranslatableBody
    ? assembleDocument(protectedText, store)
    : protectedText;
  const chunks = hasTranslatableBody
    ? splitDocument(document, TEXT_BUDGET_BYTES)
    : [];

  // Frontmatter 待翻译项。短字段单独请求，并用中文正文做 context。
  const metadataTexts = [];
  if (parsed.data.title && /[\u4e00-\u9fa5]/.test(parsed.data.title))
    metadataTexts.push(parsed.data.title);
  if (parsed.data.summary && /[\u4e00-\u9fa5]/.test(parsed.data.summary))
    metadataTexts.push(parsed.data.summary);
  if (parsed.data.tldr && /[\u4e00-\u9fa5]/.test(parsed.data.tldr))
    metadataTexts.push(parsed.data.tldr);

  const codeComments = extractCodeBlockComments(parsed.content);

  const charEstimate =
    chunks.reduce((acc, chunk) => acc + chunk.length, 0) +
    metadataTexts.reduce((acc, text) => acc + text.length, 0) +
    codeComments.reduce((acc, text) => acc + text.length, 0);

  const localizedImagePreview = localizeImagePaths(parsed.content, locale);
  const localizedImagesCount = [
    ...localizedImagePreview.matchAll(
      new RegExp(`/static/images/[^)\\s]+/${locale}/[^)\\s]+`, 'g'),
    ),
  ].length;

  console.log(
    `  - 正文 ${chunks.length} 块，frontmatter ${metadataTexts.length} 项${codeComments.length ? `，代码注释 ${codeComments.length} 条` : ''}，约 ${charEstimate} 字符${localizedImagesCount ? `，含 ${localizedImagesCount} 张语言专属配图` : ''}`,
  );

  if (isDryRun) {
    return { slug, charEstimate, skipped: false };
  }

  let translatedProtectedBody = protectedText;
  if (chunks.length > 0) {
    const bodyContext =
      chunks.length === 1
        ? parsed.data.title || ''
        : fitToBytes(
            plainContext(
              [parsed.data.title, parsed.content.trim()]
                .filter(Boolean)
                .join('\n\n'),
            ),
            CONTEXT_BUDGET_BYTES,
          );
    const translatedChunks = [];
    for (const chunk of chunks) {
      translatedChunks.push(
        await translatePreservingKeeps(chunk, bodyContext, targetLang),
      );
    }
    translatedProtectedBody = translatedChunks.join('');
  }

  const translatedMeta = metadataTexts.length
    ? await translateTexts(
        metadataTexts,
        fitToBytes(plainContext(parsed.content.trim()), CONTEXT_BUDGET_BYTES),
        targetLang,
      )
    : [];

  let metaIdx = 0;
  const translatedTitle =
    parsed.data.title && /[\u4e00-\u9fa5]/.test(parsed.data.title)
      ? translatedMeta[metaIdx++]
      : parsed.data.title || '';
  const translatedSummary =
    parsed.data.summary && /[\u4e00-\u9fa5]/.test(parsed.data.summary)
      ? translatedMeta[metaIdx++]
      : parsed.data.summary || '';
  const translatedTldr =
    parsed.data.tldr && /[\u4e00-\u9fa5]/.test(parsed.data.tldr)
      ? translatedMeta[metaIdx++]
      : parsed.data.tldr || '';

  let restoredBody = postprocessTranslatedMdx(
    translatedProtectedBody,
    placeholders,
    locale,
  );

  // 6. 翻译并回填代码块内的纯中文注释行（按 30 条分批，避免触发 DeepL 单次 50 条上限）
  if (codeComments.length > 0) {
    const commentContext = fitToBytes(
      plainContext(parsed.content.trim()),
      CONTEXT_BUDGET_BYTES,
    );
    const translatedComments = [];
    for (let i = 0; i < codeComments.length; i += COMMENT_BATCH_SIZE) {
      const batch = codeComments.slice(i, i + COMMENT_BATCH_SIZE);
      translatedComments.push(
        ...(await translateTexts(batch, commentContext, targetLang, {
          plainText: true,
        })),
      );
    }
    const commentMap = new Map(
      codeComments.map((src, i) => [src, translatedComments[i]]),
    );
    restoredBody = replaceCodeBlockComments(restoredBody, commentMap);
  }

  // 7. 自动切换已本地化的配图路径
  restoredBody = localizeImagePaths(restoredBody, locale);

  // 构造目标语言 Frontmatter 对象，由 gray-matter 安全序列化，彻底杜绝 YAML 缩进格式错误
  const targetData = {
    ...parsed.data,
    title: translatedTitle,
    summary: translatedSummary,
    tldr: translatedTldr,
    sourceHash: sha256(rawContent),
    translatedAt: new Date().toISOString(),
  };

  const outputMdx = matter.stringify(restoredBody.trim() + '\n', targetData);
  const targetFile = path.join(targetDir, `${slug}.mdx`);

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(targetFile, outputMdx, 'utf-8');

  console.log(
    `  ✓ [${locale}] 版本已写入: ${path.relative(process.cwd(), targetFile)}`,
  );
  return { slug, charEstimate, skipped: false };
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === __filename;
}

async function main() {
  requireAuthKey();
  console.log('📚 检查博客文章翻译状态...');

  // 检查 API 配额
  if (!isDryRun && authKey) {
    try {
      const usageRes = await fetch(getUsageEndpoint(authKey), {
        headers: { Authorization: `DeepL-Auth-Key ${authKey.trim()}` },
      });
      if (usageRes.ok) {
        const usage = await usageRes.json();
        const remaining = usage.character_limit - usage.character_count;
        console.log(
          `💳 DeepL 额度状态: 已用 ${usage.character_count.toLocaleString()} / 上限 ${usage.character_limit.toLocaleString()} 字符 (剩余 ${remaining.toLocaleString()})`,
        );
        if (remaining < 5000) {
          console.warn('⚠️  剩余配额不足 5,000 字符，可能无法完成长文翻译！');
        }
      }
    } catch (e) {
      console.warn('⚠️  查询 DeepL 配额失败，将继续执行:', e.message);
    }
  }

  const allFiles = fs
    .readdirSync(BLOG_DIR)
    .filter((f) => f.endsWith('.mdx'))
    .sort();

  const candidateFiles = targetSlug
    ? allFiles.filter(
        (f) =>
          f === `${targetSlug}.mdx` || f.replace(/\.mdx$/, '') === targetSlug,
      )
    : allFiles;

  if (candidateFiles.length === 0) {
    console.log(`❌ 未找到匹配的文章: ${targetSlug || 'all'}`);
    return;
  }

  let totalCharsAllLocales = 0;
  let totalSuccessAllLocales = 0;
  let totalAttemptedAllLocales = 0;
  let quotaExceeded = false;

  for (const locale of selectedLocales) {
    if (quotaExceeded) break;
    const targetDir = path.join(I18N_BLOG_ROOT, locale);
    const tasks = [];

    for (const file of candidateFiles) {
      const rawContent = fs.readFileSync(path.join(BLOG_DIR, file), 'utf-8');
      const currentHash = sha256(rawContent);
      const targetFile = path.join(targetDir, file);

      let needsTranslation = isForce || !fs.existsSync(targetFile);

      if (!needsTranslation && fs.existsSync(targetFile)) {
        try {
          const targetRaw = fs.readFileSync(targetFile, 'utf-8');
          const targetParsed = matter(targetRaw);
          if (targetParsed.data.sourceHash !== currentHash) {
            needsTranslation = true;
          }
        } catch {
          needsTranslation = true;
        }
      }

      if (needsTranslation) {
        tasks.push(file);
      }
    }

    if (tasks.length === 0) {
      console.log(`✅ [${locale}] 所有文章已是最新，无需翻译。`);
      continue;
    }

    const toExecute = tasks.slice(0, limitCount);
    console.log(
      `\n📋 [${locale}] 发现 ${tasks.length} 篇待翻译文章，本次计划处理 ${toExecute.length} 篇：`,
    );
    toExecute.forEach((t) => console.log(`  - ${t}`));

    let totalChars = 0;
    let successCount = 0;

    for (const file of toExecute) {
      try {
        const res = await translatePost(file, locale);
        totalChars += res.charEstimate || 0;
        successCount++;
      } catch (err) {
        if (err.quotaExceeded) {
          console.error(
            `🛑 [${locale}] DeepL 额度已耗尽（HTTP 456），在 ${file} 处立即中止剩余任务并保留已完成译文。`,
          );
          quotaExceeded = true;
          break;
        }
        console.error(
          `❌ [${locale}] 翻译文章 ${file} 失败，跳过该篇继续处理后续:`,
          err.message,
        );
      }
    }

    totalCharsAllLocales += totalChars;
    totalSuccessAllLocales += successCount;
    totalAttemptedAllLocales += toExecute.length;
  }

  console.log(
    `\n🎉 翻译流程结束！共成功处理 ${totalSuccessAllLocales}/${totalAttemptedAllLocales} 篇次 (约 ${totalCharsAllLocales.toLocaleString()} 字符)`,
  );
  if (totalAttemptedAllLocales > 0 && totalSuccessAllLocales === 0) {
    throw new Error(`${totalAttemptedAllLocales} 篇次文章全部翻译失败`);
  }
  if (totalSuccessAllLocales < totalAttemptedAllLocales) {
    console.warn(
      `⚠️  部分文章翻译失败 (${totalAttemptedAllLocales - totalSuccessAllLocales}/${totalAttemptedAllLocales})，已保留其余成功写入的译文。`,
    );
  }
}

if (isMainModule()) {
  main().catch((err) => {
    console.error('\n❌ 翻译过程出现错误:', err);
    process.exit(1);
  });
}
