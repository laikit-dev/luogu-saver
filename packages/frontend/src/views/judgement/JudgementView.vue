<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router';
import { isCancel } from 'axios';
import {
    NAlert,
    NButton,
    NConfigProvider,
    NDatePicker,
    NEmpty,
    NIcon,
    NInput,
    NInputNumber,
    NModal,
    NPagination,
    NPopover,
    NSelect,
    NSpin,
    NTag
} from 'naive-ui';
import {
    ArrowLeft,
    Filter,
    Hammer,
    Hash,
    LayoutGrid,
    RefreshCw,
    RotateCcw,
    Search,
    SlidersHorizontal,
    User
} from 'lucide-vue-next';
import Card from '@/components/Card.vue';
import CardTitle from '@/components/CardTitle.vue';
import JudgementCard from '@/components/JudgementCard.vue';
import JudgementTable from '@/components/JudgementTable.vue';
import LuoguSourceButton from '@/components/LuoguSourceButton.vue';
import JudgementPermissionFilters from './JudgementPermissionFilters.vue';
import JudgementDisplayOptionsPanel from './JudgementDisplayOptions.vue';
import { getJudgements, type JudgementItem } from '@/api/judgement.ts';
import { serializeJudgementParams, type JudgementQueryParams } from '@/api/judgement-query.ts';
import { JUDGEMENT_DISPLAY_OPTIONS_STORAGE_KEY } from '@/utils/constants.ts';
import {
    groupJudgementsForCards,
    judgementPermissions,
    type JudgementDisplayOptions
} from '@/utils/judgement.ts';
import { requestErrorMessage, resolveBackendMessage } from '@/utils/request.ts';
import { useLocalStorage } from '@/composables/useLocalStorage.ts';
import { useLocale } from '@/composables/useLocale.ts';
import {
    JUDGEMENT_UID_HISTORY_STATE,
    readJudgementRoute,
    writeJudgementRoute,
    type JudgementFilters
} from './judgementRouteQuery.ts';
import { readJudgementScroll, restoreJudgementScroll } from './judgementScroll.ts';

const { t } = useI18n();
const { naiveDateLocale } = useLocale();
const route = useRoute();
const router = useRouter();
const routeState = computed(() => readJudgementRoute(route.query));
const page = computed(() => routeState.value.page);
const limit = computed(() => routeState.value.limit);
const canReturnFromUid = computed(
    () =>
        Boolean(routeState.value.filters.uid?.length) &&
        router.options.history.state[JUDGEMENT_UID_HISTORY_STATE] === true
);

function returnToPreviousPage() {
    router.back();
}

let pendingScroll: ReturnType<typeof readJudgementScroll>;
const stopListeningForHistory = router.options.history.listen((to, _from, { direction }) => {
    pendingScroll = direction === 'back' ? readJudgementScroll(to) : undefined;
});

const pageSizeOptions = computed(() =>
    [...new Set([20, 50, 100, 200, 500, limit.value])]
        .sort((a, b) => a - b)
        .map(value => ({
            label: t(
                displayLayout.value === 'card'
                    ? 'judgement.filters.pageSizeCard'
                    : 'judgement.filters.pageSizeRow',
                { value }
            ),
            value
        }))
);

type ExpandedPanel = 'permissions' | 'display' | null;

const loading = ref(false);
const errorMessage = ref<string | null>(null);
const judgements = shallowRef<JudgementItem[]>([]);
const cardGroups = computed(() => groupJudgementsForCards(judgements.value));
const total = ref(0);
const expandedPanel = ref<ExpandedPanel>(null);
const filterUid = ref<number | null>(null);
const filterName = ref('');
const filterReason = ref('');
const filterTimeRange = ref<[number, number] | null>(null);
const filterRevPerm = ref<number[]>([]);
const filterAddPerm = ref<number[]>([]);
const filterNoPerm = ref(false);
const mobileMedia = window.matchMedia('(max-width: 767px)');
const mobileViewport = ref(mobileMedia.matches);
let latestRequestId = 0;
let lastFetchedAt = 0;
let refreshTimer: ReturnType<typeof setInterval> | null = null;

const defaultDisplayOptions: JudgementDisplayOptions = {
    avatar: true,
    reason: true,
    time: true,
    badge: false,
    ccf: true,
    xcpc: true
};
const savedDisplayOptions = useLocalStorage(
    JUDGEMENT_DISPLAY_OPTIONS_STORAGE_KEY,
    defaultDisplayOptions
);
const displayOptions = ref({ ...defaultDisplayOptions, ...(savedDisplayOptions.value ?? {}) });
const displayLayout = computed({
    get() {
        if (routeState.value.view) return routeState.value.view;
        const layout = displayOptions.value.layout;
        if (layout === 'card' || layout === 'table') return layout;
        return mobileViewport.value ? 'card' : 'table';
    },
    set(layout: 'card' | 'table') {
        if (routeState.value.view) {
            if (layout !== routeState.value.view) void updateRoute({ page: 1, view: layout });
        } else {
            displayOptions.value.layout = layout;
        }
    }
});

function updateViewport(event: MediaQueryListEvent) {
    mobileViewport.value = event.matches;
}

watch(
    displayOptions,
    value => {
        savedDisplayOptions.value = { ...value };
    },
    { deep: true }
);

const permissionList = computed(() =>
    Object.entries(judgementPermissions)
        .filter(([, label]) => !label.startsWith('未知权限'))
        .map(([value]) => ({
            value: Number(value),
            label: t(`judgement.permissions.${value}`)
        }))
);
const permissionLabelMap = computed(
    () => new Map(permissionList.value.map(item => [item.value, item.label]))
);

function getPermissionLabel(perm: number): string {
    return permissionLabelMap.value.get(perm) ?? String(perm);
}

const dateRangeShortcuts = computed(() => ({
    [t('judgement.filters.shortcut24h')]: () => {
        const end = Date.now();
        return [end - 24 * 60 * 60 * 1000, end] as [number, number];
    },
    [t('judgement.filters.shortcut7d')]: () => {
        const end = Date.now();
        return [end - 7 * 24 * 60 * 60 * 1000, end] as [number, number];
    },
    [t('judgement.filters.shortcut30d')]: () => {
        const end = Date.now();
        return [end - 30 * 24 * 60 * 60 * 1000, end] as [number, number];
    }
}));

const permissionFilterCount = computed(
    () => filterRevPerm.value.length + filterAddPerm.value.length + (filterNoPerm.value ? 1 : 0)
);

const hasActiveFilters = computed(
    () =>
        filterUid.value !== null ||
        Boolean(filterName.value.trim()) ||
        Boolean(filterReason.value.trim()) ||
        filterTimeRange.value !== null ||
        permissionFilterCount.value > 0
);

function readFilterControls(): JudgementFilters {
    return {
        uid: filterUid.value === null ? undefined : [filterUid.value],
        name: filterName.value.trim() || undefined,
        reason: filterReason.value.trim() || undefined,
        start_time: filterTimeRange.value ? Math.floor(filterTimeRange.value[0] / 1000) : undefined,
        end_time: filterTimeRange.value ? Math.floor(filterTimeRange.value[1] / 1000) : undefined,
        rev_perm: filterRevPerm.value.length > 0 ? [...filterRevPerm.value] : undefined,
        add_perm: filterAddPerm.value.length > 0 ? [...filterAddPerm.value] : undefined,
        no_perm: filterNoPerm.value ? 1 : undefined
    };
}

function syncFilterControls(filters: JudgementFilters) {
    filterUid.value = filters.uid?.[0] ?? null;
    filterName.value = filters.name ?? '';
    filterReason.value = filters.reason ?? '';
    filterTimeRange.value =
        filters.start_time !== undefined && filters.end_time !== undefined
            ? [filters.start_time * 1000, filters.end_time * 1000]
            : null;
    filterRevPerm.value = filters.rev_perm ?? [];
    filterAddPerm.value = filters.add_perm ?? [];
    filterNoPerm.value = filters.no_perm === 1;
}

watch(
    () => serializeJudgementParams(routeState.value.filters),
    () => syncFilterControls(routeState.value.filters),
    { immediate: true }
);

async function updateRoute(changes: Partial<ReturnType<typeof readJudgementRoute>>) {
    const failure = await router.replace({
        name: 'judgement',
        query: writeJudgementRoute({ ...routeState.value, ...changes }),
        hash: route.hash
    });
    if (
        isNavigationFailure(failure, NavigationFailureType.duplicated) &&
        route.name === 'judgement'
    ) {
        void loadJudgements();
    }
}

function buildQueryParams(): JudgementQueryParams {
    return {
        ...routeState.value.filters,
        page: page.value,
        limit: limit.value,
        group: displayLayout.value === 'card' ? 'card' : undefined
    };
}

watch([() => route.query, displayLayout], ([query, layout], [previousQuery, previousLayout]) => {
    if (route.name !== 'judgement') return;
    if (layout !== previousLayout) {
        judgements.value = [];
        total.value = 0;
        if (query === previousQuery && page.value !== 1) {
            void updateRoute({ page: 1 });
            return;
        }
    }
    void loadJudgements();
});

let activeController: AbortController | null = null;

async function loadJudgements() {
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    const requestId = ++latestRequestId;
    loading.value = true;
    errorMessage.value = null;
    try {
        const response = await getJudgements(buildQueryParams(), controller.signal);
        if (requestId !== latestRequestId) return;
        if (response.code !== 200) {
            errorMessage.value = resolveBackendMessage(response, t('judgement.filters.loadFailed'));
            judgements.value = [];
            total.value = 0;
            return;
        }

        judgements.value = response.data.items;
        total.value = response.data.pagination.total;
        lastFetchedAt = Date.now();
        const scroll = pendingScroll;
        if (scroll?.path === route.fullPath) {
            await nextTick();
            requestAnimationFrame(() => {
                if (
                    scroll === pendingScroll &&
                    requestId === latestRequestId &&
                    scroll.path === route.fullPath
                ) {
                    pendingScroll = undefined;
                    restoreJudgementScroll(scroll);
                }
            });
        }
    } catch (error) {
        if (requestId !== latestRequestId || isCancel(error)) return;
        console.error('[JudgementView] Failed to load judgements:', error);
        errorMessage.value = requestErrorMessage(error, t('judgement.filters.loadFailed'));
        judgements.value = [];
        total.value = 0;
    } finally {
        if (requestId === latestRequestId) loading.value = false;
    }
}

function setPanelOpen(panel: Exclude<ExpandedPanel, null>, open: boolean) {
    if (open) {
        expandedPanel.value = panel;
    } else if (expandedPanel.value === panel) {
        expandedPanel.value = null;
    }
}

function updateDisplayOption(key: keyof JudgementDisplayOptions, value: boolean) {
    if (key === 'layout') return;
    displayOptions.value[key] = value;
}

function applyPermissionFilters() {
    expandedPanel.value = null;
    handleSearch();
}

function handleSearch() {
    void updateRoute({ filters: readFilterControls(), page: 1 });
}

function handleFilterClear() {
    void nextTick(handleSearch);
}

function handleReset() {
    filterUid.value = null;
    filterName.value = '';
    filterReason.value = '';
    filterTimeRange.value = null;
    filterRevPerm.value = [];
    filterAddPerm.value = [];
    filterNoPerm.value = false;
    handleSearch();
}

function removeRevPermission(perm: number) {
    filterRevPerm.value = filterRevPerm.value.filter(item => item !== perm);
    handleSearch();
}

function removeAddPermission(perm: number) {
    filterAddPerm.value = filterAddPerm.value.filter(item => item !== perm);
    handleSearch();
}

function clearNoPermission() {
    filterNoPerm.value = false;
    handleSearch();
}

function clearPermissionFilters() {
    filterRevPerm.value = [];
    filterAddPerm.value = [];
    filterNoPerm.value = false;
    handleSearch();
}

function handlePageChange(nextPage: number) {
    void updateRoute({ page: nextPage });
}

function handleLimitChange(nextLimit: number) {
    void updateRoute({ limit: nextLimit, page: 1 });
}

const paginationVisible = computed(() => total.value > limit.value);

function handleVisibilityChange() {
    if (document.visibilityState === 'visible' && Date.now() - lastFetchedAt >= 15_000) {
        void loadJudgements();
    }
}

onMounted(() => {
    mobileMedia.addEventListener('change', updateViewport);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    void loadJudgements();
    refreshTimer = setInterval(() => {
        if (document.visibilityState === 'visible') void loadJudgements();
    }, 60_000);
});

onUnmounted(() => {
    stopListeningForHistory();
    activeController?.abort();
    latestRequestId++;
    mobileMedia.removeEventListener('change', updateViewport);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (refreshTimer) clearInterval(refreshTimer);
});
</script>

<template>
    <div class="judgement-page">
        <CardTitle :title="t('judgement.title')" :icon="Hammer">
            <template #extra>
                <n-button
                    v-if="canReturnFromUid"
                    size="small"
                    secondary
                    @click="returnToPreviousPage"
                >
                    <template #icon><n-icon :component="ArrowLeft" /></template>
                    {{ t('common.actions.back') }}
                </n-button>
                <LuoguSourceButton path="/judgement" size="small" fixed-host="luogu.com.cn" />
                <n-button size="small" secondary :loading="loading" @click="loadJudgements">
                    <template #icon><n-icon :component="RefreshCw" /></template>
                    {{ t('common.actions.refresh') }}
                </n-button>
            </template>
        </CardTitle>

        <Teleport to="body">
            <n-button
                v-if="canReturnFromUid"
                class="app-floating-control judgement-history-back-action"
                :aria-label="t('judgement.filters.backPrev')"
                :title="t('judgement.filters.backPrev')"
                @click="returnToPreviousPage"
            >
                <template #icon><ArrowLeft :size="20" /></template>
            </n-button>
        </Teleport>

        <Card class="filter-card">
            <div class="filter-main-row">
                <n-input
                    v-model:value="filterReason"
                    class="filter-reason-input"
                    clearable
                    :maxlength="200"
                    :aria-label="t('judgement.filters.reasonAria')"
                    :placeholder="t('judgement.filters.reasonPlaceholder')"
                    @keydown.enter="handleSearch"
                    @clear="handleFilterClear"
                >
                    <template #prefix>
                        <n-icon :component="Search" />
                    </template>
                </n-input>
                <n-input
                    v-model:value="filterName"
                    class="filter-name-input"
                    clearable
                    :maxlength="100"
                    :aria-label="t('judgement.filters.usernameAria')"
                    :placeholder="t('judgement.filters.usernamePlaceholder')"
                    @keydown.enter="handleSearch"
                    @clear="handleFilterClear"
                >
                    <template #prefix>
                        <n-icon :component="User" />
                    </template>
                </n-input>
                <n-input-number
                    v-model:value="filterUid"
                    class="filter-uid-input"
                    :min="1"
                    :precision="0"
                    :show-button="false"
                    clearable
                    placeholder="UID"
                    :input-props="{ 'aria-label': t('judgement.filters.uidAria') }"
                    @keydown.enter="handleSearch"
                    @clear="handleFilterClear"
                >
                    <template #prefix>
                        <n-icon :component="Hash" />
                    </template>
                </n-input-number>
                <n-button type="primary" class="filter-submit-btn" @click="handleSearch">
                    <template #icon><n-icon :component="Search" /></template>
                    {{ t('judgement.filters.queryBtn') }}
                </n-button>
            </div>

            <div
                class="filter-toolbar"
                role="region"
                :aria-label="t('judgement.filters.toolbarAria')"
            >
                <n-config-provider abstract :date-locale="naiveDateLocale">
                    <n-date-picker
                        v-model:value="filterTimeRange"
                        class="filter-date-picker"
                        type="datetimerange"
                        clearable
                        :shortcuts="dateRangeShortcuts"
                        :actions="['confirm']"
                        :start-placeholder="t('judgement.filters.startPlaceholder')"
                        :end-placeholder="t('judgement.filters.endPlaceholder')"
                        @update:value="handleSearch"
                    />
                </n-config-provider>
                <n-popover
                    v-if="!mobileViewport"
                    :show="expandedPanel === 'permissions'"
                    trigger="click"
                    placement="bottom-start"
                    :show-arrow="false"
                    style="padding: 0"
                    @update:show="open => setPanelOpen('permissions', open)"
                >
                    <template #trigger>
                        <n-button
                            class="filter-toolbar-btn"
                            secondary
                            :type="
                                expandedPanel === 'permissions' || permissionFilterCount > 0
                                    ? 'primary'
                                    : 'default'
                            "
                            :aria-expanded="expandedPanel === 'permissions'"
                        >
                            <template #icon><n-icon :component="SlidersHorizontal" /></template>
                            {{
                                permissionFilterCount > 0
                                    ? t('judgement.filters.permBtnCount', {
                                          count: permissionFilterCount
                                      })
                                    : t('judgement.filters.permBtn')
                            }}
                        </n-button>
                    </template>
                    <div class="popover-panel permission-popover-panel">
                        <JudgementPermissionFilters
                            v-model:rev-perm="filterRevPerm"
                            v-model:add-perm="filterAddPerm"
                            v-model:no-perm="filterNoPerm"
                            :permission-list="permissionList"
                            :permission-filter-count="permissionFilterCount"
                            @clear="clearPermissionFilters"
                            @apply="applyPermissionFilters"
                        />
                    </div>
                </n-popover>
                <n-button
                    v-else
                    class="filter-toolbar-btn"
                    secondary
                    :type="
                        expandedPanel === 'permissions' || permissionFilterCount > 0
                            ? 'primary'
                            : 'default'
                    "
                    :aria-expanded="expandedPanel === 'permissions'"
                    @click="setPanelOpen('permissions', expandedPanel !== 'permissions')"
                >
                    <template #icon><n-icon :component="SlidersHorizontal" /></template>
                    {{
                        permissionFilterCount > 0
                            ? t('judgement.filters.permBtnCount', { count: permissionFilterCount })
                            : t('judgement.filters.permBtn')
                    }}
                </n-button>

                <n-popover
                    v-if="!mobileViewport"
                    :show="expandedPanel === 'display'"
                    trigger="click"
                    placement="bottom-start"
                    :show-arrow="false"
                    style="padding: 0"
                    @update:show="open => setPanelOpen('display', open)"
                >
                    <template #trigger>
                        <n-button
                            class="filter-toolbar-btn"
                            secondary
                            :type="expandedPanel === 'display' ? 'primary' : 'default'"
                            :aria-expanded="expandedPanel === 'display'"
                        >
                            <template #icon><n-icon :component="LayoutGrid" /></template>
                            {{ t('judgement.display.button') }}
                        </n-button>
                    </template>
                    <div class="popover-panel display-popover-panel">
                        <JudgementDisplayOptionsPanel
                            :layout="displayLayout"
                            :options="displayOptions"
                            @update:layout="val => (displayLayout = val)"
                            @update:option="updateDisplayOption"
                        />
                    </div>
                </n-popover>
                <n-button
                    v-else
                    class="filter-toolbar-btn"
                    secondary
                    :type="expandedPanel === 'display' ? 'primary' : 'default'"
                    :aria-expanded="expandedPanel === 'display'"
                    @click="setPanelOpen('display', expandedPanel !== 'display')"
                >
                    <template #icon><n-icon :component="LayoutGrid" /></template>
                    {{ t('judgement.display.button') }}
                </n-button>

                <n-modal
                    :show="mobileViewport && expandedPanel === 'permissions'"
                    preset="card"
                    :title="t('judgement.filters.permBtn')"
                    :bordered="false"
                    class="mobile-filter-popup"
                    style="width: min(440px, calc(100vw - 24px))"
                    @update:show="open => setPanelOpen('permissions', open)"
                >
                    <div class="mobile-popup-scroll">
                        <JudgementPermissionFilters
                            v-model:rev-perm="filterRevPerm"
                            v-model:add-perm="filterAddPerm"
                            v-model:no-perm="filterNoPerm"
                            :permission-list="permissionList"
                            :permission-filter-count="permissionFilterCount"
                            @clear="clearPermissionFilters"
                            @apply="applyPermissionFilters"
                        />
                    </div>
                </n-modal>

                <n-modal
                    :show="mobileViewport && expandedPanel === 'display'"
                    preset="card"
                    :title="t('judgement.display.button')"
                    :bordered="false"
                    class="mobile-filter-popup"
                    style="width: min(400px, calc(100vw - 24px))"
                    @update:show="open => setPanelOpen('display', open)"
                >
                    <div class="mobile-popup-scroll display-popover-panel">
                        <JudgementDisplayOptionsPanel
                            :layout="displayLayout"
                            :options="displayOptions"
                            @update:layout="val => (displayLayout = val)"
                            @update:option="updateDisplayOption"
                        />
                    </div>
                </n-modal>

                <div class="filter-toolbar-tail">
                    <n-select
                        class="limit-select"
                        :value="limit"
                        :options="pageSizeOptions"
                        :input-props="{ 'aria-label': t('judgement.filters.pageSizeAria') }"
                        @update:value="handleLimitChange"
                    />
                    <n-button
                        v-if="hasActiveFilters"
                        secondary
                        :aria-label="t('judgement.filters.resetAria')"
                        @click="handleReset"
                    >
                        <template #icon><n-icon :component="RotateCcw" /></template>
                        {{ t('judgement.filters.reset') }}
                    </n-button>
                </div>
            </div>

            <Transition name="ui-fade">
                <TransitionGroup
                    v-if="permissionFilterCount > 0"
                    name="ui-pop"
                    tag="div"
                    class="active-filter-tags"
                    :aria-label="t('judgement.filters.activePermAria')"
                >
                    <span key="perm-label" class="active-filters-label">
                        <n-icon :component="Filter" :size="14" />
                        <span>{{
                            t('judgement.filters.activePermCount', {
                                count: permissionFilterCount
                            })
                        }}</span>
                    </span>
                    <n-tag
                        v-for="perm in filterRevPerm"
                        :key="`rev-${perm}`"
                        closable
                        size="small"
                        type="error"
                        @close="removeRevPermission(perm)"
                    >
                        {{
                            t('judgement.filters.chipRemove', {
                                label: getPermissionLabel(perm)
                            })
                        }}
                    </n-tag>
                    <n-tag
                        v-for="perm in filterAddPerm"
                        :key="`add-${perm}`"
                        closable
                        size="small"
                        type="success"
                        @close="removeAddPermission(perm)"
                    >
                        {{
                            t('judgement.filters.chipAdd', {
                                label: getPermissionLabel(perm)
                            })
                        }}
                    </n-tag>
                    <n-tag
                        v-if="filterNoPerm"
                        key="no-perm"
                        closable
                        size="small"
                        type="warning"
                        @close="clearNoPermission"
                    >
                        {{ t('judgement.filters.chipNoPerm') }}
                    </n-tag>
                    <n-button
                        key="perm-clear"
                        text
                        size="tiny"
                        class="clear-filters-btn"
                        @click="clearPermissionFilters"
                    >
                        {{ t('judgement.filters.clearPerm') }}
                    </n-button>
                </TransitionGroup>
            </Transition>
        </Card>

        <section class="judgement-results" :aria-label="t('judgement.filters.resultsAria')">
            <n-alert v-if="errorMessage" class="load-error" type="error" :show-icon="true">
                {{ errorMessage }}
                <div class="load-error-actions">
                    <n-button :disabled="loading" @click="loadJudgements">
                        {{ t('common.actions.retry') }}
                    </n-button>
                </div>
            </n-alert>
            <n-spin :show="loading">
                <JudgementTable
                    v-if="judgements.length && displayLayout === 'table'"
                    :items="judgements"
                    :display-options="displayOptions"
                    :name-keyword="filterName"
                    :name-search="routeState.filters.name"
                    :reason-keyword="filterReason"
                />
                <div v-else-if="judgements.length" class="judgement-list" role="list">
                    <JudgementCard
                        v-for="group in cardGroups"
                        :key="group[0]!.id"
                        :item="group[0]!"
                        :group-items="group"
                        :display-options="displayOptions"
                        :name-keyword="filterName"
                        :name-search="routeState.filters.name"
                        :reason-keyword="filterReason"
                        role="listitem"
                    />
                </div>
                <Card v-else class="results-state">
                    <n-empty
                        v-if="!loading && !errorMessage"
                        :description="t('judgement.filters.empty')"
                    />
                    <div v-else class="results-placeholder" aria-hidden="true"></div>
                </Card>
            </n-spin>
            <div v-if="paginationVisible" class="pagination-wrap">
                <n-pagination
                    :page="page"
                    :page-size="limit"
                    :item-count="total"
                    @update:page="handlePageChange"
                />
            </div>
        </section>
    </div>
</template>

<style scoped>
.judgement-page {
    max-width: 1220px;
    min-width: 0;
    margin: 0 auto;
}
.filter-card,
.judgement-results {
    margin-top: var(--ui-section-gap);
}
.filter-main-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ui-space-2);
}
.filter-reason-input {
    flex: 1 1 260px;
    min-width: 0;
}
.filter-name-input {
    flex: 0 1 180px;
    min-width: 136px;
}
.filter-uid-input {
    flex: 0 1 150px;
    min-width: 116px;
}
.filter-submit-btn {
    flex-shrink: 0;
    min-width: 88px;
}
.filter-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ui-space-2);
    margin-top: var(--ui-space-3);
}
.filter-date-picker {
    flex: 0 1 320px;
    min-width: 240px;
}
.filter-toolbar-tail {
    display: flex;
    align-items: center;
    gap: var(--ui-space-2);
    margin-left: auto;
}
.limit-select {
    width: 118px;
}
.active-filter-tags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ui-space-2);
    margin-top: var(--ui-space-3);
    padding-top: var(--ui-space-3);
    border-top: 1px solid var(--ui-border-color);
}
.active-filters-label {
    display: inline-flex;
    align-items: center;
    gap: var(--ui-space-1);
    color: var(--ui-muted-text-color);
    font-size: 12px;
    font-weight: 500;
}
.clear-filters-btn {
    margin-left: var(--ui-space-1);
    color: var(--ui-muted-text-color);
}
.load-error {
    margin-bottom: var(--ui-space-3);
}
.load-error-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-control-gap);
    margin-top: var(--ui-space-3);
}
.results-placeholder {
    min-height: var(--ui-space-12);
}
.pagination-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: var(--ui-space-4);
}
.popover-panel {
    box-sizing: border-box;
    padding: var(--ui-space-4);
}
.mobile-popup-scroll {
    max-height: 70vh;
    overflow-y: auto;
}
.mobile-popup-scroll.display-popover-panel {
    width: 100%;
}
.permission-popover-panel {
    width: min(640px, calc(100vw - 32px));
    max-height: min(70vh, 520px);
    overflow-y: auto;
}
.display-popover-panel {
    width: min(360px, calc(100vw - 32px));
}
.judgement-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--ui-space-3);
}
.judgement-list > * {
    content-visibility: auto;
    contain-intrinsic-size: auto 140px;
}
@media (min-width: 769px) and (max-width: 1080px) {
    .filter-reason-input {
        flex-basis: 100%;
    }
    .filter-name-input,
    .filter-uid-input {
        flex: 1 1 0;
    }
    .filter-date-picker {
        flex: 1 1 100%;
        min-width: 0;
    }
}
@media (max-width: 768px) {
    .filter-main-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .filter-reason-input,
    .filter-submit-btn {
        grid-column: 1 / -1;
        width: 100%;
    }
    .filter-name-input,
    .filter-uid-input {
        width: 100%;
        min-width: 0;
    }
    .filter-toolbar {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .filter-date-picker,
    .filter-toolbar-tail {
        grid-column: 1 / -1;
        width: 100%;
        min-width: 0;
        margin-left: 0;
    }
    .filter-toolbar-tail > .limit-select {
        flex: 1;
        min-width: 0;
    }
    .filter-toolbar > .filter-toolbar-btn {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
    }
    .popover-panel {
        padding: var(--ui-space-3);
    }
    .pagination-wrap {
        justify-content: flex-start;
        overflow-x: auto;
        padding-bottom: 2px;
    }
}
</style>
