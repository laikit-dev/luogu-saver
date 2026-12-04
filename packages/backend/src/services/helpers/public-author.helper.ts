export const PUBLIC_AUTHOR_SELECT = {
    id: true,
    name: true,
    color: true,
    ccfLevel: true,
    xcpcLevel: true,
    badge: true,
    createdAt: true,
    updatedAt: true
} as const;

export const PUBLIC_AUTHOR_COLUMNS = [
    'author.id',
    'author.name',
    'author.color',
    'author.ccfLevel',
    'author.xcpcLevel',
    'author.badge',
    'author.createdAt',
    'author.updatedAt'
] as const;
