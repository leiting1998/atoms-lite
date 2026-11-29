import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';
import { readFileSync } from 'node:fs';
export type Tx = pg.PoolClient;
// URL sslmode options must not override the explicit certificate-verifying TLS policy.
export function databaseUrl(value:string){const url=new URL(value);for(const key of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(key);return url.toString()}
export class Database {
    readonly pool: pg.Pool;
    constructor(url: string) {
        if (!url)
            throw Error('DATABASE_URL is required');
        this.pool = new pg.Pool({ connectionString: databaseUrl(url), max: 4, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000,
            ssl: process.env.DATABASE_SSL === 'disable' && process.env.NODE_ENV !== 'production' ? false : { rejectUnauthorized: true, ca: readFileSync(process.env.DATABASE_CA_FILE || 'server/certs/supabase-ca.crt', 'utf8') } });
        if (process.env.VERCEL)
            attachDatabasePool(this.pool);
        this.pool.on('error', () => console.error('Database pool connection failed'));
    }
    async transaction<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
        const tx = await this.pool.connect();
        let broken = false;
        try {
            await tx.query('BEGIN');
            await tx.query("SET LOCAL statement_timeout='5s'");
            await tx.query("SET LOCAL lock_timeout='2s'");
            const result = await run(tx);
            await tx.query('COMMIT');
            return result;
        }
        catch (e) {
            try {
                await tx.query('ROLLBACK');
            }
            catch {
                broken = true;
            }
            throw e;
        }
        finally {
            tx.release(broken);
        }
    }
    close() { return this.pool.end(); }
}
