export interface DataResponse<T> {
    code: number;
    currentTemplate: string;
    currentData: T;
    currentTitle: string;
    currentTheme: Theme | null;
    currentTime: number;
    currentUser?: LegacyUser & Maybe<LegacySelf>;
}

export interface LentilleDataResponse<T> {
    instance: string;
    template: string;
    status: number;
    locale: string;
    data: T;
    user: (User & Maybe<Self & SelfStats>) | null;
    time: number;
    theme: Theme | null;
}

export interface LuoguPrize {
    year: number;
    contest: string;
    event: string | null;
    prize: string;
    score?: number;
    rank?: number;
}

export interface UserData {
    prizes: { prize: LuoguPrize }[];
    gu: GuRating;
    elo: (EloRating & { previous: EloRating | null })[];
    dailyCounts: Record<string, [number, number]>;
    user: UserDetails & UserStats & Maybe<SelfDetails>;
}

export interface ArticleData {
    article: ArticleDetails;
    favored: boolean;
    voted: number | null;
    canReply: boolean;
    canEdit: boolean;
}

export interface ProblemSummary {
    pid: string;
    type: string;
    title: string;
    difficulty: number | null;
}

export interface ProblemStatus {
    submitted: boolean;
    accepted: boolean;
}

export interface ContestSummary {
    id: number;
    name: string;
    startTime: number;
    endTime: number;
}

export interface ReplySummary {
    id: number;
    author: UserSummary;
    time: number;
}

export interface Reply extends ReplySummary {
    content: string;
}

export interface SelfSummary {
    verified: boolean;
}

// export interface Self extends SelfSummary {}

export interface SelfDetails extends Self {
    organization: null; // TODO
    email: string | null;
    phone: string | null;
    realName: string | null;
}

export interface SelfStats {
    unreadMessageCount: number;
    unreadNoticeCount: number;
    learnMode: boolean;
}

export type UserColor = 'Cheater' | 'Gray' | 'Blue' | 'Green' | 'Orange' | 'Red' | 'Purple';

export interface UserSummary {
    uid: number;
    name: string;
    avatar: string;
    slogan: string | null;
    badge?: string | null;
    isAdmin: boolean;
    isBanned: boolean;
    color: UserColor;
    ccfLevel: number;
    xcpcLevel: number;
    background: string | null;
    isRoot?: true;
}

export interface User extends UserSummary {
    followingCount: number;
    followerCount: number;
    ranking: number | null;
    eloValue: number | null;
}

export interface UserDetails extends User {
    rating: null;
    registerTime: number;
    introduction: string | null;
    prize: { year: number; contestName: string; prize: string }[];
    elo: EloRatingSummary | null;
}

export type UserStats = Maybe<UserRelationship> & UserPractice;

export interface UserRelationship {
    userRelationship: number;
    reverseUserRelationship: number;
}

export interface UserPractice {
    passedProblemCount: number | null;
    submittedProblemCount: number | null;
}

export interface Theme {
    id: number;
    header: ThemeHeaderFooter;
    sideNav: ThemeSideNav;
    footer: ThemeHeaderFooter;
}

export interface ThemeHeaderFooter {
    imagePath: string | null;
    color: [number, number, number, number][];
    blur: number;
    brightness: number;
    degree: number;
    repeat: number;
    position: [number, number];
    size: [number, number];
    type: number;
}

export interface ThemeSideNav {
    logoBackgroundColor: [number, number, number, number];
    color: [number, number, number, number];
    invertColor: boolean;
}

export interface Paste {
    data: string;
    id: string;
    user: UserSummary;
    time: number;
    public: boolean;
}

export interface GuRating {
    rating: number;
    time: number;
    scores: {
        rating: number;
        social: number;
        basic: number;
        contest: number;
        practice: number;
        prize: number;
    };
}

export interface EloRatingSummary {
    rating: number;
    time: number;
    latest: boolean;
    contest?: ContestSummary;
}

export interface EloRating extends EloRatingSummary {
    userCount: number;
    prevDiff: number | null;
}

export interface Article {
    lid: string;
    title: string;
    time: number;
    author: UserSummary & Maybe<SelfSummary>;
    upvote: number;
    replyCount: number;
    favorCount: number;
    category: number;
    status: number;
    solutionFor: (ProblemSummary & Maybe<ProblemStatus>) | null;
    promoteStatus: number;
    collection: ArticleCollectionSummary | null;
    content: string;
    top: number;
    promoteResult?: {
        updateAt: number | null;
        rejectReason?: string | null;
    };
    categoryOld?: string;
}

export interface ArticleDetails extends Article {
    contentFull: boolean;
    adminNote: string | null;
    voted?: number | null;
    canReply?: boolean;
    canEdit?: boolean;
}

export interface ArticleCollectionSummary {
    id: number;
    name: string;
}

export type Maybe<T> = T | { [K in keyof T]?: never };

/** @deprecated */
export interface LegacyUser extends User {
    blogAddress: string | null;
}

/** @deprecated */
export interface LegacySelf extends Self {
    unreadMessageCount: number;
    unreadNoticeCount: number;
}
