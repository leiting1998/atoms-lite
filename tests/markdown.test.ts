import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Markdown} from '../src/components/Markdown.js';
test('Builder markdown renders formatting and keeps executable input inert',()=>{
const html=renderToStaticMarkup(React.createElement(Markdown,{text:'# 标题\n\n**功能蓝图**\n\n- 新建任务\n- 编辑任务\n\n```js\nconst x = 1;\n```\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))'}));
assert.match(html,/<h1>标题<\/h1>/);assert.match(html,/<strong>功能蓝图<\/strong>/);assert.match(html,/<li>新建任务<\/li>/);assert.match(html,/<pre><code>const x = 1;/);assert.ok(!html.includes('<script>'));assert.ok(!html.includes('href="javascript:'));
});
