import pg from 'pg';
import {databaseUrl} from '../server/database.js';
import { readFileSync, readdirSync } from 'node:fs';
const url = process.env.MIGRATION_DATABASE_URL;
if (!url)
    throw Error('MIGRATION_DATABASE_URL is required');
const client = new pg.Client({ connectionString: databaseUrl(url), ssl: process.env.DATABASE_SSL === 'disable' && process.env.NODE_ENV !== 'production' ? false : { rejectUnauthorized: true, ca: readFileSync(process.env.DATABASE_CA_FILE || 'server/certs/supabase-ca.crt', 'utf8') } });
await client.connect();
try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(995001)');
    await client.query('CREATE TABLE IF NOT EXISTS public.atoms_schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
    for (const file of readdirSync('supabase/migrations').filter(x => x.endsWith('.sql')).sort()) {
        if ((await client.query('SELECT name FROM public.atoms_schema_migrations WHERE name=$1', [file])).rowCount)
            continue;
        await client.query(readFileSync('supabase/migrations/' + file, 'utf8'));
        await client.query('INSERT INTO public.atoms_schema_migrations(name) VALUES($1)', [file]);
        console.log('Applied', file);
    }
    await client.query('COMMIT');
}
catch (e) {
    await client.query('ROLLBACK');
    throw e;
}
finally {
    await client.end();
}
