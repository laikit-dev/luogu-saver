import { createHash } from 'node:crypto';
import {
    BeforeInsert,
    Column,
    CreateDateColumn,
    Entity,
    Index,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn
} from 'typeorm';
import { BaseEntity } from './base';
import { JudgementFetchLog } from './judgement-fetch-log';

export function createJudgementDedupKey(record: {
    uid: number;
    time: number;
    reason?: string | null;
    revokedPermission: number;
    addedPermission: number;
}): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                record.uid,
                record.time,
                record.reason ?? '',
                record.revokedPermission,
                record.addedPermission
            ])
        )
        .digest('hex');
}

// Byte-for-byte identical to MariaDB:
// SHA2(CONCAT(revoked_permission, ':', added_permission, ':', IF(reason IS NULL, 'N', CONCAT('S:', HEX(CONVERT(reason USING utf8mb4))))), 256)
export function createJudgementCardGroupHash(record: {
    reason?: string | null;
    revokedPermission: number;
    addedPermission: number;
}): string {
    const normalizedReason = record.reason ?? null;
    const payload =
        normalizedReason === null
            ? `${record.revokedPermission}:${record.addedPermission}:N`
            : `${record.revokedPermission}:${record.addedPermission}:S:${Buffer.from(normalizedReason, 'utf8').toString('hex').toUpperCase()}`;
    return createHash('sha256').update(payload).digest('hex');
}

@Entity({ name: 'judgement_record' })
@Index('idx_judgement_record_time_id', ['time', 'id'])
@Index('idx_judgement_record_uid_time_id', ['uid', 'time', 'id'])
@Index('idx_judgement_record_fetch_log_id', ['fetchLogId'])
@Index('idx_judgement_record_created_at_id', ['createdAt', 'id'])
@Index('idx_judgement_record_card_group_time_id', ['cardGroupHash', 'time', 'id'])
export class JudgementRecord extends BaseEntity {
    @PrimaryGeneratedColumn({ type: 'int', unsigned: true })
    id: number;

    @Index('uq_judgement_record_dedup_key', { unique: true })
    @Column({ name: 'dedup_key', type: 'char', length: 64 })
    dedupKey: string;

    @Column({ name: 'card_group_hash', type: 'char', length: 64, nullable: true })
    cardGroupHash: string | null;

    @BeforeInsert()
    populateCardGroupHash() {
        if (!this.cardGroupHash) {
            this.cardGroupHash = createJudgementCardGroupHash({
                reason: this.reason,
                revokedPermission: this.revokedPermission ?? 0,
                addedPermission: this.addedPermission ?? 0
            });
        }
    }

    @Column({ type: 'int', unsigned: true })
    uid: number;

    @Column({ type: 'varchar', length: 255 })
    name: string;

    @Column({ type: 'text', nullable: true })
    reason: string | null;

    @Column({ name: 'revoked_permission', type: 'int', unsigned: true, default: 0 })
    revokedPermission: number;

    @Column({ name: 'added_permission', type: 'int', unsigned: true, default: 0 })
    addedPermission: number;

    @Column({ type: 'int', unsigned: true })
    time: number;

    @Column({ name: 'user_snapshot', type: 'json' })
    userSnapshot: Record<string, unknown>;

    @Column({ name: 'full_record', type: 'json' })
    fullRecord: Record<string, unknown>;

    @Column({ name: 'fetch_log_id', type: 'int', unsigned: true })
    fetchLogId: number;

    @ManyToOne(() => JudgementFetchLog, { nullable: false, onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'fetch_log_id' })
    fetchLog: JudgementFetchLog;

    @CreateDateColumn({ name: 'created_at', type: 'datetime' })
    createdAt: Date;
}
