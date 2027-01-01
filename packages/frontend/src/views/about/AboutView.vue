<script setup lang="ts">
import { computed, onMounted, ref, inject, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { NGrid, NGi, NStatistic, NIcon } from 'naive-ui';
import {
    LayoutGrid,
    List,
    ChartNoAxesColumnIncreasing,
    Globe2,
    Info,
    CloudDownload,
    Newspaper,
    Search,
    Share2,
    AtSign
} from 'lucide-vue-next';

import { getArticleCount } from '@/api/article.ts';
import { getPasteCount } from '@/api/paste.ts';
import Card from '@/components/Card.vue';
import CardTitle from '@/components/CardTitle.vue';
import { uiThemeKey } from '@/styles/theme/themeKeys.ts';
import type { ApiResponse } from '@/types/common';

const themeVars = inject(uiThemeKey)!;
const { t } = useI18n();

// MUST equal `foundDate` in App.vue. See spec/about-page.spec.md §3.5 / §6.4.
const FOUNDING_DATE = new Date('2025-02-12T00:00:00Z').getTime();
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// null = still loading or failed; the statistic shows a dash instead of a misleading zero.
const articleCount = ref<number | null>(null);
const pasteCount = ref<number | null>(null);
const daysInOperation = ref(Math.floor((Date.now() - FOUNDING_DATE) / MS_PER_DAY));

const REPO_URL = 'https://github.com/laikit-dev/luogu-saver';

const features = computed(() => [
    {
        icon: Newspaper,
        label: t('home.about.features.archiveLabel'),
        desc: t('home.about.features.archiveDesc')
    },
    {
        icon: Search,
        label: t('home.about.features.searchLabel'),
        desc: t('home.about.features.searchDesc')
    },
    {
        icon: Share2,
        label: t('home.about.features.plazaLabel'),
        desc: t('home.about.features.plazaDesc')
    },
    {
        icon: AtSign,
        label: t('home.about.features.profileLabel'),
        desc: t('home.about.features.profileDesc')
    }
]);

async function loadCount(
    request: () => Promise<ApiResponse<{ count: number }>>,
    target: Ref<number | null>
) {
    try {
        const response = await request();
        if (response.code === 200) target.value = response.data.count;
    } catch {
        // The dash placeholder already communicates the failure.
    }
}

onMounted(() => {
    void loadCount(getArticleCount, articleCount);
    void loadCount(getPasteCount, pasteCount);
});
</script>

<template>
    <div class="about-view">
        <CardTitle :title="t('home.about.title')" :icon="Info" />

        <Card :icon="LayoutGrid" :title="t('home.about.introTitle')" class="about-card">
            <p class="about-paragraph">
                {{ t('home.about.introBody') }}
            </p>
        </Card>

        <Card
            :icon="ChartNoAxesColumnIncreasing"
            :title="t('home.about.statsTitle')"
            class="about-card"
        >
            <n-grid :x-gap="20" :y-gap="20" cols="1 s:3" responsive="screen">
                <n-gi>
                    <n-statistic :label="t('home.about.daysRunning')" :value="daysInOperation" />
                </n-gi>
                <n-gi>
                    <n-statistic
                        :label="t('home.about.archivedArticles')"
                        :value="articleCount ?? '—'"
                    />
                </n-gi>
                <n-gi>
                    <n-statistic
                        :label="t('home.about.archivedPastes')"
                        :value="pasteCount ?? '—'"
                    />
                </n-gi>
            </n-grid>
        </Card>

        <Card :icon="List" :title="t('home.about.featuresTitle')" class="about-card">
            <ul class="feature-list">
                <li v-for="feature in features" :key="feature.label" class="feature-item">
                    <n-icon
                        size="20"
                        :component="feature.icon"
                        :color="themeVars.primaryColor"
                        class="feature-icon"
                    />
                    <div class="feature-text">
                        <span class="feature-label">{{ feature.label }}</span>
                        <span class="feature-desc">{{ feature.desc }}</span>
                    </div>
                </li>
            </ul>
        </Card>

        <Card :icon="Globe2" :title="t('home.about.openSourceTitle')" class="about-card">
            <p class="about-paragraph">
                {{ t('home.about.openSourceBody') }}
            </p>
            <a
                class="about-link"
                :href="REPO_URL"
                target="_blank"
                rel="noopener noreferrer"
                :style="{ color: themeVars.primaryColor }"
            >
                <n-icon size="18" :component="Globe2" />
                <span>{{ REPO_URL }}</span>
            </a>
        </Card>

        <Card :icon="CloudDownload" :title="t('home.about.disclaimerTitle')" class="about-card">
            <ul class="disclaimer-list">
                <li>{{ t('home.about.disclaimer1') }}</li>
                <li>{{ t('home.about.disclaimer2') }}</li>
                <li>{{ t('home.about.disclaimer3') }}</li>
            </ul>
        </Card>
    </div>
</template>

<style scoped>
.about-view {
    max-width: 1220px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--ui-section-gap);
}

.about-paragraph {
    margin: 0;
    line-height: 1.8;
    font-size: 15px;
    color: var(--ui-text-color);
}

.feature-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--ui-space-4);
}
@media (max-width: 768px) {
    .feature-list {
        grid-template-columns: 1fr;
    }
}
.feature-item {
    display: flex;
    align-items: flex-start;
    gap: var(--ui-control-gap);
}
.feature-icon {
    flex-shrink: 0;
    margin-top: 2px;
}
.feature-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
}
.feature-label {
    font-weight: 600;
    font-size: 14px;
}
.feature-desc {
    line-height: 1.5;
    color: var(--ui-secondary-text-color);
}

.about-link {
    display: inline-flex;
    align-items: center;
    gap: var(--ui-inline-gap);
    margin-top: var(--ui-space-3);
    font-size: 14px;
    word-break: break-all;
    text-decoration: none;
}
.about-link:hover {
    text-decoration: underline;
}

.disclaimer-list {
    margin: 0;
    padding-left: var(--ui-space-5);
    display: flex;
    flex-direction: column;
    gap: var(--ui-inline-gap);
}
.disclaimer-list li {
    line-height: 1.7;
    color: var(--ui-secondary-text-color);
}
</style>
