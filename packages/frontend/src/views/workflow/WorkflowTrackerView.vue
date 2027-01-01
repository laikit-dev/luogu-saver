<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import {
    NAlert,
    NButton,
    NIcon,
    NProgress,
    NSpace,
    NSpin,
    NTag,
    NTooltip,
    useMessage
} from 'naive-ui';
import {
    CircleCheck,
    CircleX,
    Copy,
    Network,
    CirclePlay,
    RefreshCw,
    Clock3
} from 'lucide-vue-next';
import Card from '@/components/Card.vue';
import CardTitle from '@/components/CardTitle.vue';
import {
    getWorkflowById,
    type WorkflowDetailResponse,
    type WorkflowTaskNode
} from '@/api/workflow';
import { formatDate } from '@/utils/render';
import { requestErrorMessage, resolveBackendMessage } from '@/utils/request.ts';
import { markStarPromptEligible } from '@/composables/useStarPrompt.ts';

type TaskLayer = {
    index: number;
    tasks: WorkflowTaskNode[];
};

const { t } = useI18n();
const route = useRoute();
const message = useMessage();
const workflowId = computed(() => String(route.params.id || ''));
const workflow = shallowRef<WorkflowDetailResponse | null>(null);
const loading = ref(true);
const refreshing = ref(false);
const errorMessage = ref('');
let pollTimer: number | null = null;
let latestRequestId = 0;
// Set on unmount so an in-flight response cannot restart polling for an abandoned page.
let disposed = false;

const terminalStatuses = new Set(['completed', 'failed', 'expired']);
const orderedStatuses: WorkflowTaskNode['status'][] = [
    'pending',
    'processing',
    'completed',
    'failed',
    'missing'
];

const isTerminal = computed(() => terminalStatuses.has(workflow.value?.status || ''));

const statusCounts = computed(() => {
    const counts: Record<WorkflowTaskNode['status'], number> = {
        pending: 0,
        processing: 0,
        completed: 0,
        failed: 0,
        missing: 0
    };

    for (const task of workflow.value?.tasks || []) counts[task.status] += 1;
    return counts;
});

const progressPercent = computed(() => {
    const tasks = workflow.value?.tasks || [];
    if (tasks.length === 0) return 0;
    const { completed, failed } = statusCounts.value;
    return Math.round(((completed + failed) / tasks.length) * 100);
});

const progressStatus = computed(() => {
    if (workflow.value?.status === 'completed') return 'success';
    if (workflow.value?.status === 'failed') {
        return statusCounts.value.completed > 0 ? 'warning' : 'error';
    }
    return 'default';
});

const layers = computed<TaskLayer[]>(() => {
    const tasks = workflow.value?.tasks || [];
    const taskMap = new Map(tasks.map(task => [task.taskName, task]));
    const depthCache = new Map<string, number>();

    const getDepth = (taskName: string, stack = new Set<string>()): number => {
        const cached = depthCache.get(taskName);
        if (cached !== undefined) return cached;

        const task = taskMap.get(taskName);
        if (!task || task.fathers.length === 0 || stack.has(taskName)) {
            depthCache.set(taskName, 0);
            return 0;
        }

        stack.add(taskName);
        const depth = Math.max(...task.fathers.map(father => getDepth(father, stack))) + 1;
        stack.delete(taskName);
        depthCache.set(taskName, depth);
        return depth;
    };

    const grouped = new Map<number, WorkflowTaskNode[]>();
    for (const task of tasks) {
        const depth = getDepth(task.taskName);
        let bucket = grouped.get(depth);
        if (!bucket) {
            bucket = [];
            grouped.set(depth, bucket);
        }
        bucket.push(task);
    }

    return [...grouped.entries()]
        .sort(([left], [right]) => left - right)
        .map(([index, items]) => ({
            index,
            tasks: [...items].sort((left, right) => left.taskName.localeCompare(right.taskName))
        }));
});

const trackedResults = computed(() => {
    return Object.entries(workflow.value?.result || {}).map(([taskName, value]) => ({
        taskName,
        done: value !== null,
        name: value?.name || '',
        keys: getObjectKeys(value?.result?.data)
    }));
});

const childrenByTaskName = computed(() => {
    const children: Record<string, string[]> = {};
    for (const task of workflow.value?.tasks || []) {
        children[task.taskName] ||= [];
        for (const father of task.fathers) {
            children[father] ||= [];
            children[father].push(task.taskName);
        }
    }
    return children;
});

async function loadWorkflow(showSpinner = false) {
    if (!workflowId.value) return;
    const requestId = ++latestRequestId;
    stopPolling();
    if (showSpinner) loading.value = true;
    refreshing.value = true;
    errorMessage.value = '';

    try {
        const response = await getWorkflowById(workflowId.value);
        if (disposed || requestId !== latestRequestId) return;
        if (response.code !== 200 || !response.data) {
            errorMessage.value =
                response.code === 404
                    ? resolveBackendMessage(response, t('common.workflow.notFound'))
                    : resolveBackendMessage(response, t('common.workflow.loadFailed'));
            workflow.value = null;
            return;
        }
        const previousStatus = workflow.value?.status;
        workflow.value = response.data;
        if (
            previousStatus &&
            previousStatus !== 'completed' &&
            response.data.status === 'completed'
        ) {
            markStarPromptEligible();
        }
        schedulePolling();
    } catch (error) {
        if (disposed || requestId !== latestRequestId) return;
        errorMessage.value = requestErrorMessage(error, t('common.workflow.loadFailed'));
    } finally {
        if (requestId === latestRequestId) {
            loading.value = false;
            refreshing.value = false;
        }
    }
}

function schedulePolling() {
    stopPolling();
    if (isTerminal.value || document.hidden) return;
    pollTimer = window.setTimeout(() => loadWorkflow(false), 2000);
}

function handleVisibilityChange() {
    if (disposed || isTerminal.value || !workflow.value) return;
    if (document.hidden) {
        stopPolling();
    } else {
        void loadWorkflow(false);
    }
}

function stopPolling() {
    if (pollTimer === null) return;
    window.clearTimeout(pollTimer);
    pollTimer = null;
}

function statusLabel(status: string) {
    if (
        status === 'pending' ||
        status === 'active' ||
        status === 'processing' ||
        status === 'completed' ||
        status === 'failed' ||
        status === 'expired' ||
        status === 'missing'
    ) {
        return t(`common.workflow.statuses.${status}`);
    }
    return status;
}

function statusTagType(status: string) {
    if (status === 'completed') return 'success';
    if (status === 'failed' || status === 'expired' || status === 'missing') return 'error';
    if (status === 'processing' || status === 'active') return 'info';
    return 'default';
}

function statusIcon(status: string) {
    if (status === 'completed') return CircleCheck;
    if (status === 'failed' || status === 'missing' || status === 'expired') return CircleX;
    if (status === 'processing' || status === 'active') return CirclePlay;
    return Clock3;
}

function childNames(taskName: string) {
    return childrenByTaskName.value[taskName] || [];
}

function listLabel(names: string[], emptyText: string) {
    return names.length > 0 ? names.join(' / ') : emptyText;
}

function getObjectKeys(value: unknown) {
    if (!value || typeof value !== 'object') return [];
    return Object.keys(value as Record<string, unknown>);
}

async function copyWorkflowId() {
    try {
        await navigator.clipboard.writeText(workflowId.value);
        message.success(t('common.workflow.copied'));
    } catch {
        message.error(t('common.workflow.copyFailed'));
    }
}

onMounted(() => {
    document.addEventListener('visibilitychange', handleVisibilityChange);
    void loadWorkflow(true);
});
onUnmounted(() => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    stopPolling();
});
</script>

<template>
    <div class="workflow-page">
        <CardTitle :title="t('common.workflow.title')" :icon="Network" class="workflow-title" />

        <Card class="workflow-overview">
            <n-spin :show="loading">
                <n-alert v-if="errorMessage" type="error" class="workflow-error">
                    {{ errorMessage }}
                    <div class="workflow-error-actions">
                        <n-button :loading="refreshing" @click="loadWorkflow(!workflow)">
                            {{ t('common.actions.retry') }}
                        </n-button>
                    </div>
                </n-alert>

                <div v-if="workflow" class="overview-content">
                    <div class="overview-main">
                        <div class="workflow-id-line">
                            <span class="label">ID</span>
                            <code>{{ workflow.workflowId }}</code>
                            <n-button
                                size="tiny"
                                quaternary
                                :aria-label="t('common.workflow.copyIdAria')"
                                @click="copyWorkflowId"
                            >
                                <template #icon>
                                    <n-icon :component="Copy" />
                                </template>
                            </n-button>
                        </div>
                        <div class="overview-meta">
                            <n-tag :type="statusTagType(workflow.status)" :bordered="false">
                                {{ statusLabel(workflow.status) }}
                            </n-tag>
                            <span>{{ formatDate(workflow.createdAt) }}</span>
                            <span>{{
                                t('common.workflow.updatedAt', {
                                    time: formatDate(workflow.updatedAt)
                                })
                            }}</span>
                        </div>
                    </div>

                    <div class="overview-actions">
                        <n-button secondary :loading="refreshing" @click="loadWorkflow(false)">
                            <template #icon>
                                <n-icon :component="RefreshCw" />
                            </template>
                            {{ t('common.actions.refresh') }}
                        </n-button>
                    </div>

                    <div class="progress-block">
                        <n-progress
                            type="line"
                            :percentage="progressPercent"
                            :status="progressStatus"
                            :indicator-placement="'inside'"
                            :processing="!isTerminal"
                        />
                    </div>

                    <div class="status-grid">
                        <div
                            v-for="status in orderedStatuses"
                            :key="status"
                            class="status-cell"
                            :class="`is-${status}`"
                        >
                            <span>{{ statusLabel(status) }}</span>
                            <strong>{{ statusCounts[status] }}</strong>
                        </div>
                    </div>
                </div>
            </n-spin>
        </Card>

        <section v-if="workflow" class="workflow-board">
            <div class="section-heading">
                <h2>{{ t('common.workflow.treeTitle') }}</h2>
                <span>{{ t('common.workflow.taskCount', { count: workflow.tasks.length }) }}</span>
            </div>

            <div class="tree-scroll">
                <div class="workflow-tree" :style="{ '--layer-count': layers.length }">
                    <section v-for="layer in layers" :key="layer.index" class="tree-layer">
                        <div class="layer-label">
                            {{ t('common.workflow.layerLabel', { index: layer.index + 1 }) }}
                        </div>
                        <div class="layer-nodes">
                            <article
                                v-for="task in layer.tasks"
                                :key="task.taskName"
                                class="task-node"
                                :class="`is-${task.status}`"
                            >
                                <div class="node-header">
                                    <div class="node-title">
                                        <n-icon :component="statusIcon(task.status)" />
                                        <strong>{{ task.taskName }}</strong>
                                    </div>
                                    <n-tag size="small" :type="statusTagType(task.status)">
                                        {{ statusLabel(task.status) }}
                                    </n-tag>
                                </div>

                                <div class="node-fields">
                                    <div class="node-field">
                                        <span>{{ t('common.workflow.type') }}</span>
                                        <strong>{{
                                            task.type || t('common.workflow.unknownType')
                                        }}</strong>
                                    </div>
                                    <div v-if="task.target" class="node-field">
                                        <span>{{ t('common.workflow.target') }}</span>
                                        <strong>{{ task.target }}</strong>
                                    </div>
                                </div>

                                <div class="node-meta">
                                    <span v-if="task.track">{{
                                        t('common.workflow.trackResult')
                                    }}</span>
                                    <span v-if="task.report">{{
                                        t('common.workflow.reportProgress')
                                    }}</span>
                                </div>

                                <div class="dependency-row">
                                    <n-tooltip trigger="hover">
                                        <template #trigger>
                                            <span class="dep-pill">
                                                {{
                                                    t('common.workflow.parentLabel', {
                                                        value:
                                                            task.fathers.length ||
                                                            t('common.workflow.entry')
                                                    })
                                                }}
                                            </span>
                                        </template>
                                        {{
                                            listLabel(task.fathers, t('common.workflow.entryTask'))
                                        }}
                                    </n-tooltip>
                                    <n-tooltip trigger="hover">
                                        <template #trigger>
                                            <span class="dep-pill is-child">
                                                {{
                                                    t('common.workflow.childLabel', {
                                                        value:
                                                            childNames(task.taskName).length ||
                                                            t('common.workflow.terminal')
                                                    })
                                                }}
                                            </span>
                                        </template>
                                        {{
                                            listLabel(
                                                childNames(task.taskName),
                                                t('common.workflow.terminalTask')
                                            )
                                        }}
                                    </n-tooltip>
                                </div>

                                <div
                                    v-if="task.status === 'failed' && task.info"
                                    class="node-error"
                                >
                                    {{ resolveBackendMessage(task, task.info) }}
                                </div>

                                <n-tooltip trigger="hover">
                                    <template #trigger>
                                        <div class="node-footer">
                                            <span>{{
                                                task.taskId || t('common.workflow.statuses.missing')
                                            }}</span>
                                        </div>
                                    </template>
                                    <div class="tooltip-content">
                                        <div v-if="task.taskId">{{ task.taskId }}</div>
                                        <div v-if="task.info">
                                            {{ resolveBackendMessage(task, task.info) }}
                                        </div>
                                    </div>
                                </n-tooltip>
                            </article>
                        </div>
                    </section>
                </div>
            </div>
        </section>

        <section v-if="workflow && trackedResults.length > 0" class="tracked-results">
            <div class="section-heading">
                <h2>{{ t('common.workflow.trackedTitle') }}</h2>
                <span
                    >{{ trackedResults.filter(item => item.done).length }} /
                    {{ trackedResults.length }}</span
                >
            </div>

            <div class="result-list">
                <div v-for="item in trackedResults" :key="item.taskName" class="result-row">
                    <div>
                        <strong>{{ item.taskName }}</strong>
                        <span>{{ item.name || t('common.workflow.statuses.pending') }}</span>
                    </div>
                    <n-space size="small" wrap>
                        <n-tag v-if="!item.done" size="small">
                            {{ t('common.workflow.waitingResult') }}
                        </n-tag>
                        <n-tag
                            v-for="key in item.keys"
                            v-else
                            :key="key"
                            size="small"
                            type="success"
                        >
                            {{ key }}
                        </n-tag>
                    </n-space>
                </div>
            </div>
        </section>
    </div>
</template>

<style scoped>
.workflow-page {
    display: flex;
    flex-direction: column;
    gap: var(--ui-section-gap);
    width: 100%;
    max-width: 1220px;
    margin: 0 auto;
    color: var(--ui-text-color);
}

.workflow-title {
    margin-bottom: var(--ui-space-1);
}

.workflow-page :deep(.n-tag) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
}

.workflow-page :deep(.n-tag__content) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
}

.workflow-overview {
    min-height: 180px;
}

.workflow-error:not(:last-child) {
    margin-bottom: var(--ui-space-4);
}

.workflow-error-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-control-gap);
    margin-top: var(--ui-space-3);
}

.overview-content {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--ui-space-5);
    align-items: start;
}

.overview-main {
    min-width: 0;
}

.workflow-id-line {
    display: flex;
    align-items: center;
    gap: var(--ui-space-2);
    min-width: 0;
}

.workflow-id-line code {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.label {
    color: var(--ui-muted-text-color);
}

.overview-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: var(--ui-space-3);
    color: var(--ui-muted-text-color);
}

.overview-actions {
    display: flex;
    gap: var(--ui-space-2);
    justify-content: flex-end;
}

.progress-block {
    grid-column: 1 / -1;
}

.status-grid {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(5, minmax(92px, 1fr));
    gap: 10px;
}

.status-cell {
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    padding: 10px 12px;
    background: var(--ui-panel-color);
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.status-cell strong {
    font-size: 20px;
}

.status-cell.is-processing {
    border-color: var(--ui-primary-color);
}

.status-cell.is-completed {
    border-color: var(--ui-success-color);
}

.status-cell.is-failed,
.status-cell.is-missing {
    border-color: var(--ui-error-color);
}

.workflow-board,
.tracked-results {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-3);
}

.section-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--ui-space-3);
}

.section-heading h2 {
    margin: 0;
    font-size: 18px;
    line-height: 1.3;
    color: var(--ui-card-title-color);
}

.section-heading span {
    color: var(--ui-muted-text-color);
}

.tree-scroll {
    overflow-x: auto;
    padding-bottom: 6px;
}

.workflow-tree {
    min-width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-4);
}

.tree-layer {
    position: relative;
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
    gap: var(--ui-space-3);
    align-items: start;
    padding: 2px 0 var(--ui-space-4);
}

.tree-layer:not(:last-child)::after {
    content: '';
    position: absolute;
    top: 36px;
    bottom: -10px;
    left: 45px;
    width: 1px;
    background: var(--ui-border-color);
}

.layer-label {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-tag-radius);
    background: var(--ui-card-color);
    color: var(--ui-muted-text-color);
    font-size: 12px;
    white-space: nowrap;
}

.layer-nodes {
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: var(--ui-control-gap);
    min-width: 0;
}

.task-node {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 0 1 220px;
    min-width: 200px;
    max-width: 260px;
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    padding: 10px;
    background: var(--ui-card-color);
    box-shadow: var(--ui-card-shadow);
    transition:
        border-color var(--ui-motion-normal) var(--ui-motion-ease),
        box-shadow var(--ui-motion-normal) var(--ui-motion-ease);
}

.task-node::before {
    content: '';
    position: absolute;
    top: 20px;
    left: -12px;
    width: 12px;
    height: 1px;
    background: var(--ui-border-color);
}

.task-node.is-processing {
    border-color: var(--ui-primary-color);
    box-shadow:
        var(--ui-card-shadow),
        0 0 0 2px color-mix(in srgb, var(--ui-primary-color) 16%, transparent);
}

.task-node.is-processing .node-title :deep(.n-icon) {
    color: var(--ui-primary-color);
    animation: workflow-node-pulse 2s ease-in-out infinite;
}

@keyframes workflow-node-pulse {
    0%,
    100% {
        opacity: 1;
        transform: scale(1);
    }
    50% {
        opacity: 0.48;
        transform: scale(0.92);
    }
}

.task-node.is-completed {
    border-color: var(--ui-success-color);
}

.task-node.is-failed,
.task-node.is-missing {
    border-color: var(--ui-error-color);
}

.node-header,
.node-title,
.node-meta,
.node-footer {
    display: flex;
    align-items: center;
}

.node-header {
    justify-content: space-between;
    gap: var(--ui-space-2);
}

.node-title {
    gap: 6px;
    min-width: 0;
}

.node-title strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.node-fields {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--ui-space-1);
    margin-top: var(--ui-space-2);
}

.node-field {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-2);
    min-width: 0;
}

.node-field span {
    flex: 0 0 auto;
    color: var(--ui-muted-text-color);
}

.node-field strong {
    min-width: 0;
    overflow: hidden;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ui-card-title-color);
}

.node-meta {
    flex-wrap: wrap;
    gap: var(--ui-space-1);
    margin-top: var(--ui-space-2);
}

.node-meta span {
    font-size: 12px;
    padding: 1px 6px;
    border-radius: var(--ui-tag-radius);
    background: var(--ui-mark-background-color);
    color: var(--ui-muted-text-color);
}

.dependency-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ui-space-1);
    margin-top: var(--ui-space-2);
    margin-bottom: var(--ui-space-2);
}

.dep-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    max-width: 100%;
    min-height: 22px;
    padding: 2px 7px;
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-tag-radius);
    background: var(--ui-panel-color);
    font-size: 12px;
    color: var(--ui-muted-text-color);
    cursor: help;
}

.dep-pill.is-child {
    color: var(--ui-primary-color);
    border-color: var(--ui-primary-color-suppl);
}

.node-error {
    margin-bottom: var(--ui-space-2);
    padding: 6px 8px;
    border: 1px solid color-mix(in srgb, var(--ui-error-color) 30%, transparent);
    border-radius: var(--ui-tag-radius);
    background: var(--ui-alert-error-background-color);
    color: var(--ui-error-color);
    font-size: 12px;
    line-height: 1.45;
    word-break: break-word;
}

.node-footer {
    margin-top: auto;
    padding-top: var(--ui-space-2);
    border-top: 1px solid var(--ui-border-color);
    color: var(--ui-muted-text-color);
}

.node-footer span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.tooltip-content {
    max-width: 360px;
    word-break: break-all;
}

.result-list {
    display: grid;
    gap: var(--ui-control-gap);
}

.result-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-3);
    padding: var(--ui-space-3) var(--ui-space-4);
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    background: var(--ui-card-color);
}

.result-row > div:first-child {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-1);
    min-width: 0;
}

.result-row strong {
    color: var(--ui-card-title-color);
}

.result-row span {
    color: var(--ui-muted-text-color);
}

@media (max-width: 768px) {
    .overview-content {
        grid-template-columns: 1fr;
    }

    .overview-actions {
        justify-content: flex-start;
        flex-wrap: wrap;
    }

    .status-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .workflow-tree {
        min-width: 100%;
    }

    .tree-layer {
        grid-template-columns: 1fr;
        gap: var(--ui-space-2);
    }

    .tree-layer:not(:last-child)::after,
    .task-node::before {
        display: none;
    }

    .layer-label {
        justify-self: start;
        padding: 0 var(--ui-space-3);
    }

    .task-node {
        flex-basis: 100%;
        max-width: none;
    }

    .result-row {
        align-items: flex-start;
        flex-direction: column;
    }
}
</style>
