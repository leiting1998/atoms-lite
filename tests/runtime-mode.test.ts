import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../server/app.js';
test('missing database configuration fails startup instead of falling back to SQLite',async()=>{const old=process.env.DATABASE_URL;delete process.env.DATABASE_URL;try{await assert.rejects(createApp(),/DATABASE_URL/)}finally{if(old!==undefined)process.env.DATABASE_URL=old}});
test('production requires explicit origin',async()=>{const mode=process.env.NODE_ENV,origin=process.env.APP_ORIGIN;process.env.NODE_ENV='production';delete process.env.APP_ORIGIN;try{await assert.rejects(createApp(),/APP_ORIGIN/)}finally{if(mode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=mode;if(origin===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=origin}});
