import {test} from 'node:test';import assert from 'node:assert/strict';import {assertCriteria,assertCases} from '../shared/validation.js';
const criteria=[{id:'add',requirement:'新增任务',kind:'interaction' as const,interaction:'填写并添加',outcome:'列表显示新任务'}];
test('reject empty and duplicate criteria',()=>{assert.throws(()=>assertCriteria([]));assert.throws(()=>assertCriteria([...criteria,...criteria]))});
test('interaction cannot be accepted by title only',()=>{assert.throws(()=>assertCases(criteria,[{criterionId:'add',steps:[{op:'assertText',selector:'h1',expected:'Tasks'}]}]))});
test('accept interaction and observable result',()=>{assertCases(criteria,[{criterionId:'add',steps:[{op:'fill',selector:'input',value:'test'},{op:'click',selector:'button'},{op:'assertText',selector:'ul',expected:'test'}]}])});
