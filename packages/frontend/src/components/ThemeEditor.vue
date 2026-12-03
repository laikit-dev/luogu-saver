<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
    NAlert,
    NButton,
    NCollapse,
    NCollapseItem,
    NColorPicker,
    NDrawer,
    NDrawerContent,
    NForm,
    NFormItem,
    NIcon,
    NInput,
    NInputNumber,
    NRadioButton,
    NRadioGroup,
    NSelect,
    NSpace,
    NSwitch,
    useDialog,
    useMessage
} from 'naive-ui';
import { Check } from 'lucide-vue-next';
import ThemePresetGrid from '@/components/ThemePresetGrid.vue';
import TypographyPreviewCard from '@/components/TypographyPreviewCard.vue';
import { useCodeFont } from '@/composables/useCodeFont.ts';
import {
    CODE_THEME_PRESETS,
    DARK_SHIKI_THEME_OPTIONS,
    LIGHT_SHIKI_THEME_OPTIONS,
    type CodeThemePreset
} from '@/composables/codeThemePresets.ts';
import { useCodeTheme } from '@/composables/useCodeTheme.ts';
import { useReadingFont } from '@/composables/useReadingFont.ts';
import { useSurfaceStyle } from '@/composables/useSurfaceStyle.ts';
import { useGrayscaleMode } from '@/composables/useGrayscaleMode.ts';
import { useAutoPangu } from '@/composables/useAutoPangu.ts';
import { useWhatsNew } from '@/composables/useWhatsNew.ts';
import {
    uiThemeKey,
    uiThemeRawKey,
    uiThemeModeKey,
    uiThemePresetKey,
    type UiThemeVars
} from '@/styles/theme/themeKeys.ts';
import { resolvePresetThemeVars, THEME_MODE_OPTIONS } from '@/styles/theme/presets.ts';

const effectiveTheme = inject(uiThemeKey);
const uiTheme = inject(uiThemeRawKey);
const mode = inject(uiThemeModeKey);
const preset = inject(uiThemePresetKey);
const message = useMessage();
const dialog = useDialog();

if (!uiTheme || !effectiveTheme || !mode || !preset) {
    throw new Error('ThemeEditor 必须在 provider 内部使用');
}

type ColorThemeKey = Exclude<
    keyof UiThemeVars,
    | 'codeTheme'
    | 'cardShadow'
    | 'elevatedShadow'
    | 'focusRingShadow'
    | 'cardRadius'
    | 'pillRadius'
    | 'userRedColor'
    | 'userOrangeColor'
    | 'userPurpleColor'
    | 'userGreenColor'
    | 'userBlueColor'
    | 'userGrayColor'
    | 'userCheaterColor'
    | 'prizeGreenColor'
    | 'prizeBlueColor'
    | 'prizeGoldColor'
>;

interface ColorEditorItem {
    key: ColorThemeKey;
    label: string;
}

interface ColorEditorGroup {
    name: string;
    title: string;
    items: readonly ColorEditorItem[];
}

const showDrawer = defineModel<boolean>('show', { default: false });
const drawerReady = ref(false);
// NDrawer skips its enter transition when mounted with show=true (appear is tied to isMountedRef).
// Gate the first reveal until after NDrawer mounts so lazy first-open slides in normally.
const drawerShow = computed({
    get: () => drawerReady.value && showDrawer.value,
    set: value => {
        showDrawer.value = value;
    }
});

const darkMediaQuery =
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const prefersDark = ref(darkMediaQuery?.matches ?? false);
const handleSchemeChange = (event: MediaQueryListEvent) => {
    prefersDark.value = event.matches;
};

onMounted(() => {
    darkMediaQuery?.addEventListener('change', handleSchemeChange);
    void nextTick(() => {
        drawerReady.value = true;
    });
});

onUnmounted(() => {
    darkMediaQuery?.removeEventListener('change', handleSchemeChange);
});

const radiusNumber = computed({
    get: () => Number.parseInt(uiTheme.value.cardRadius, 10) || 0,
    set: value => {
        uiTheme.value.cardRadius = `${value ?? 0}px`;
    }
});

const pillRadiusNumber = computed({
    get: () => Number.parseInt(uiTheme.value.pillRadius, 10) || 0,
    set: value => {
        uiTheme.value.pillRadius = `${value ?? 0}px`;
    }
});

const codeThemeOptions = [
    { label: '浅色代码主题', value: 'light' },
    { label: '深色代码主题', value: 'dark' }
];

const modeOptions = [...THEME_MODE_OPTIONS];
const { surfaceStyle, surfaceStyleOptions } = useSurfaceStyle();
const { grayscaleEnabled, grayscaleMode, grayscaleModeOptions } = useGrayscaleMode();
const { autoPanguEnabled } = useAutoPangu();
const { isFeatureNew, markFeatureSeen, recordAreaOpened } = useWhatsNew();

watch(
    showDrawer,
    opened => {
        if (opened) recordAreaOpened('theme');
    },
    { immediate: true }
);

watch(surfaceStyle, () => {
    if (showDrawer.value) markFeatureSeen('flat-surface');
});
watch(grayscaleMode, () => {
    if (showDrawer.value) markFeatureSeen('low-saturation-mode');
});
watch(autoPanguEnabled, () => {
    if (showDrawer.value) markFeatureSeen('auto-pangu');
});

const { readingFont, readingFontSelectOptions } = useReadingFont();
const { codeFont, customCodeFont, codeFontOptions } = useCodeFont();
const codeThemePresets = CODE_THEME_PRESETS;
const lightShikiThemeOptions = LIGHT_SHIKI_THEME_OPTIONS;
const darkShikiThemeOptions = DARK_SHIKI_THEME_OPTIONS;
const {
    activeCodeThemePreset,
    lightShikiTheme,
    darkShikiTheme,
    codeFontSize,
    codeLineHeight,
    codeShowLineNumbers,
    codeWordWrap,
    selectCodeThemePreset,
    resetCodeThemeSettings
} = useCodeTheme();

const getCodePreviewPalette = (item: CodeThemePreset) =>
    item.preview[effectiveTheme.value.codeTheme === 'dark' ? 'dark' : 'light'];

const mainColorItems = [
    { key: 'bodyColor', label: '页面背景色' },
    { key: 'bodyGradientStart', label: '页面渐变起始色' },
    { key: 'bodyGradientEnd', label: '页面渐变结束色' },
    { key: 'primaryColor', label: '主色' },
    { key: 'cardColor', label: '卡片背景色' }
] as const satisfies readonly ColorEditorItem[];

const advancedColorGroups = [
    {
        name: 'layout',
        title: '页面与布局',
        items: [
            { key: 'translucentCardColor', label: '半透明卡片背景色' },
            { key: 'borderColor', label: '边框颜色' },
            { key: 'panelColor', label: '面板背景色' },
            { key: 'footerTextColor', label: '页脚文本色' },
            { key: 'iconColor', label: '图标颜色' }
        ]
    },
    {
        name: 'text',
        title: '文字与链接',
        items: [
            { key: 'cardTitleColor', label: '卡片标题颜色' },
            { key: 'textColor', label: '正文颜色' },
            { key: 'secondaryTextColor', label: '次要文字颜色' },
            { key: 'mutedTextColor', label: '弱化文字颜色' },
            { key: 'linkColor', label: '链接颜色' },
            { key: 'linkHoverColor', label: '链接悬停颜色' }
        ]
    },
    {
        name: 'control',
        title: '控件',
        items: [
            { key: 'controlColor', label: '控件背景色' },
            { key: 'controlColorFocus', label: '控件聚焦背景色' },
            { key: 'controlColorDisabled', label: '控件禁用背景色' },
            { key: 'controlTextColor', label: '控件文字颜色' },
            { key: 'controlPlaceholderColor', label: '控件占位文字颜色' },
            { key: 'controlBorderColor', label: '控件边框颜色' },
            { key: 'controlBorderHoverColor', label: '控件悬停边框颜色' },
            { key: 'controlBorderFocusColor', label: '控件聚焦边框颜色' },
            { key: 'controlTagColor', label: '控件标签背景色' },
            { key: 'controlTagTextColor', label: '控件标签文字颜色' },
            { key: 'sliderRailColor', label: '滑动条轨道色' },
            { key: 'sliderRailHoverColor', label: '滑动条悬停轨道色' },
            { key: 'sliderFillColor', label: '滑动条填充色' },
            { key: 'sliderFillHoverColor', label: '滑动条悬停填充色' },
            { key: 'sliderHandleColor', label: '滑动条手柄色' },
            { key: 'backTopColor', label: '返回顶部背景色' },
            { key: 'backTopHoverColor', label: '返回顶部悬停背景色' },
            { key: 'backTopIconColor', label: '返回顶部图标色' },
            { key: 'backTopIconHoverColor', label: '返回顶部悬停图标色' }
        ]
    },
    {
        name: 'markdown',
        title: 'Markdown 与代码',
        items: [
            { key: 'codeBackgroundColor', label: '普通代码块背景色' },
            { key: 'codeTextColor', label: '普通代码块文字颜色' },
            { key: 'inlineCodeBackgroundColor', label: '行内代码背景色' },
            { key: 'inlineCodeTextColor', label: '行内代码文字颜色' },
            { key: 'markBackgroundColor', label: '标记背景色' },
            { key: 'tableHeaderColor', label: '表头背景色' },
            { key: 'scrollbarTrackColor', label: '滚动条轨道色' },
            { key: 'scrollbarThumbColor', label: '滚动条滑块色' },
            { key: 'copyButtonBackgroundColor', label: '复制按钮背景色' },
            { key: 'copyButtonTextColor', label: '复制按钮文字颜色' }
        ]
    },
    {
        name: 'status',
        title: '状态与强调',
        items: [
            { key: 'infoColor', label: '信息色' },
            { key: 'successColor', label: '成功色' },
            { key: 'warningColor', label: '警告色' },
            { key: 'errorColor', label: '错误色' },
            { key: 'alertInfoBackgroundColor', label: '信息提示背景色' },
            { key: 'alertSuccessBackgroundColor', label: '成功提示背景色' },
            { key: 'alertWarningBackgroundColor', label: '警告提示背景色' },
            { key: 'alertErrorBackgroundColor', label: '错误提示背景色' },
            { key: 'orangeColor', label: '橙色强调' },
            { key: 'cyanColor', label: '青色强调' },
            { key: 'mutedAccentColor', label: '弱化强调色' },
            { key: 'primaryColorHover', label: '主色悬停色' },
            { key: 'primaryColorPressed', label: '主色按压色' },
            { key: 'primaryColorSuppl', label: '补充主色' }
        ]
    },
    {
        name: 'category',
        title: '文章分类',
        items: [
            { key: 'categoryPersonalColor', label: '个人记录颜色' },
            { key: 'categorySolutionColor', label: '题解颜色' },
            { key: 'categoryTechColor', label: '科技工程颜色' },
            { key: 'categoryAlgorithmColor', label: '算法理论颜色' },
            { key: 'categoryLifeColor', label: '生活游记颜色' },
            { key: 'categoryStudyColor', label: '学习文化课颜色' },
            { key: 'categoryFunColor', label: '休闲娱乐颜色' },
            { key: 'categoryChatColor', label: '闲话颜色' },
            { key: 'categoryUnknownColor', label: '未知分类颜色' }
        ]
    }
] as const satisfies readonly ColorEditorGroup[];

const handleResetToPreset = () => {
    dialog.warning({
        title: '重置为当前预设？',
        content: '当前预设下的全部自定义主题设置都会被预设值覆盖，且无法撤销。',
        positiveText: '重置',
        negativeText: '取消',
        onPositiveClick: () => {
            uiTheme.value = resolvePresetThemeVars(preset.value, mode.value, prefersDark.value);
            message.success('已重置为当前预设');
        }
    });
};
</script>

<template>
    <n-drawer
        v-model:show="drawerShow"
        width="min(420px, calc(100vw - 24px))"
        placement="right"
        :theme-overrides="{
            color: effectiveTheme?.cardColor,
            borderRadius: surfaceStyle === 'flat' ? '0px' : effectiveTheme?.cardRadius,
            boxShadow:
                surfaceStyle === 'flat'
                    ? '0 2px 8px rgba(15, 23, 42, 0.08)'
                    : effectiveTheme?.cardShadow,
            titleTextColor: effectiveTheme?.cardTitleColor,
            textColor: effectiveTheme?.textColor
        }"
    >
        <n-drawer-content
            title="主题编辑器"
            closable
            :style="{ '--n-color': effectiveTheme?.cardColor }"
        >
            <div class="editor-sections">
                <section class="editor-section" aria-label="配色模式与主题预设">
                    <div class="mode-row">
                        <span class="section-heading">配色模式</span>
                        <n-radio-group v-model:value="mode" size="small" aria-label="配色模式">
                            <n-radio-button
                                v-for="option in modeOptions"
                                :key="option.value"
                                :value="option.value"
                            >
                                {{ option.label }}
                            </n-radio-button>
                        </n-radio-group>
                    </div>

                    <div class="mode-row">
                        <span class="section-heading section-heading-with-badge">
                            <span>界面风格</span>
                            <span v-if="isFeatureNew('flat-surface')" class="feature-new-tag">
                                新
                            </span>
                        </span>
                        <n-radio-group
                            v-model:value="surfaceStyle"
                            size="small"
                            aria-label="界面风格"
                        >
                            <n-radio-button
                                v-for="option in surfaceStyleOptions"
                                :key="option.value"
                                :value="option.value"
                            >
                                {{ option.label }}
                            </n-radio-button>
                        </n-radio-group>
                    </div>

                    <div class="mode-row">
                        <span class="section-heading section-heading-with-badge">
                            <span>低饱和度模式</span>
                            <span
                                v-if="isFeatureNew('low-saturation-mode')"
                                class="feature-new-tag"
                            >
                                新
                            </span>
                        </span>
                        <n-radio-group
                            v-model:value="grayscaleMode"
                            size="small"
                            aria-label="低饱和度模式"
                        >
                            <n-radio-button
                                v-for="option in grayscaleModeOptions"
                                :key="option.value"
                                :value="option.value"
                            >
                                {{ option.label }}
                            </n-radio-button>
                        </n-radio-group>
                    </div>
                    <n-alert
                        v-if="grayscaleEnabled"
                        type="info"
                        :bordered="false"
                        class="grayscale-alert"
                    >
                        启用低饱和度模式后，主题预设仅生效背景色系，自定义颜色配置将失效并已禁用。
                    </n-alert>

                    <div class="section-heading">主题预设</div>
                    <ThemePresetGrid v-model="preset" :mode="mode" layout="compact" />
                </section>

                <section class="editor-section code-preset-section" aria-label="代码主题">
                    <div class="section-heading-row">
                        <span class="section-heading">代码主题</span>
                        <span v-if="!activeCodeThemePreset" class="custom-badge">自定义搭配</span>
                    </div>
                    <div class="code-preset-grid" role="group" aria-label="代码主题预设">
                        <button
                            v-for="item in codeThemePresets"
                            :key="item.id"
                            type="button"
                            class="preset-tile"
                            :class="{ 'is-active': activeCodeThemePreset === item.id }"
                            :aria-pressed="activeCodeThemePreset === item.id"
                            @click="selectCodeThemePreset(item.id)"
                        >
                            <div
                                class="code-preset-canvas"
                                :style="{
                                    backgroundColor: getCodePreviewPalette(item).bg,
                                    borderBottomColor: getCodePreviewPalette(item).border
                                }"
                            >
                                <span
                                    v-if="activeCodeThemePreset === item.id"
                                    class="preset-check"
                                    :style="{ backgroundColor: effectiveTheme.primaryColor }"
                                    aria-hidden="true"
                                >
                                    <n-icon :component="Check" :size="11" />
                                </span>
                                <div
                                    class="code-snippet"
                                    :style="{ color: getCodePreviewPalette(item).text }"
                                >
                                    <div class="code-snippet-line">
                                        <span
                                            :style="{ color: getCodePreviewPalette(item).keyword }"
                                            >const</span
                                        >&nbsp;<span
                                            :style="{ color: getCodePreviewPalette(item).fn }"
                                            >ans</span
                                        >&nbsp;=&nbsp;<span
                                            :style="{ color: getCodePreviewPalette(item).number }"
                                            >1e9</span
                                        >;
                                    </div>
                                    <div class="code-snippet-line">
                                        <span
                                            :style="{ color: getCodePreviewPalette(item).keyword }"
                                            >return</span
                                        >&nbsp;<span
                                            :style="{ color: getCodePreviewPalette(item).string }"
                                            >"AC"</span
                                        >;
                                    </div>
                                </div>
                            </div>
                            <div class="code-preset-meta">
                                <span class="preset-name">{{ item.label }}</span>
                                <span class="preset-tag">{{ item.tag }}</span>
                            </div>
                        </button>
                    </div>
                </section>

                <section class="editor-section typography-section" aria-label="字体与排版">
                    <div class="section-heading">字体与排版</div>
                    <n-form label-placement="top" label-width="auto" class="compact-form">
                        <n-form-item label="文章阅读字体">
                            <n-select
                                v-model:value="readingFont"
                                :options="readingFontSelectOptions"
                            />
                        </n-form-item>
                        <n-form-item label="代码字体">
                            <n-select v-model:value="codeFont" :options="codeFontOptions" />
                        </n-form-item>
                        <n-form-item v-if="codeFont === 'custom'" label="自定义代码字体">
                            <n-input
                                v-model:value="customCodeFont"
                                placeholder="例如：Maple Mono, Sarasa Mono SC"
                                clearable
                            />
                        </n-form-item>
                    </n-form>

                    <div class="switch-row">
                        <span class="section-heading-with-badge">
                            <span>文章自动排版</span>
                            <span v-if="isFeatureNew('auto-pangu')" class="feature-new-tag">
                                新
                            </span>
                        </span>
                        <n-switch v-model:value="autoPanguEnabled" aria-label="文章自动排版" />
                    </div>

                    <TypographyPreviewCard />
                </section>

                <section class="editor-section advanced-section" aria-label="高级选项">
                    <n-collapse class="advanced-collapse">
                        <n-collapse-item title="高级选项" name="advanced">
                            <n-form
                                v-if="uiTheme"
                                class="theme-editor-form"
                                label-placement="top"
                                label-width="auto"
                                :model="uiTheme"
                            >
                                <n-alert
                                    v-if="grayscaleEnabled"
                                    type="warning"
                                    :bordered="false"
                                    class="grayscale-alert"
                                >
                                    低饱和度模式下所有颜色配置已禁用，其他代码排版与阴影圆角设置仍可生效。
                                </n-alert>
                                <n-collapse>
                                    <n-collapse-item title="主要" name="main">
                                        <n-form-item
                                            v-for="item in mainColorItems"
                                            :key="item.key"
                                            :label="item.label"
                                            :path="item.key"
                                        >
                                            <n-color-picker
                                                v-model:value="uiTheme[item.key]"
                                                :disabled="grayscaleEnabled"
                                                show-alpha
                                            />
                                        </n-form-item>
                                        <n-form-item label="代码主题" path="codeTheme">
                                            <n-select
                                                v-model:value="uiTheme.codeTheme"
                                                :options="codeThemeOptions"
                                            />
                                        </n-form-item>
                                    </n-collapse-item>

                                    <n-collapse-item
                                        v-for="group in advancedColorGroups"
                                        :key="group.name"
                                        :title="group.title"
                                        :name="group.name"
                                    >
                                        <n-form-item
                                            v-for="item in group.items"
                                            :key="item.key"
                                            :label="item.label"
                                            :path="item.key"
                                        >
                                            <n-color-picker
                                                v-model:value="uiTheme[item.key]"
                                                :disabled="grayscaleEnabled"
                                                show-alpha
                                            />
                                        </n-form-item>
                                    </n-collapse-item>

                                    <n-collapse-item title="代码高亮与排版" name="code-advanced">
                                        <n-form-item label="代码明暗模式" path="codeTheme">
                                            <n-select
                                                v-model:value="uiTheme.codeTheme"
                                                :options="codeThemeOptions"
                                            />
                                        </n-form-item>
                                        <n-form-item label="浅色高亮主题">
                                            <n-select
                                                v-model:value="lightShikiTheme"
                                                :options="lightShikiThemeOptions"
                                            />
                                        </n-form-item>
                                        <n-form-item label="深色高亮主题">
                                            <n-select
                                                v-model:value="darkShikiTheme"
                                                :options="darkShikiThemeOptions"
                                            />
                                        </n-form-item>
                                        <n-form-item label="代码字号 (px)">
                                            <n-input-number
                                                v-model:value="codeFontSize"
                                                :min="12"
                                                :max="18"
                                                :step="0.5"
                                            />
                                        </n-form-item>
                                        <n-form-item label="代码行高">
                                            <n-input-number
                                                v-model:value="codeLineHeight"
                                                :min="1.3"
                                                :max="2.0"
                                                :step="0.1"
                                            />
                                        </n-form-item>
                                        <div class="switch-row">
                                            <span>显示行号</span>
                                            <n-switch v-model:value="codeShowLineNumbers" />
                                        </div>
                                        <div class="switch-row">
                                            <span>自动换行</span>
                                            <n-switch v-model:value="codeWordWrap" />
                                        </div>
                                        <n-button
                                            secondary
                                            size="small"
                                            class="code-reset-btn"
                                            @click="resetCodeThemeSettings"
                                        >
                                            恢复默认代码设置
                                        </n-button>
                                    </n-collapse-item>

                                    <n-collapse-item title="阴影与圆角" name="shape">
                                        <n-form-item label="卡片阴影" path="cardShadow">
                                            <n-input v-model:value="uiTheme.cardShadow" />
                                        </n-form-item>
                                        <n-form-item label="浮层阴影" path="elevatedShadow">
                                            <n-input v-model:value="uiTheme.elevatedShadow" />
                                        </n-form-item>
                                        <n-form-item label="聚焦阴影" path="focusRingShadow">
                                            <n-input v-model:value="uiTheme.focusRingShadow" />
                                        </n-form-item>
                                        <n-form-item label="卡片圆角">
                                            <n-input-number v-model:value="radiusNumber" :min="0" />
                                        </n-form-item>
                                        <n-form-item label="胶囊圆角">
                                            <n-input-number
                                                v-model:value="pillRadiusNumber"
                                                :min="0"
                                            />
                                        </n-form-item>
                                    </n-collapse-item>
                                </n-collapse>
                            </n-form>
                        </n-collapse-item>
                    </n-collapse>
                </section>
            </div>

            <template #footer>
                <n-space justify="end">
                    <n-button @click="handleResetToPreset">重置为预设</n-button>
                </n-space>
            </template>
        </n-drawer-content>
    </n-drawer>
</template>

<style scoped>
.editor-sections {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-5);
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
}

.editor-section {
    display: flex;
    flex-direction: column;
    gap: var(--ui-space-3);
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
}

.mode-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-2);
    flex-wrap: wrap;
}

.section-heading {
    font-size: 13px;
    font-weight: 600;
    color: var(--ui-card-title-color);
}

.section-heading-with-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
}

.feature-new-tag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 18px;
    padding: 0 6px;
    border-radius: var(--ui-pill-radius);
    background: var(--ui-panel-color);
    border: 1px solid var(--ui-border-color);
    color: var(--ui-primary-color);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
}

.grayscale-alert {
    margin-bottom: var(--ui-space-2);
}

.preset-tile {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 0;
    border: 1px solid var(--ui-border-color);
    border-radius: var(--ui-card-radius);
    background: var(--ui-card-color);
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    transition:
        border-color var(--ui-motion-fast) var(--ui-motion-ease),
        box-shadow var(--ui-motion-normal) var(--ui-motion-ease),
        transform var(--ui-motion-instant) var(--ui-motion-ease-out);
}

.preset-tile:hover {
    border-color: var(--ui-primary-color-hover);
}

.preset-tile:active {
    transform: scale(0.985);
}

.preset-tile:focus-visible {
    outline: none;
    border-color: var(--ui-primary-color);
    box-shadow: var(--ui-focus-ring-shadow);
}

.preset-tile.is-active {
    border-color: var(--ui-primary-color);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-primary-color) 24%, transparent);
}

.preset-check {
    position: absolute;
    top: 6px;
    right: 6px;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    color: #ffffff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.22);
}

.preset-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--ui-card-title-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.preset-tag {
    flex-shrink: 0;
    padding: 1px 6px;
    border-radius: var(--ui-tag-radius);
    background: var(--ui-panel-color);
    color: var(--ui-secondary-text-color);
    font-size: 11px;
    line-height: 1.4;
}

.typography-section,
.code-preset-section,
.advanced-section {
    padding-top: var(--ui-space-4);
    border-top: 1px solid var(--ui-border-color);
}

.section-heading-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-2);
}

.custom-badge {
    padding: 1px 6px;
    border-radius: var(--ui-tag-radius);
    background: var(--ui-panel-color);
    color: var(--ui-primary-color);
    font-size: 11px;
    font-weight: 500;
}

.code-preset-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--ui-space-3);
}

.code-preset-canvas {
    position: relative;
    padding: 10px 11px;
    border-bottom: 1px solid transparent;
}

.code-snippet {
    font-family: var(--ui-font-family-mono);
    font-size: 11px;
    line-height: 1.5;
    white-space: nowrap;
    overflow: hidden;
}

.code-snippet-line {
    overflow: hidden;
    text-overflow: ellipsis;
}

.code-preset-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-1);
    padding: 7px 10px;
}

.switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-space-2);
    padding: 4px 0 12px;
    color: var(--ui-text-color);
}

.code-reset-btn {
    margin-top: var(--ui-space-1);
}

.compact-form :deep(.n-form-item:last-child) {
    margin-bottom: 0;
}

.compact-form :deep(.n-form-item-feedback-wrapper) {
    min-height: 10px;
}

.advanced-collapse :deep(.n-collapse-item__header) {
    font-weight: 600;
}

.theme-editor-form :deep(.n-collapse-item__content-inner) {
    padding-top: var(--ui-space-2);
}

.theme-editor-form :deep(.n-input-number) {
    width: 100%;
}

@media (max-width: 360px) {
    .code-preset-grid {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
