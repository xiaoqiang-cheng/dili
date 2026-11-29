import test from 'node:test';
import assert from 'node:assert/strict';
import { availability } from './capability.ts';

const backend = (over: Record<string, unknown> = {}, caps: Record<string, unknown> = {}) => ({ id: 'claude', label: 'Claude Code', installed: true, capabilities: { terminal: true, resume: true, fork: true, discovery: true, graphicalChat: true, autoMode: true, mcp: true, ...caps }, ...over }) as never;

test('every unavailable feature names its reason; available ones have none', () => {
  assert.deepEqual(availability('fork', undefined), { ok: false, reason: '后端信息尚未加载' });
  assert.equal(availability('fork', backend({ installed: false })).reason, '未安装 Claude Code');
  assert.deepEqual(availability('fork', backend()), { ok: true });
  assert.equal(availability('fork', backend({}, { fork: false })).reason, 'Claude Code 不支持 Fork');
  assert.equal(availability('fork', backend(), { backend: 'claude', nativeSessionId: null, forkPending: false }).reason, '需要先启动原生会话并完成初始化');
  assert.equal(availability('graphicalChat', backend(), undefined, true).reason, '演示模式不连接原生会话');
  assert.equal(availability('graphicalChat', backend({}, { graphicalChat: false })).ok, false);
  assert.equal(availability('images', backend({ id: 'dsh', label: 'DeepSeek Harness' })).reason, 'DeepSeek Harness 图形对话暂不支持图片，请在原生界面粘贴');
  assert.deepEqual(availability('images', backend()), { ok: true });
  assert.equal(availability('autoMode', backend({}, { autoMode: false })).ok, false);
  assert.equal(availability('mcp', backend({}, { mcp: false })).reason, 'Claude Code 不支持按会话注入 Dili 工具，嘀哩改读原生记录');
});
