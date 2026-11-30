import {
    User,
    Lightbulb,
    Wrench,
    Cpu,
    Camera,
    GraduationCap,
    Gamepad2,
    MessagesSquare,
    CircleHelp
} from 'lucide-vue-next';

export const ARTICLE_CATEGORIES: Record<number, { label: string; icon: any; color: string }> = {
    1: { label: '个人记录', icon: User, color: 'var(--ui-category-personal-color)' },
    2: { label: '题解', icon: Lightbulb, color: 'var(--ui-category-solution-color)' },
    3: { label: '科技·工程', icon: Wrench, color: 'var(--ui-category-tech-color)' },
    4: {
        label: '算法·理论',
        icon: Cpu,
        color: 'var(--ui-category-algorithm-color)'
    },
    5: { label: '生活·游记', icon: Camera, color: 'var(--ui-category-life-color)' },
    6: { label: '学习·文化课', icon: GraduationCap, color: 'var(--ui-category-study-color)' },
    7: { label: '休闲·娱乐', icon: Gamepad2, color: 'var(--ui-category-fun-color)' },
    8: { label: '闲话', icon: MessagesSquare, color: 'var(--ui-category-chat-color)' },
    9: { label: '未知', icon: CircleHelp, color: 'var(--ui-category-unknown-color)' }
};

export const UNKNOWN_CATEGORY = {
    label: '未知分类',
    icon: CircleHelp,
    color: 'var(--ui-category-unknown-color)'
};

export const THEME_PRESET_STORAGE_KEY = 'ui_theme_preset';
export const THEME_MODE_STORAGE_KEY = 'ui_theme_mode';
export const THEME_STORAGE_KEY = 'ui_theme';
export const CACHE_STORAGE_KEY = 'save_cache_';
export const CONTENT_BOOKMARK_STORAGE_PREFIX = 'content_bookmarks_';
export const JUDGEMENT_DISPLAY_OPTIONS_STORAGE_KEY = 'judgement-display-options';
export const DEVICE_ID_STORAGE_KEY = 'anon_device_id';
export const CONSENT_TRACKING_STORAGE_KEY = 'consent_tracking';
export const GITHUB_STAR_PROMPT_STORAGE_KEY = 'github_star_prompt_state';
export const GUEST_SAVE_PROMPT_DISMISSED_STORAGE_KEY = 'guest_save_prompt_dismissed';
export const AUTH_TOKEN_STORAGE_KEY = 'auth_token';

export const LUOGU_SOURCE_STORAGE_KEY = 'luogu_source_host';
export const LUOGU_LINK_OPEN_MODE_STORAGE_KEY = 'luogu_link_open_mode';
export const NOTIFICATION_READ_STORAGE_KEY = 'site_notification_read_state';
export const SIDEBAR_LOGO_NAV_STORAGE_KEY = 'sidebar_logo_nav_enabled';
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'sidebar_collapsed';
export const READING_FONT_STORAGE_KEY = 'ui_reading_font';
export const CODE_FONT_STORAGE_KEY = 'ui_code_font';
export const CUSTOM_CODE_FONT_STORAGE_KEY = 'ui_custom_code_font';
export const CODE_THEME_SETTINGS_STORAGE_KEY = 'ui_code_theme_settings';
export const MOTION_PREFERENCE_STORAGE_KEY = 'ui_motion_preference';
export const SURFACE_STYLE_STORAGE_KEY = 'ui_surface_style';
export const GRAYSCALE_MODE_STORAGE_KEY = 'ui_grayscale_mode';
export const AUTO_PANGU_STORAGE_KEY = 'ui_auto_pangu';
export const WHATS_NEW_STORAGE_KEY = 'ui_whats_new_state';
export const FEATURE_TRY_PROMPT_STORAGE_KEY = 'ui_feature_try_prompt_state';
export const CDN_REGION_COOKIE_NAME = 'lgs_cdn_region';
export const CDN_PROBE_STORAGE_KEY = 'ui_cdn_probe_state';
