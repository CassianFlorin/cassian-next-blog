import type { CaseStudyEntry } from './types';

const tokenMeter: CaseStudyEntry = {
  projectId: 'tokenMeter',
  started: '2026',
  sponsorSlug: 'tokenmeter',
  links: [
    {
      kind: 'site',
      href: 'https://tokenmeter.cassianflorin.com/',
      label: { zh: '产品主页', en: 'Product site' },
    },
    {
      kind: 'download',
      href: 'https://tokenmeter.cassianflorin.com/download',
      label: { zh: '下载最新版 DMG', en: 'Download DMG' },
    },
    {
      kind: 'source',
      href: 'https://github.com/CassianFlorin/TokenMeter',
      label: { zh: 'GitHub 源码', en: 'Source on GitHub' },
    },
  ],
  content: {
    en: {
      summary:
        'A native macOS Dynamic Island that reads local AI coding logs, syncs official pricing, and tracks API equivalent spend and subscription ROI.',
      why: [
        'When paying for Antigravity, OpenAI Codex, and Claude Code subscriptions at the same time, it is hard to tell how much API value you are actually burning.',
        'TokenMeter lives inside the MacBook notch so that spend, quotas, and subscription ROI are always one glance away without uploading a single log.',
      ],
      problem: [
        'Sessions are scattered across incompatible local formats: SQLite and protobuf databases for Antigravity, JSONL logs for Claude Code, and JSONL or Zstandard-compressed archives for Codex.',
        'Running Antigravity inside Orca places each workspace under a dynamic 32-character hash folder that conventional usage tools miss completely.',
        'Streamed chunks can double-count tokens unless deduplicated properly, and keeping model prices and subscription tiers accurate by hand quickly goes stale.',
        'A background monitor should stay fast and quiet even with gigabytes of local logs and external displays without a notch.',
      ],
      system: {
        intro:
          'TokenMeter pairs a single local read-only scanning engine with a three-state native SwiftUI notch interface and a terminal audit command.',
        layers: [
          {
            title: 'Dynamic Island UI',
            body: '`NotchWindowController`, `DynamicIslandView`, and `NotchShape` render three states: a collapsed notch pill, a hover peek summary, and a full OLED drawer, with multi-display support for external monitors.',
          },
          {
            title: 'Usage & Pricing Engine',
            body: '`UsageStore`, `PricingCatalog`, `PricingSyncService`, and `SubscriptionDetector` compute snapshots, refresh OpenRouter/LiteLLM pricing every 24 hours, and auto-detect local plan tiers.',
          },
          {
            title: 'Local Read-Only Scanners',
            body: '`AntigravityScanner`, `ClaudeCodeScanner`, `CodexScanner`, and `OrcaQuotaScanner` parse WAL-safe SQLite/protobuf, JSONL, `.jsonl.zst` archives, and local quota samples read-only.',
          },
          {
            title: 'CLI & Updates',
            body: '`TokenMeter --audit` prints a full text ledger from the same engine. Releases ship as Developer ID notarized DMGs with Sparkle 2 EdDSA updates.',
          },
        ],
      },
      implementation: [
        {
          title: 'Orca vs. Native workspace discovery',
          body: 'Recursively scans both native `~/.gemini/antigravity/conversations/*.db` and dynamically created Orca workspaces (`~/Library/Application Support/orca/agy-sessions/*/conversations/*.db`) with WAL-safe read-only SQLite and protobuf parsing, splitting Orca and Native usage side by side.',
        },
        {
          title: 'Fast mmap engine with fingerprint caching',
          body: 'C-level byte scanning paired with persistent file-fingerprint caching scans gigabytes of local logs in about 0.6 seconds on warm refreshes.',
        },
        {
          title: 'Exact deduplication and Zstd archives',
          body: 'Claude Code deduplicates streamed chunks by `(message.id, requestId)`. Codex streams both `.jsonl` and `.jsonl.zst` archives via `libzstd` with cross-directory rollout deduplication and cached-token deduction.',
        },
        {
          title: 'Auto-synced pricing and detected plans',
          body: 'Public API pricing syncs every 24 hours from OpenRouter (with LiteLLM fallback) and caches locally for offline use, with optional `pricing.json` overrides. Active Codex and Claude plan tiers are read locally from `~/.codex/auth.json` and `~/.claude.json`.',
        },
        {
          title: 'Signed distribution and Sparkle 2',
          body: 'Ships as an Apple Developer ID signed and notarized DMG via direct download or GitHub Releases, with signed EdDSA `appcast.xml` in-app updates.',
        },
      ],
      decisions: [
        {
          title: '100% local read-only parsing, zero telemetry',
          body: 'Conversation logs, tokens, prompts, and credentials never leave the Mac. The only outbound request is a daily read-only GET to public model pricing lists, with no analytics or backend server.',
        },
        {
          title: 'Native SwiftUI notch geometry',
          body: 'Building the Dynamic Island with `NSPanel` and concave-ear `NotchShape` geometry keeps it flush with the MacBook notch and lightweight on memory, while adapting cleanly to external displays.',
        },
        {
          title: 'Dynamic discovery over fixed paths',
          body: 'Discovering Orca workspace hash folders dynamically ensures new projects are picked up automatically without requiring users to configure directory lists.',
        },
        {
          title: 'One scan engine for UI and CLI',
          body: 'Both the OLED drawer and `TokenMeter --audit` read from the same scanner and pricing pipeline, so numbers always agree between the notch and the terminal.',
        },
      ],
      result: {
        facts: [
          { label: 'Release', value: 'v1.1.0' },
          { label: 'Platform', value: 'macOS 14+ · Native SwiftUI' },
          { label: 'License', value: 'MIT · Apple Notarized' },
        ],
        notes: [
          'Open source under MIT. Tracks Antigravity (Native and Orca), OpenAI Codex, and Claude Code with 7d / today / month / 30d / all-time views, a 14-day stacked trend chart, live 5h/weekly quota windows, and model leaderboards.',
          'Runs on external monitors without a notch using a floating pill or follow-mouse display mode.',
        ],
      },
    },
    zh: {
      summary:
        '一款住在 MacBook 刘海里的原生 SwiftUI 灵动岛：本地只读扫描全机 AI 编程日志，自动同步官方单价并计算折合 API 账单与订阅回本倍数。',
      why: [
        '同时订阅了 Antigravity、OpenAI Codex 和 Claude Code 之后，很难一眼看清自己到底用掉了多少等值的 API 费用。',
        'TokenMeter 把账单、配额和回本倍数放进 MacBook 刘海里，抬眼即看，同时所有对话日志都只留在本机。',
      ],
      problem: [
        '三家的本地日志格式各不相同：Antigravity 是 SQLite + Protobuf，Claude Code 是 JSONL，Codex 还有经 Zstandard 压缩的 `.jsonl.zst` 归档。',
        '在 Orca 里使用 Antigravity 时，会话分散在动态生成的 32 位 hash 工作区目录下，常规监控工具几乎完全扫不到。',
        '流式分片如果不做精确去重会导致 Token 虚高，手动维护模型单价与套餐档位也很容易过期。',
        '即便本地日志达到数 GB，刷新也必须足够快、足够安静，并且兼容没有刘海的外接显示器。',
      ],
      system: {
        intro:
          'TokenMeter 用同一套本地只读扫描引擎，同时驱动三段式原生 SwiftUI 刘海界面和终端账单命令。',
        layers: [
          {
            title: '三段式灵动岛 UI',
            body: '`NotchWindowController`、`DynamicIslandView` 和 `NotchShape` 实现常驻刘海胶囊、悬停预览卡与完整深色 OLED 面板，并支持多屏自适应与外接屏悬浮。',
          },
          {
            title: '统计与定价引擎',
            body: '`UsageStore`、`PricingCatalog`、`PricingSyncService` 和 `SubscriptionDetector` 负责快照汇总、每 24 小时同步 OpenRouter/LiteLLM 公开单价，以及自动识别本机套餐档位。',
          },
          {
            title: '本地只读扫描器',
            body: '`AntigravityScanner`、`ClaudeCodeScanner`、`CodexScanner` 和 `OrcaQuotaScanner` 以只读方式解析 WAL-safe SQLite/Protobuf、JSONL、`.jsonl.zst` 归档与本机配额采样。',
          },
          {
            title: 'CLI 与自动更新',
            body: '`TokenMeter --audit` 共用同一引擎在终端输出完整账单；安装包经 Apple Developer ID 签名公证，内置 Sparkle 2 EdDSA 更新。',
          },
        ],
      },
      implementation: [
        {
          title: '自动发现 Orca 与原生工作区',
          body: '同时递归扫描原生 `~/.gemini/antigravity/conversations/*.db` 与 Orca 动态工作区 `~/Library/Application Support/orca/agy-sessions/*/conversations/*.db`，以 WAL-safe 只读方式解析 SQLite 和 Protobuf，并列拆解 Orca 与原生用量。',
        },
        {
          title: '极速 mmap 引擎与文件指纹缓存',
          body: 'C 级字节扫描配合持久化文件指纹缓存，数 GB 本地日志热刷新仅需约 0.6 秒。',
        },
        {
          title: '精确去重与 Zstd 归档解压',
          body: 'Claude Code 按 `(message.id, requestId)` 去重流式分片；Codex 内置 `libzstd` 原生流式解压 `.jsonl.zst`，按 rollout 文件跨目录去重并扣减缓存 Token。',
        },
        {
          title: '单价自动同步与套餐识别',
          body: '每 24 小时自动从 OpenRouter（失败回退 LiteLLM）拉取公开 API 单价并缓存在本地，支持 `pricing.json` 手动覆写；离线只读解析 `~/.codex/auth.json` 与 `~/.claude.json` 识别当前订阅档位。',
        },
        {
          title: '签名公证分发与 Sparkle 2',
          body: '提供 Apple Developer ID 签名并公证的 DMG 直链与 GitHub Releases 下载，后续通过签名 EdDSA `appcast.xml` 在应用内一键升级。',
        },
      ],
      decisions: [
        {
          title: '100% 本地只读解析，零遥测',
          body: '所有对话日志、Token、提示词与凭证绝不离开本机。唯一的外网请求是每 24 小时向公开价目接口发起一次只读 GET，无统计埋点、无后端服务。',
        },
        {
          title: '原生 SwiftUI 刘海几何',
          body: '使用浮动 `NSPanel` 与凹耳 `NotchShape` 几何贴合 MacBook 硬件刘海，保持轻量与丝滑，同时优雅适配无刘海外接屏。',
        },
        {
          title: '动态发现而非写死路径',
          body: '递归发现 Orca 动态 hash 目录，新建工作区无需用户手填路径即可自动纳入统计。',
        },
        {
          title: '界面与 CLI 共用一套引擎',
          body: 'OLED 抽屉与 `TokenMeter --audit` 共用同一扫描与计价管线，确保刘海里和终端里的数字完全一致。',
        },
      ],
      result: {
        facts: [
          { label: '版本', value: 'v1.1.0' },
          { label: '平台', value: 'macOS 14+ · 原生 SwiftUI' },
          { label: '协议与分发', value: 'MIT · Apple 公证' },
        ],
        notes: [
          'MIT 协议开源，覆盖 Antigravity（原生 + Orca）、OpenAI Codex 与 Claude Code，支持 7 天 / 今日 / 本月 / 30 天 / 全部视图切换、14 天堆叠趋势图、5h/周配额窗口与模型排行。',
          '外接显示器无刘海时可切换为顶部居中悬浮胶囊或跟随鼠标屏幕。',
        ],
      },
    },
  },
};

export default tokenMeter;
