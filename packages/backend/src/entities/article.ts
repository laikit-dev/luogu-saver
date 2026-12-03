import {
    Entity,
    PrimaryColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    Index,
    ManyToOne,
    JoinColumn
} from 'typeorm';

import { BaseEntity } from './base';

import { Type } from 'class-transformer';
import { User } from './user';
import { ArticleCategory } from '@/shared/article';

@Entity({ name: 'article' })
@Index('idx_articles_deleted_priority_updated_at', ['deleted', 'priority', 'updatedAt'])
@Index('idx_articles_deleted_view_count', ['deleted', 'viewCount'])
@Index('idx_articles_deleted_upvote', ['deleted', 'upvote'])
@Index('idx_articles_deleted_favor_count', ['deleted', 'favorCount'])
@Index('idx_updated_at', ['updatedAt'])
@Index('idx_articles_deleted_updated_at_id', ['deleted', 'updatedAt', 'id'])
@Index('idx_articles_deleted_created_at', ['deleted', 'createdAt'])
@Index('idx_articles_deleted_publish_time', ['deleted', 'publishTime'])
@Index('idx_articles_author_deleted_created_at_id', ['authorId', 'deleted', 'createdAt', 'id'])
@Index('idx_articles_author_deleted_publish_time_id', ['authorId', 'deleted', 'publishTime', 'id'])
@Index('idx_article_checked_at_id', ['checkedAt', 'id'])
@Index('idx_article_checked_at_updated_at_id', ['checkedAt', 'updatedAt', 'id'])
@Index('idx_article_comments_fetched_at_id', ['commentsFetchedAt', 'id'])
@Index('idx_articles_stats_category_pid', [
    'deleted',
    'category',
    'solutionForPid',
    'viewCount',
    'upvote',
    'favorCount'
])
@Index('idx_articles_stats_author_metrics', ['deleted', 'authorId', 'upvote', 'viewCount'])
export class Article extends BaseEntity {
    @PrimaryColumn({ type: 'varchar', length: 8 })
    id: string;

    @Column()
    title: string;

    @Column({ type: 'mediumtext' })
    content: string;

    @Column({ name: 'author_id', unsigned: true })
    authorId: number;

    @Column({ type: 'int' })
    category: ArticleCategory;

    @Column({ default: 0 })
    upvote: number;

    @Column({ name: 'favor_count', default: 0 })
    favorCount: number;

    @Column({ name: 'solution_for_pid', length: 50, nullable: true })
    solutionForPid?: string;

    @Column({ default: 0 })
    priority: number;

    @Column({ type: 'tinyint', default: 0 })
    deleted: boolean;

    @Column({ type: 'json' })
    tags: string[];

    // Luogu's own publish time, unix seconds. Distinct from createdAt, which records when this
    // system first archived the row; for a late archive the two differ without bound. Null means
    // no non-skipped save has written it yet, and is never substituted with 0 or createdAt.
    @Column({ name: 'publish_time', type: 'int', unsigned: true, nullable: true })
    publishTime?: number | null;

    @CreateDateColumn({ name: 'created_at' })
    @Type(() => Date)
    createdAt: Date;

    @UpdateDateColumn({ name: 'updated_at' })
    @Type(() => Date)
    updatedAt: Date;

    @Column({ type: 'varchar', name: 'delete_reason', nullable: true })
    deleteReason?: string | null;

    @Column({ type: 'varchar', name: 'content_hash', nullable: true })
    contentHash?: string;

    @Column({ name: 'view_count', default: 0 })
    viewCount: number;

    @Column({ type: 'text', nullable: true })
    summary?: string;

    @Column({ name: 'comments_fetched_at', type: 'datetime', nullable: true })
    @Type(() => Date)
    commentsFetchedAt?: Date | null;

    // Latest comparison with Luogu, written by every successful save even when nothing changed.
    // NULL marks rows last saved before the column existed; readers fall back to updatedAt.
    @Column({ name: 'checked_at', type: 'datetime', precision: 3, nullable: true })
    @Type(() => Date)
    checkedAt?: Date | null;

    @ManyToOne(() => User)
    @JoinColumn({ name: 'author_id' })
    author?: User;
}
