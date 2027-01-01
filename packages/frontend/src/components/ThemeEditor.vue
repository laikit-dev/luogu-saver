<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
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
import { resolvePresetThemeVars } from '@/styles/theme/presets.ts';

const effectiveTheme = inject(uiThemeKey);
const uiTheme = inject(uiThemeRawKey);
const mode = inject(uiThemeModeKey);
const preset = inject(uiThemePresetKey);
const message = useMessage();
const dialog = useDialog();
const { t } = useI18n();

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

const codeThemeOptions = computed(() => [
    { label: t('settings.themeEditor.codeThemeLight'), value: 'light' },
    { label: t('settings.themeEditor.codeThemeDark'), value: 'dark' }
]);

const modeOptions = computed(() => [
    { label: t('settings.themeMode.auto'), value: 'auto' },
    { label: t('settings.themeMode.light'), value: 'light' },
    { label: t('settings.themeMode.dark'), value: 'dark' }
]);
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

const mainColorItems = computed<readonly ColorEditorItem[]>(() => [
    { key: 'bodyColor', label: t('settings.themeEditor.colors.bodyColor') },
    { key: 'bodyGradientStart', label: t('settings.themeEditor.colors.bodyGradientStart') },
    { key: 'bodyGradientEnd', label: t('settings.themeEditor.colors.bodyGradientEnd') },
    { key: 'primaryColor', label: t('settings.themeEditor.colors.primaryColor') },
    { key: 'cardColor', label: t('settings.themeEditor.colors.cardColor') }
]);

const advancedColorGroups = computed<readonly ColorEditorGroup[]>(() => [
    {
        name: 'layout',
        title: t('settings.themeEditor.groupLayout'),
        items: [
            {
                key: 'translucentCardColor',
                label: t('settings.themeEditor.colors.translucentCardColor')
            },
            { key: 'borderColor', label: t('settings.themeEditor.colors.borderColor') },
            { key: 'panelColor', label: t('settings.themeEditor.colors.panelColor') },
            { key: 'footerTextColor', label: t('settings.themeEditor.colors.footerTextColor') },
            { key: 'iconColor', label: t('settings.themeEditor.colors.iconColor') }
        ]
    },
    {
        name: 'text',
        title: t('settings.themeEditor.groupText'),
        items: [
            { key: 'cardTitleColor', label: t('settings.themeEditor.colors.cardTitleColor') },
            { key: 'textColor', label: t('settings.themeEditor.colors.textColor') },
            {
                key: 'secondaryTextColor',
                label: t('settings.themeEditor.colors.secondaryTextColor')
            },
            { key: 'mutedTextColor', label: t('settings.themeEditor.colors.mutedTextColor') },
            { key: 'linkColor', label: t('settings.themeEditor.colors.linkColor') },
            { key: 'linkHoverColor', label: t('settings.themeEditor.colors.linkHoverColor') }
        ]
    },
    {
        name: 'control',
        title: t('settings.themeEditor.groupControl'),
        items: [
            { key: 'controlColor', label: t('settings.themeEditor.colors.controlColor') },
            { key: 'controlColorFocus', label: t('settings.themeEditor.colors.controlColorFocus') },
            {
                key: 'controlColorDisabled',
                label: t('settings.themeEditor.colors.controlColorDisabled')
            },
            { key: 'controlTextColor', label: t('settings.themeEditor.colors.controlTextColor') },
            {
                key: 'controlPlaceholderColor',
                label: t('settings.themeEditor.colors.controlPlaceholderColor')
            },
            {
                key: 'controlBorderColor',
                label: t('settings.themeEditor.colors.controlBorderColor')
            },
            {
                key: 'controlBorderHoverColor',
                label: t('settings.themeEditor.colors.controlBorderHoverColor')
            },
            {
                key: 'controlBorderFocusColor',
                label: t('settings.themeEditor.colors.controlBorderFocusColor')
            },
            { key: 'controlTagColor', label: t('settings.themeEditor.colors.controlTagColor') },
            {
                key: 'controlTagTextColor',
                label: t('settings.themeEditor.colors.controlTagTextColor')
            },
            { key: 'sliderRailColor', label: t('settings.themeEditor.colors.sliderRailColor') },
            {
                key: 'sliderRailHoverColor',
                label: t('settings.themeEditor.colors.sliderRailHoverColor')
            },
            { key: 'sliderFillColor', label: t('settings.themeEditor.colors.sliderFillColor') },
            {
                key: 'sliderFillHoverColor',
                label: t('settings.themeEditor.colors.sliderFillHoverColor')
            },
            { key: 'sliderHandleColor', label: t('settings.themeEditor.colors.sliderHandleColor') },
            { key: 'backTopColor', label: t('settings.themeEditor.colors.backTopColor') },
            { key: 'backTopHoverColor', label: t('settings.themeEditor.colors.backTopHoverColor') },
            { key: 'backTopIconColor', label: t('settings.themeEditor.colors.backTopIconColor') },
            {
                key: 'backTopIconHoverColor',
                label: t('settings.themeEditor.colors.backTopIconHoverColor')
            }
        ]
    },
    {
        name: 'markdown',
        title: t('settings.themeEditor.groupMarkdown'),
        items: [
            {
                key: 'codeBackgroundColor',
                label: t('settings.themeEditor.colors.codeBackgroundColor')
            },
            { key: 'codeTextColor', label: t('settings.themeEditor.colors.codeTextColor') },
            {
                key: 'inlineCodeBackgroundColor',
                label: t('settings.themeEditor.colors.inlineCodeBackgroundColor')
            },
            {
                key: 'inlineCodeTextColor',
                label: t('settings.themeEditor.colors.inlineCodeTextColor')
            },
            {
                key: 'markBackgroundColor',
                label: t('settings.themeEditor.colors.markBackgroundColor')
            },
            { key: 'tableHeaderColor', label: t('settings.themeEditor.colors.tableHeaderColor') },
            {
                key: 'scrollbarTrackColor',
                label: t('settings.themeEditor.colors.scrollbarTrackColor')
            },
            {
                key: 'scrollbarThumbColor',
                label: t('settings.themeEditor.colors.scrollbarThumbColor')
            },
            {
                key: 'copyButtonBackgroundColor',
                label: t('settings.themeEditor.colors.copyButtonBackgroundColor')
            },
            {
                key: 'copyButtonTextColor',
                label: t('settings.themeEditor.colors.copyButtonTextColor')
            }
        ]
    },
    {
        name: 'status',
        title: t('settings.themeEditor.groupStatus'),
        items: [
            { key: 'infoColor', label: t('settings.themeEditor.colors.infoColor') },
            { key: 'successColor', label: t('settings.themeEditor.colors.successColor') },
            { key: 'warningColor', label: t('settings.themeEditor.colors.warningColor') },
            { key: 'errorColor', label: t('settings.themeEditor.colors.errorColor') },
            {
                key: 'alertInfoBackgroundColor',
                label: t('settings.themeEditor.colors.alertInfoBackgroundColor')
            },
            {
                key: 'alertSuccessBackgroundColor',
                label: t('settings.themeEditor.colors.alertSuccessBackgroundColor')
            },
            {
                key: 'alertWarningBackgroundColor',
                label: t('settings.themeEditor.colors.alertWarningBackgroundColor')
            },
            {
                key: 'alertErrorBackgroundColor',
                label: t('settings.themeEditor.colors.alertErrorBackgroundColor')
            },
            { key: 'orangeColor', label: t('settings.themeEditor.colors.orangeColor') },
            { key: 'cyanColor', label: t('settings.themeEditor.colors.cyanColor') },
            { key: 'mutedAccentColor', label: t('settings.themeEditor.colors.mutedAccentColor') },
            { key: 'primaryColorHover', label: t('settings.themeEditor.colors.primaryColorHover') },
            {
                key: 'primaryColorPressed',
                label: t('settings.themeEditor.colors.primaryColorPressed')
            },
            { key: 'primaryColorSuppl', label: t('settings.themeEditor.colors.primaryColorSuppl') }
        ]
    },
    {
        name: 'category',
        title: t('settings.themeEditor.groupCategory'),
        items: [
            {
                key: 'categoryPersonalColor',
                label: t('settings.themeEditor.colors.categoryPersonalColor')
            },
            {
                key: 'categorySolutionColor',
                label: t('settings.themeEditor.colors.categorySolutionColor')
            },
            { key: 'categoryTechColor', label: t('settings.themeEditor.colors.categoryTechColor') },
            {
                key: 'categoryAlgorithmColor',
                label: t('settings.themeEditor.colors.categoryAlgorithmColor')
            },
            { key: 'categoryLifeColor', label: t('settings.themeEditor.colors.categoryLifeColor') },
            {
                key: 'categoryStudyColor',
                label: t('settings.themeEditor.colors.categoryStudyColor')
            },
            { key: 'categoryFunColor', label: t('settings.themeEditor.colors.categoryFunColor') },
            { key: 'categoryChatColor', label: t('settings.themeEditor.colors.categoryChatColor') },
            {
                key: 'categoryUnknownColor',
                label: t('settings.themeEditor.colors.categoryUnknownColor')
            }
        ]
    }
]);

const handleResetToPreset = () => {
    dialog.warning({
        title: t('settings.themeEditor.resetDialogTitle'),
        content: t('settings.themeEditor.resetDialogContent'),
        positiveText: t('settings.themeEditor.resetDialogConfirm'),
        negativeText: t('common.actions.cancel'),
        onPositiveClick: () => {
            uiTheme.value = resolvePresetThemeVars(preset.value, mode.value, prefersDark.value);
            message.success(t('settings.themeEditor.resetSuccess'));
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
            :title="t('settings.themeEditor.title')"
            closable
            :style="{ '--n-color': effectiveTheme?.cardColor }"
        >
            <div class="editor-sections">
                <section
                    class="editor-section"
                    :aria-label="t('settings.themeEditor.modeAndPresetAria')"
                >
                    <div class="mode-row">
                        <span class="section-heading">{{
                            t('settings.appearance.themeModeTitle')
                        }}</span>
                        <n-radio-group
                            v-model:value="mode"
                            size="small"
                            :aria-label="t('settings.appearance.themeModeTitle')"
                        >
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
                            <span>{{ t('settings.appearance.surfaceStyleTitle') }}</span>
                            <span v-if="isFeatureNew('flat-surface')" class="feature-new-tag">
                                {{ t('settings.newBadge') }}
                            </span>
                        </span>
                        <n-radio-group
                            v-model:value="surfaceStyle"
                            size="small"
                            :aria-label="t('settings.appearance.surfaceStyleTitle')"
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
                            <span>{{ t('settings.appearance.grayscaleTitle') }}</span>
                            <span
                                v-if="isFeatureNew('low-saturation-mode')"
                                class="feature-new-tag"
                            >
                                {{ t('settings.newBadge') }}
                            </span>
                        </span>
                        <n-radio-group
                            v-model:value="grayscaleMode"
                            size="small"
                            :aria-label="t('settings.appearance.grayscaleTitle')"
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
                        {{ t('settings.themeEditor.grayscaleAlert') }}
                    </n-alert>

                    <div class="section-heading">
                        {{ t('settings.appearance.themePresetTitle') }}
                    </div>
                    <ThemePresetGrid v-model="preset" :mode="mode" layout="compact" />
                </section>

                <section
                    class="editor-section code-preset-section"
                    :aria-label="t('settings.themeEditor.codeThemeTitle')"
                >
                    <div class="section-heading-row">
                        <span class="section-heading">{{
                            t('settings.themeEditor.codeThemeTitle')
                        }}</span>
                        <span v-if="!activeCodeThemePreset" class="custom-badge">{{
                            t('settings.themeEditor.customBadge')
                        }}</span>
                    </div>
                    <div
                        class="code-preset-grid"
                        role="group"
                        :aria-label="t('settings.themeEditor.codeThemePresetAria')"
                    >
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
                                <span class="preset-tag">{{
                                    t(`settings.codePresets.${item.id}`)
                                }}</span>
                            </div>
                        </button>
                    </div>
                </section>

                <section
                    class="editor-section typography-section"
                    :aria-label="t('settings.themeEditor.typographyTitle')"
                >
                    <div class="section-heading">
                        {{ t('settings.themeEditor.typographyTitle') }}
                    </div>
                    <n-form label-placement="top" label-width="auto" class="compact-form">
                        <n-form-item :label="t('settings.appearance.readingFontTitle')">
                            <n-select
                                v-model:value="readingFont"
                                :options="readingFontSelectOptions"
                            />
                        </n-form-item>
                        <n-form-item :label="t('settings.appearance.codeFontTitle')">
                            <n-select v-model:value="codeFont" :options="codeFontOptions" />
                        </n-form-item>
                        <n-form-item
                            v-if="codeFont === 'custom'"
                            :label="t('settings.appearance.customCodeFontTitle')"
                        >
                            <n-input
                                v-model:value="customCodeFont"
                                :placeholder="t('settings.appearance.customCodeFontPlaceholder')"
                                clearable
                            />
                        </n-form-item>
                    </n-form>

                    <div class="switch-row">
                        <span class="section-heading-with-badge">
                            <span>{{ t('settings.autoPangu.title') }}</span>
                            <span v-if="isFeatureNew('auto-pangu')" class="feature-new-tag">
                                {{ t('settings.newBadge') }}
                            </span>
                        </span>
                        <n-switch
                            v-model:value="autoPanguEnabled"
                            :aria-label="t('settings.autoPangu.title')"
                        />
                    </div>

                    <TypographyPreviewCard />
                </section>

                <section
                    class="editor-section advanced-section"
                    :aria-label="t('settings.themeEditor.advancedOptions')"
                >
                    <n-collapse class="advanced-collapse">
                        <n-collapse-item
                            :title="t('settings.themeEditor.advancedOptions')"
                            name="advanced"
                        >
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
                                    {{ t('settings.themeEditor.grayscaleAdvancedAlert') }}
                                </n-alert>
                                <n-collapse>
                                    <n-collapse-item
                                        :title="t('settings.themeEditor.groupMain')"
                                        name="main"
                                    >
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
                                        <n-form-item
                                            :label="t('settings.themeEditor.codeThemeTitle')"
                                            path="codeTheme"
                                        >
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

                                    <n-collapse-item
                                        :title="t('settings.themeEditor.groupCodeAdvanced')"
                                        name="code-advanced"
                                    >
                                        <n-form-item
                                            :label="t('settings.themeEditor.codeModeLabel')"
                                            path="codeTheme"
                                        >
                                            <n-select
                                                v-model:value="uiTheme.codeTheme"
                                                :options="codeThemeOptions"
                                            />
                                        </n-form-item>
                                        <n-form-item
                                            :label="t('settings.themeEditor.lightShikiLabel')"
                                        >
                                            <n-select
                                                v-model:value="lightShikiTheme"
                                                :options="lightShikiThemeOptions"
                                            />
                                        </n-form-item>
                                        <n-form-item
                                            :label="t('settings.themeEditor.darkShikiLabel')"
                                        >
                                            <n-select
                                                v-model:value="darkShikiTheme"
                                                :options="darkShikiThemeOptions"
                                            />
                                        </n-form-item>
                                        <n-form-item
                                            :label="t('settings.themeEditor.codeFontSize')"
                                        >
                                            <n-input-number
                                                v-model:value="codeFontSize"
                                                :min="12"
                                                :max="18"
                                                :step="0.5"
                                            />
                                        </n-form-item>
                                        <n-form-item
                                            :label="t('settings.themeEditor.codeLineHeight')"
                                        >
                                            <n-input-number
                                                v-model:value="codeLineHeight"
                                                :min="1.3"
                                                :max="2.0"
                                                :step="0.1"
                                            />
                                        </n-form-item>
                                        <div class="switch-row">
                                            <span>{{
                                                t('settings.themeEditor.showLineNumbers')
                                            }}</span>
                                            <n-switch v-model:value="codeShowLineNumbers" />
                                        </div>
                                        <div class="switch-row">
                                            <span>{{ t('settings.themeEditor.wordWrap') }}</span>
                                            <n-switch v-model:value="codeWordWrap" />
                                        </div>
                                        <n-button
                                            secondary
                                            size="small"
                                            class="code-reset-btn"
                                            @click="resetCodeThemeSettings"
                                        >
                                            {{ t('settings.themeEditor.resetCodeBtn') }}
                                        </n-button>
                                    </n-collapse-item>

                                    <n-collapse-item
                                        :title="t('settings.themeEditor.groupShape')"
                                        name="shape"
                                    >
                                        <n-form-item
                                            :label="t('settings.themeEditor.cardShadow')"
                                            path="cardShadow"
                                        >
                                            <n-input v-model:value="uiTheme.cardShadow" />
                                        </n-form-item>
                                        <n-form-item
                                            :label="t('settings.themeEditor.elevatedShadow')"
                                            path="elevatedShadow"
                                        >
                                            <n-input v-model:value="uiTheme.elevatedShadow" />
                                        </n-form-item>
                                        <n-form-item
                                            :label="t('settings.themeEditor.focusRingShadow')"
                                            path="focusRingShadow"
                                        >
                                            <n-input v-model:value="uiTheme.focusRingShadow" />
                                        </n-form-item>
                                        <n-form-item :label="t('settings.themeEditor.cardRadius')">
                                            <n-input-number v-model:value="radiusNumber" :min="0" />
                                        </n-form-item>
                                        <n-form-item :label="t('settings.themeEditor.pillRadius')">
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
                    <n-button @click="handleResetToPreset">{{
                        t('settings.themeEditor.resetToPreset')
                    }}</n-button>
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
