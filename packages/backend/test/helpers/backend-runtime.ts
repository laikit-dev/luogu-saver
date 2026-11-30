import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';
import Redis from 'ioredis';
import mysql from 'mysql2/promise';
import ts from 'typescript';

const sourceRoot = resolve(__dirname, '../../src');
const repositoryRoot = resolve(sourceRoot, '../../..');

/** Loads either Git or working-tree services with real decorator metadata and isolated infrastructure. */
export function loadBackend(overrides: Record<string, unknown>, revision?: string) {
    const modules = new Map<string, { exports: any }>();
    const load = (name: string): any => {
        const filename = resolve(sourceRoot, `${name.replace(/\.ts$/, '')}.ts`);
        const existing = modules.get(filename);
        if (existing) {
            return existing.exports;
        }
        const module = { exports: {} as any };
        modules.set(filename, module);
        const source = revision
            ? execFileSync(
                  'git',
                  [
                      'show',
                      `${revision}:${filename.slice(repositoryRoot.length + 1).replaceAll('\\', '/')}`
                  ],
                  { cwd: repositoryRoot, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }
              )
            : readFileSync(filename, 'utf8');
        const compiled = ts.transpileModule(source, {
            compilerOptions: {
                target: ts.ScriptTarget.ES2022,
                module: ts.ModuleKind.CommonJS,
                experimentalDecorators: true,
                emitDecoratorMetadata: true,
                esModuleInterop: true
            },
            fileName: filename
        }).outputText;
        const nativeRequire = createRequire(filename);
        const requireModule = (id: string) => {
            if (Object.hasOwn(overrides, id)) {
                return overrides[id];
            }
            if (id.startsWith('@/')) {
                return load(id.slice(2));
            }
            if (id.startsWith('.')) {
                return load(resolve(dirname(filename), id).slice(sourceRoot.length + 1));
            }
            return nativeRequire(id);
        };
        new Function('require', 'module', 'exports', '__filename', '__dirname', compiled)(
            requireModule,
            module,
            module.exports,
            filename,
            dirname(filename)
        );
        return module.exports;
    };
    return { load };
}

export const integrationEnabled = process.env.BACKEND_INTEGRATION === '1';

/** Creates only a new random loopback database; never reads the application's config.yml. */
export async function createBackendRuntime(revision?: string) {
    const suffix = randomBytes(6).toString('hex');
    const databaseName = `luogu_perf_${suffix}`;
    const connectionOptions = {
        host: '127.0.0.1',
        port: Number(process.env.BACKEND_TEST_MYSQL_PORT || 23306),
        user: process.env.BACKEND_TEST_MYSQL_USER || 'root',
        password: process.env.BACKEND_TEST_MYSQL_PASSWORD || ''
    };
    const admin = await mysql.createConnection(connectionOptions);
    await admin.query(
        `CREATE DATABASE ${databaseName} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`
    );
    const redis = new Redis({
        host: '127.0.0.1',
        port: Number(process.env.BACKEND_TEST_REDIS_PORT || 26379),
        keyPrefix: `luogu-perf:${suffix}:`,
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        retryStrategy: () => null
    });
    const queries: string[] = [];
    const database = new DataSource({
        type: 'mariadb',
        ...connectionOptions,
        username: connectionOptions.user,
        database: databaseName,
        synchronize: true,
        namingStrategy: new SnakeNamingStrategy(),
        logging: ['query'],
        logger: {
            logQuery: (query: string) => queries.push(query),
            logQueryError: () => {},
            logQuerySlow: () => {},
            logSchemaBuild: () => {},
            logMigration: () => {},
            log: () => {}
        }
    });
    const warnings: unknown[][] = [];
    const runtime = loadBackend(
        {
            '@/data-source': { AppDataSource: database, ChromaDataSource: {} },
            '@/lib/redis': { redisClient: redis },
            '@/lib/logger': {
                logger: {
                    info: () => {},
                    debug: () => {},
                    warn: (...args: unknown[]) => warnings.push(args),
                    error: (...args: unknown[]) => warnings.push(args)
                }
            },
            '@/config': {
                config: {
                    meilisearch: { enable: false },
                    chroma: { enable: false },
                    network: { timeout: 5000 },
                    recommendation: { relevantThreshold: 0.75 },
                    llm: { providers: [], scenarios: {} }
                }
            }
        },
        revision
    );
    const entities = readdirSync(resolve(sourceRoot, 'entities'))
        .filter(name => name.endsWith('.ts') && name !== 'base.ts')
        .flatMap(name =>
            Object.values(runtime.load(`entities/${name}`)).filter(
                value => typeof value === 'function' && 'useDataSource' in value
            )
        );
    database.setOptions({ entities });
    try {
        await database.initialize();
        await redis.connect();
    } catch (error) {
        if (database.isInitialized) {
            await database.destroy();
        }
        redis.disconnect();
        await admin.query(`DROP DATABASE ${databaseName}`);
        await admin.end();
        throw error;
    }
    const clearCache = async () => {
        const raw = redis.duplicate({ keyPrefix: '', lazyConnect: true });
        try {
            const keys = await raw.keys(`luogu-perf:${suffix}:*`);
            if (keys.length) {
                await raw.del(...keys);
            }
        } finally {
            raw.disconnect();
        }
    };
    return {
        ...runtime,
        database,
        redis,
        queries,
        warnings,
        clearCache,
        async close() {
            await clearCache();
            redis.disconnect();
            await database.destroy();
            await admin.query(`DROP DATABASE ${databaseName}`);
            await admin.end();
        }
    };
}
