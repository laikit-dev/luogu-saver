export type ArticleTagDomain = 'algorithm' | 'contest' | 'genre' | 'engineering';

export interface ArticleTagDefinition {
    tag: string;
    domain: ArticleTagDomain;
    pattern: RegExp;
    aliases?: readonly string[];
    categoryBoost?: readonly number[];
}

export interface ArticleTaggingInput {
    title?: string | null;
    summary?: string | null;
    content?: string | null;
    category?: number | null;
    solutionForPid?: string | null;
}

export interface ScoredArticleTag {
    tag: string;
    score: number;
}

export const MAX_ARTICLE_TAGS = 5;
export const BODY_TAG_SCAN_CHARS = 2000;
export const MIN_BODY_MATCH_COUNT = 2;

const SOLUTION_CATEGORY = 2;
const REJECTED_TAG_SENTINELS = new Set(['none', '无', 'null', 'n/a', '暂无']);
const LEADING_HASH_RE = /^#+/;
const WRAPPER_PAIR_RE =
    /^(?:"([^"]*)"|'([^']*)'|`([^`]*)`|「([^」]*)」|【([^】]*)】|\[([^\]]*)\])$/;

export const ARTICLE_TAG_TAXONOMY: readonly ArticleTagDefinition[] = [
    // Algorithm & Data Structure
    {
        tag: '动态规划',
        domain: 'algorithm',
        pattern: /\bdp\b|动规|动态规划|状压|数位\s*dp|区间\s*dp|斜率优化/i,
        aliases: ['dp', '动规', '状压dp', '树形dp', '数位dp', '区间dp'],
        categoryBoost: [2, 4]
    },
    {
        tag: '线段树',
        domain: 'algorithm',
        pattern: /线段树|吉司机|主席树|可持久化线段树|\bzkw\b/i,
        aliases: ['主席树', '可持久化线段树', 'zkw线段树'],
        categoryBoost: [2, 4]
    },
    {
        tag: '树状数组',
        domain: 'algorithm',
        pattern: /树状数组|\bbit\b|\bfenwick\b/i,
        aliases: ['fenwick'],
        categoryBoost: [2, 4]
    },
    {
        tag: '最短路',
        domain: 'algorithm',
        pattern: /最短路|dijkstra|spfa|floyd|bellman-?ford|0-?1\s*bfs/i,
        aliases: ['dijkstra', 'spfa', 'floyd'],
        categoryBoost: [2, 4]
    },
    {
        tag: '最小生成树',
        domain: 'algorithm',
        pattern: /最小生成树|\bmst\b|kruskal|prim/i,
        aliases: ['mst', 'kruskal', 'prim'],
        categoryBoost: [2, 4]
    },
    {
        tag: '二分图',
        domain: 'algorithm',
        pattern: /二分图|匈牙利算法|km\s*算法|二分图匹配/i,
        categoryBoost: [2, 4]
    },
    {
        tag: '图论',
        domain: 'algorithm',
        pattern:
            /图论|shortest\s*path|dijkstra|spfa|tarjan|拓扑排序|二分图|最小生成树|强连通|双连通/i,
        aliases: ['tarjan', '拓扑排序'],
        categoryBoost: [2, 4]
    },
    {
        tag: '树上问题',
        domain: 'algorithm',
        pattern: /树链剖分|树剖|\blca\b|点分治|树形\s*dp|虚树|重链剖分|树的重心|树的直径/i,
        aliases: ['树剖', '树链剖分', 'lca', '点分治', '虚树'],
        categoryBoost: [2, 4]
    },
    {
        tag: '网络流',
        domain: 'algorithm',
        pattern: /网络流|最大流|费用流|dinic|最小割/i,
        aliases: ['最大流', '费用流', '最小割', 'dinic'],
        categoryBoost: [2, 4]
    },
    {
        tag: '数论',
        domain: 'algorithm',
        pattern: /数论|莫比乌斯|欧拉筛|线性筛|同余|中国剩余定理|\bcrt\b|exgcd|原根|费马小定理/i,
        aliases: ['莫比乌斯反演', 'crt', 'exgcd'],
        categoryBoost: [2, 4]
    },
    {
        tag: '字符串',
        domain: 'algorithm',
        pattern:
            /字符串|\bkmp\b|ac\s*自动机|后缀自动机|\bsam\b|后缀数组|\bsa\b|manacher|\btrie\b|字典树|\bz\s*函数/i,
        aliases: ['kmp', 'sam', '后缀自动机', 'ac自动机', 'trie', 'manacher'],
        categoryBoost: [2, 4]
    },
    {
        tag: '平衡树',
        domain: 'algorithm',
        pattern: /平衡树|\bfhq\b|treap|splay|红黑树|替罪羊树/i,
        aliases: ['fhq', 'treap', 'splay'],
        categoryBoost: [2, 4]
    },
    {
        tag: '多项式',
        domain: 'algorithm',
        pattern: /多项式|\bfft\b|\bntt\b|生成函数|拉格朗日插值|\bfwt\b/i,
        aliases: ['fft', 'ntt', 'fwt', '生成函数'],
        categoryBoost: [2, 4]
    },
    {
        tag: '概率期望',
        domain: 'algorithm',
        pattern: /概率|期望|马尔可夫|期望\s*dp/i,
        aliases: ['概率', '期望'],
        categoryBoost: [2, 4]
    },
    {
        tag: '博弈论',
        domain: 'algorithm',
        pattern: /博弈|sg\s*函数|\bnim\b/i,
        aliases: ['sg函数', 'nim'],
        categoryBoost: [2, 4]
    },
    {
        tag: '计算几何',
        domain: 'algorithm',
        pattern: /计算几何|凸包|半平面交|旋转卡壳/i,
        aliases: ['凸包'],
        categoryBoost: [2, 4]
    },
    {
        tag: '分块与莫队',
        domain: 'algorithm',
        pattern: /分块|莫队|根号分治/i,
        aliases: ['分块', '莫队', '根号分治'],
        categoryBoost: [2, 4]
    },
    {
        tag: '搜索与剪枝',
        domain: 'algorithm',
        pattern: /\bdfs\b|\bbfs\b|启发式搜索|迭代加深|折半搜索|\ba\*\b|\bida\*\b/i,
        aliases: ['dfs', 'bfs', '搜索'],
        categoryBoost: [2, 4]
    },
    {
        tag: '贪心与二分',
        domain: 'algorithm',
        pattern: /贪心|二分答案|二分查找|三分/i,
        aliases: ['贪心', '二分', '二分答案'],
        categoryBoost: [2, 4]
    },
    {
        tag: '组合数学',
        domain: 'algorithm',
        pattern: /组合数学|容斥|二项式反演|卡特兰|斯特林/i,
        aliases: ['容斥原理', '卡特兰数'],
        categoryBoost: [2, 4]
    },
    {
        tag: '线性代数',
        domain: 'algorithm',
        pattern: /线性代数|矩阵乘法|矩阵快速幂|高斯消元|线性基|行列式/i,
        aliases: ['矩阵乘法', '高斯消元', '线性基'],
        categoryBoost: [2, 4]
    },
    {
        tag: '构造',
        domain: 'algorithm',
        pattern: /构造题|构造方案|ad-?hoc|构造/i,
        categoryBoost: [2, 4]
    },
    {
        tag: '模拟',
        domain: 'algorithm',
        pattern: /大模拟|模拟赛|模拟题|模拟/i,
        categoryBoost: [2]
    },
    {
        tag: '数据结构',
        domain: 'algorithm',
        pattern: /数据结构|并查集|单调栈|单调队列|堆|st\s*表|笛卡尔树/i,
        aliases: ['并查集', '单调栈', '单调队列', 'st表'],
        categoryBoost: [2, 4]
    },
    {
        tag: '数学',
        domain: 'algorithm',
        pattern: /微积分|多项式|不等式|数学证明|数论|线性代数|微元法/i,
        categoryBoost: [4, 6]
    },

    // Contests & Platforms
    {
        tag: 'NOIP',
        domain: 'contest',
        pattern: /\bnoip\b/i,
        categoryBoost: [1, 5]
    },
    {
        tag: 'NOI',
        domain: 'contest',
        pattern: /\bnoi\b(?!p)/i,
        categoryBoost: [1, 5]
    },
    {
        tag: 'CSP-J',
        domain: 'contest',
        pattern: /\bcsp-?j\b/i,
        categoryBoost: [1, 5]
    },
    {
        tag: 'CSP-S',
        domain: 'contest',
        pattern: /\bcsp-?s\b/i,
        categoryBoost: [1, 5]
    },
    {
        tag: 'CSP',
        domain: 'contest',
        pattern: /\bcsp(?:-[js])?\b/i,
        categoryBoost: [1, 5]
    },
    {
        tag: '省选',
        domain: 'contest',
        pattern: /省选|联合省选/i,
        categoryBoost: [1, 5]
    },
    {
        tag: 'ICPC / XCPC',
        domain: 'contest',
        pattern: /\b(?:icpc|ccpc|xcpc)\b/i,
        aliases: ['icpc', 'ccpc', 'xcpc'],
        categoryBoost: [1, 5]
    },
    {
        tag: 'Codeforces',
        domain: 'contest',
        pattern: /codeforces|\bcf\s*\d+/i,
        aliases: ['cf'],
        categoryBoost: [1, 2]
    },
    {
        tag: 'AtCoder',
        domain: 'contest',
        pattern: /atcoder|\b(?:abc|arc|agc)\s*\d+/i,
        aliases: ['at', 'abc', 'arc', 'agc'],
        categoryBoost: [1, 2]
    },
    {
        tag: 'USACO',
        domain: 'contest',
        pattern: /\busaco\b/i,
        categoryBoost: [1, 2]
    },
    {
        tag: 'UVA',
        domain: 'contest',
        pattern: /\buva\s*\d+\b/i,
        categoryBoost: [2]
    },
    {
        tag: 'SPOJ',
        domain: 'contest',
        pattern: /\bspoj\b|\bsp\d+\b/i,
        categoryBoost: [2]
    },
    {
        tag: 'IOI',
        domain: 'contest',
        pattern: /\bioi\b/i,
        categoryBoost: [1, 5]
    },

    // Genre & Scene
    {
        tag: '题解',
        domain: 'genre',
        pattern: /题解|解法|思路分析/i,
        aliases: ['solution'],
        categoryBoost: [2]
    },
    {
        tag: '游记',
        domain: 'genre',
        pattern: /游记|寄录|面基/i,
        categoryBoost: [5]
    },
    {
        tag: '退役记',
        domain: 'genre',
        pattern: /退役记|退役感言|afo\b|退役/i,
        aliases: ['afo', '退役'],
        categoryBoost: [5, 8]
    },
    {
        tag: '模板整理',
        domain: 'genre',
        pattern: /模板|板子|缺省源|快读/i,
        aliases: ['模板', '板子'],
        categoryBoost: [3, 4]
    },
    {
        tag: '题单与总结',
        domain: 'genre',
        pattern: /题单|做题记录|刷题记录|杂题选讲|杂题/i,
        aliases: ['题单', '刷题记录', '做题记录'],
        categoryBoost: [1, 4]
    },
    {
        tag: '学习笔记',
        domain: 'genre',
        pattern: /学习笔记|知识点总结|入门教程|浅谈/i,
        aliases: ['笔记'],
        categoryBoost: [4, 6]
    },
    {
        tag: '错题复盘',
        domain: 'genre',
        pattern: /错题|复盘|坑点|常见错误|挂分/i,
        aliases: ['复盘', '总结'],
        categoryBoost: [1]
    },
    {
        tag: '文化课',
        domain: 'genre',
        pattern: /文化课|\bwhk\b|高考|中考|期中|期末|月考/i,
        aliases: ['whk'],
        categoryBoost: [6]
    },
    {
        tag: '闲话',
        domain: 'genre',
        pattern: /闲话|随笔|碎碎念|吐槽/i,
        categoryBoost: [8]
    },
    {
        tag: '赛事总结',
        domain: 'genre',
        pattern: /赛后总结|比赛总结|模拟赛总结|打铁|银牌|金牌/i,
        categoryBoost: [1, 5]
    },

    // Engineering & Tooling
    {
        tag: 'C++',
        domain: 'engineering',
        pattern: /c\+\+|\bcpp\b|\bstl\b|g\+\+|clang\+\+/i,
        aliases: ['cpp', 'stl', 'c++17', 'c++20'],
        categoryBoost: [3]
    },
    {
        tag: 'Python',
        domain: 'engineering',
        pattern: /\bpython\b|\bpypy\b|\bpip\b/i,
        aliases: ['py'],
        categoryBoost: [3]
    },
    {
        tag: 'Java',
        domain: 'engineering',
        pattern: /\bjava\b|\bjvm\b|\bspring\b/i,
        categoryBoost: [3]
    },
    {
        tag: 'Rust',
        domain: 'engineering',
        pattern: /\brust\b|\bcargo\b/i,
        categoryBoost: [3]
    },
    {
        tag: 'Go',
        domain: 'engineering',
        pattern: /\bgolang\b|\bgo\s+语言\b/i,
        aliases: ['golang'],
        categoryBoost: [3]
    },
    {
        tag: '前端开发',
        domain: 'engineering',
        pattern: /前端|\bvue\b|\breact\b|typescript|javascript|\bcss\b|\bhtml\b/i,
        aliases: ['前端', 'typescript', 'javascript', 'vue', 'react'],
        categoryBoost: [3]
    },
    {
        tag: '后端开发',
        domain: 'engineering',
        pattern: /后端|node\.?js|\bexpress\b|\bkoa\b|\bfastapi\b|微服务|api\s*设计/i,
        aliases: ['后端', 'nodejs'],
        categoryBoost: [3]
    },
    {
        tag: '数据库',
        domain: 'engineering',
        pattern: /数据库|\bmysql\b|\bpostgres|\bredis\b|\bsqlite\b|\bmongodb\b/i,
        aliases: ['mysql', 'redis', 'sql'],
        categoryBoost: [3]
    },
    {
        tag: 'Linux / 运维',
        domain: 'engineering',
        pattern: /\blinux\b|\bdocker\b|\bnginx\b|\bubuntu\b|\barchlinux\b|\bssh\b/i,
        aliases: ['linux', 'docker', 'nginx'],
        categoryBoost: [3]
    },
    {
        tag: 'AI / 大模型',
        domain: 'engineering',
        pattern: /\bllm\b|大模型|机器学习|深度学习|神经网络|transformer|\bchatgpt\b/i,
        aliases: ['ai', 'llm', '大模型', '深度学习'],
        categoryBoost: [3]
    },
    {
        tag: '计算机底层',
        domain: 'engineering',
        pattern: /操作系统|编译原理|计算机网络|汇编|体系结构|内存模型/i,
        categoryBoost: [3, 4]
    },
    {
        tag: 'LaTeX',
        domain: 'engineering',
        pattern: /\blatex\b|\bkatex\b|\bmathjax\b/i,
        aliases: ['katex'],
        categoryBoost: [3]
    },
    {
        tag: '工具教程',
        domain: 'engineering',
        pattern: /\bvscode\b|\bgit\b|\bgithub\b|配置教程|安装教程|油猴|脚本/i,
        aliases: ['git', 'github', 'vscode'],
        categoryBoost: [3]
    }
];

export const ARTICLE_TAG_NAMES: readonly string[] = ARTICLE_TAG_TAXONOMY.map(entry => entry.tag);

const CANONICAL_TAG_LOOKUP = new Map<string, string>();
for (const entry of ARTICLE_TAG_TAXONOMY) {
    CANONICAL_TAG_LOOKUP.set(entry.tag.toLowerCase(), entry.tag);
    CANONICAL_TAG_LOOKUP.set(entry.tag.replace(/\s+/g, '').toLowerCase(), entry.tag);
    for (const alias of entry.aliases ?? []) {
        const lowerAlias = alias.trim().toLowerCase();
        if (lowerAlias) {
            CANONICAL_TAG_LOOKUP.set(lowerAlias, entry.tag);
            CANONICAL_TAG_LOOKUP.set(lowerAlias.replace(/\s+/g, ''), entry.tag);
        }
    }
}

function countNonOverlappingMatches(text: string, pattern: RegExp): number {
    if (!text) return 0;
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const globalRe = new RegExp(pattern.source, flags);
    let count = 0;
    let match: RegExpExecArray | null;
    while ((match = globalRe.exec(text)) !== null) {
        count += 1;
        if (count >= MIN_BODY_MATCH_COUNT) return count;
        if (match[0].length === 0) {
            globalRe.lastIndex += 1;
        }
    }
    return count;
}

/**
 * Normalizes a candidate tag string to its controlled canonical name, or returns `null`
 * if it is not in the curated taxonomy whitelist.
 */
export function canonicalizeTag(raw: string): string | null {
    let normalized = (raw ?? '').trim().replace(LEADING_HASH_RE, '').trim();
    const wrapped = WRAPPER_PAIR_RE.exec(normalized);
    if (wrapped) {
        normalized = (wrapped.slice(1).find(Boolean) ?? '').trim();
    }
    if (!normalized) return null;

    const lower = normalized.toLowerCase();
    if (REJECTED_TAG_SENTINELS.has(lower)) return null;

    return (
        CANONICAL_TAG_LOOKUP.get(lower) ??
        CANONICAL_TAG_LOOKUP.get(lower.replace(/\s+/g, '')) ??
        null
    );
}

/**
 * Scores candidate controlled tags from article metadata and content prefix using
 * deterministic weighted signals without calling any LLM.
 */
export function scoreArticleTagsByRules(input: ArticleTaggingInput): ScoredArticleTag[] {
    const title = (input.title ?? '').trim();
    const summary = (input.summary ?? '').trim();
    const contentPrefix = (input.content ?? '').slice(0, BODY_TAG_SCAN_CHARS);
    const pid = (input.solutionForPid ?? '').trim();
    const category = typeof input.category === 'number' ? input.category : null;

    const pidBoost = new Map<string, number>();
    if (pid.length > 0) {
        if (/^CF/i.test(pid)) pidBoost.set('Codeforces', 3);
        else if (/^AT_/i.test(pid)) pidBoost.set('AtCoder', 3);
        else if (/^UVA/i.test(pid)) pidBoost.set('UVA', 2);
        else if (/^SP\d/i.test(pid)) pidBoost.set('SPOJ', 2);
    }

    const scored: ScoredArticleTag[] = [];
    for (const entry of ARTICLE_TAG_TAXONOMY) {
        let score = 0;
        if (title && entry.pattern.test(title)) {
            score += 3;
        }
        if (summary && entry.pattern.test(summary)) {
            score += 2;
        }
        if (
            contentPrefix &&
            countNonOverlappingMatches(contentPrefix, entry.pattern) >= MIN_BODY_MATCH_COUNT
        ) {
            score += 1;
        }

        const platformSignal = pidBoost.get(entry.tag) ?? 0;
        score += platformSignal;

        if (entry.tag === '题解') {
            if (category === SOLUTION_CATEGORY || pid.length > 0) {
                score += 2;
            }
        } else if (score > 0 && category !== null && entry.categoryBoost?.includes(category)) {
            score += 1;
        }

        if (score >= 2) {
            scored.push({ tag: entry.tag, score });
        }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored;
}

/**
 * Extracts up to `maxTags` canonical tags from deterministic rule scoring.
 */
export function extractArticleTagsByRules(
    input: ArticleTaggingInput,
    maxTags: number = MAX_ARTICLE_TAGS
): string[] {
    const cap = Math.max(0, Math.floor(maxTags));
    if (cap === 0) return [];
    return scoreArticleTagsByRules(input)
        .slice(0, cap)
        .map(item => item.tag);
}

/**
 * Combines rule-engine scores and LLM-proposed tags while preserving high-confidence
 * deterministic signals first and filtering LLM candidates through `canonicalizeTag`.
 */
export function mergeArticleTags(
    ruleScores: readonly ScoredArticleTag[],
    llmTags: readonly string[],
    maxTags: number = MAX_ARTICLE_TAGS
): string[] {
    const cap = Math.max(0, Math.floor(maxTags));
    if (cap === 0) return [];

    const result: string[] = [];
    const seen = new Set<string>();
    const add = (tag: string | null) => {
        if (!tag || seen.has(tag) || result.length >= cap) return;
        seen.add(tag);
        result.push(tag);
    };

    for (const item of ruleScores) {
        if (item.score >= 3) add(canonicalizeTag(item.tag));
    }
    for (const raw of llmTags) {
        add(canonicalizeTag(raw));
    }
    for (const item of ruleScores) {
        if (item.score >= 2) add(canonicalizeTag(item.tag));
    }

    return result;
}
