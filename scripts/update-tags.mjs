#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { slug } from 'github-slugger';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 配置路径
const BLOG_DIR = path.join(__dirname, '../data/blog');
const ZH_TRANSLATION_FILE = path.join(__dirname, '../messages/zh.json');
const EN_TRANSLATION_FILE = path.join(__dirname, '../messages/en.json');
const DE_TRANSLATION_FILE = path.join(__dirname, '../messages/de.json');
const JA_TRANSLATION_FILE = path.join(__dirname, '../messages/ja.json');

// 默认翻译映射（用于自动生成翻译）
const DEFAULT_TRANSLATIONS = {
  // 中文标签的英文翻译
  开发习惯: 'Development Habits',
  随笔: 'Essay',
  开端: 'Start',
  Git: 'Git',
  git: 'Git',
  GitHub: 'GitHub',
  'Next.js': 'Next.js',
  Tailwind: 'Tailwind',
  Markdown: 'Markdown',
  代码: 'Code',
  功能: 'Features',
  特性: 'Feature',
  指南: 'Guide',
  书籍: 'Book',
  反思: 'Reflection',
  假期: 'Holiday',
  加拿大: 'Canada',
  图片: 'Images',
  数学: 'Math',
  最小二乘法: 'OLS',
  多作者: 'Multi-author',
  你好: 'Hello',
  writings: 'Writings',
  book: 'Book',
  reflection: 'Reflection',
  github: 'GitHub',
  guide: 'Guide',
  'next-js': 'Next.js',
  tailwind: 'Tailwind',
  feature: 'Feature',
  holiday: 'Holiday',
  canada: 'Canada',
  images: 'Images',
  markdown: 'Markdown',
  code: 'Code',
  features: 'Features',
  'multi-author': 'Multi-author',
  math: 'Math',
  ols: 'OLS',
  hello: 'Hello',
  工具对比: 'Tool Comparison',
  架构设计: 'Architecture Design',
  工程方法论: 'Engineering Methodology',
};

// 英文标签的中文翻译
const EN_TO_ZH_TRANSLATIONS = {
  'Development Habits': '开发习惯',
  Essay: '随笔',
  Start: '开端',
  Git: 'Git',
  git: 'Git',
  GitHub: 'GitHub',
  'Next.js': 'Next.js',
  Tailwind: 'Tailwind',
  Markdown: 'Markdown',
  Code: '代码',
  Features: '功能',
  Feature: '特性',
  Guide: '指南',
  Book: '书籍',
  Reflection: '反思',
  Holiday: '假期',
  Canada: '加拿大',
  Images: '图片',
  Math: '数学',
  OLS: '最小二乘法',
  'Multi-author': '多作者',
  Hello: '你好',
  Writings: '随笔',
  Agent: 'Agent',
  agent: 'Agent',
  OpenClaw: 'OpenClaw',
  openclaw: 'OpenClaw',
  Hermes: 'Hermes',
  hermes: 'Hermes',
  工具对比: '工具对比',
  架构设计: '架构设计',
  'Harness Engineering': 'Harness Engineering',
  'harness-engineering': 'Harness Engineering',
  工程方法论: '工程方法论',
};

/**
 * 从 MDX 文件中提取标签
 */
function extractTagsFromMDX(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = matter(raw);
    const tags = parsed?.data?.tags;
    if (Array.isArray(tags)) {
      return tags.filter((t) => typeof t === 'string' && t.trim().length > 0);
    }
    return [];
  } catch (error) {
    console.error(`Error reading file ${filePath}:`, error.message);
    return [];
  }
}

/**
 * 扫描所有 MDX 文件并收集标签
 */
function scanAllTags() {
  const allTags = new Set();

  try {
    const files = fs.readdirSync(BLOG_DIR);

    for (const file of files) {
      if (file.endsWith('.mdx')) {
        const filePath = path.join(BLOG_DIR, file);
        const tags = extractTagsFromMDX(filePath);
        tags.forEach((tag) => allTags.add(tag));
      }
    }
  } catch (error) {
    console.error('Error scanning blog directory:', error.message);
  }

  return Array.from(allTags);
}

/**
 * 读取翻译文件
 */
function readTranslationFile(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(content);

    // 确保 tags 对象存在
    if (!data.tags) {
      data.tags = {};
    }

    return data;
  } catch (error) {
    console.error(`Error reading translation file ${filePath}:`, error.message);
    // 如果文件不存在或格式错误，返回默认结构
    return { tags: {} };
  }
}

/**
 * 更新翻译文件
 */
function updateTranslationFile(filePath, translations, newTags) {
  const data = readTranslationFile(filePath);

  let addedCount = 0;

  for (const tag of newTags) {
    // 计算翻译值：优先用原始标签，其次用 slug，都没有则回退到标签本身
    const tagSlug = slug(tag);
    const translation = translations[tag] || translations[tagSlug] || tag;

    // 页面通过 slug 查 tags.<slug>，所以原始标签键与 slug 键都要写入
    // （中文标签 slug 与自身相同，只会写一个键）
    //
    // 含 "." 的键要排除：next-intl 用 "." 表达嵌套，会在初始化时校验整个
    // messages 对象并直接抛 INVALID_KEY。像 "Next.js" 这种标签只能存 slug 键
    // （nextjs），组件侧统一按 slug 查，所以不影响显示。
    const keys = [...new Set([tag, tagSlug])].filter(
      (key) => !key.includes('.'),
    );
    for (const key of keys) {
      if (!data.tags[key]) {
        data.tags[key] = translation;
        addedCount++;
        const note =
          translations[tag] || translations[tagSlug]
            ? ''
            : ' (no translation found)';
        console.log(`  + Added: "${key}" -> "${translation}"${note}`);
      }
    }
  }

  if (addedCount > 0) {
    try {
      // 保持现有的文件结构，只更新 tags 部分
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n');
      console.log(`  ✓ Updated ${filePath} with ${addedCount} new tags`);
    } catch (error) {
      console.error(`Error writing to ${filePath}:`, error.message);
    }
  } else {
    console.log(`  ✓ No new tags to add to ${filePath}`);
  }

  return addedCount;
}

/**
 * 主函数
 */
function main() {
  console.log('🔍 Scanning MDX files for tags...');

  // 扫描所有标签
  const allTags = scanAllTags();
  console.log(`Found ${allTags.length} unique tags:`, allTags);

  if (allTags.length === 0) {
    console.log('No tags found in MDX files.');
    return;
  }

  console.log('\n📝 Updating translation files...');

  // 更新中文翻译文件
  console.log('\nUpdating Chinese translations:');
  const zhAdded = updateTranslationFile(
    ZH_TRANSLATION_FILE,
    EN_TO_ZH_TRANSLATIONS,
    allTags,
  );

  // 更新英文翻译文件
  console.log('\nUpdating English translations:');
  const enAdded = updateTranslationFile(
    EN_TRANSLATION_FILE,
    DEFAULT_TRANSLATIONS,
    allTags,
  );

  // 更新德文翻译文件
  console.log('\nUpdating German translations:');
  const deAdded = updateTranslationFile(
    DE_TRANSLATION_FILE,
    DEFAULT_TRANSLATIONS,
    allTags,
  );

  // 更新日文翻译文件
  console.log('\nUpdating Japanese translations:');
  const jaAdded = updateTranslationFile(
    JA_TRANSLATION_FILE,
    DEFAULT_TRANSLATIONS,
    allTags,
  );

  console.log('\n✅ Summary:');
  console.log(`  - Chinese translations: ${zhAdded} tags added`);
  console.log(`  - English translations: ${enAdded} tags added`);
  console.log(`  - German translations: ${deAdded} tags added`);
  console.log(`  - Japanese translations: ${jaAdded} tags added`);
  console.log(`  - Total unique tags: ${allTags.length}`);

  if (zhAdded > 0 || enAdded > 0 || deAdded > 0 || jaAdded > 0) {
    console.log(
      '\n💡 Tip: You may want to review and improve the auto-generated translations.',
    );
  }
}

// 运行脚本
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}

export { main };
