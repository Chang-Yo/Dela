// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { MessageComments } from './message-comments';
import { PromptInputChip, PromptInputSubmit } from './prompt-input';
import { QueuedMessages } from './queued-messages';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  await act(async () => createRoot(host).render(node));
  return host;
}

it('提交按钮：不可发送时禁用，停止态触发 onStop', async () => {
  const onSend = vi.fn();
  const onStop = vi.fn();
  const idle = await render(
    <PromptInputSubmit
      onSend={onSend}
      onStop={onStop}
      sendable={false}
      sendTitle="发送"
      stoppable={false}
    />,
  );
  expect(idle.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!.disabled).toBe(true);

  const running = await render(
    <PromptInputSubmit onSend={onSend} onStop={onStop} sendable sendTitle="发送" stoppable />,
  );
  await act(async () => running.querySelector<HTMLButtonElement>('button')!.click());
  expect(onStop).toHaveBeenCalledOnce();
  expect(onSend).not.toHaveBeenCalled();
});

it('可通过附件上的按钮移除对应文件', async () => {
  const onRemove = vi.fn();
  const host = await render(
    <PromptInputChip
      icon={null}
      label="notes.pdf"
      detail="12 KB"
      onRemove={onRemove}
      removeLabel="移除附件 notes.pdf"
    />,
  );
  const remove = host.querySelector<HTMLButtonElement>('button[aria-label="移除附件 notes.pdf"]')!;
  await act(async () => remove.click());
  expect(onRemove).toHaveBeenCalledOnce();
});

it('排队消息：有 onWithdraw 才出现撤回按钮', async () => {
  const onWithdraw = vi.fn();
  const without = await render(<QueuedMessages messages={['a']} />);
  expect(without.querySelector('button')).toBeNull();

  const withWithdraw = await render(
    <QueuedMessages messages={['a', 'b']} onWithdraw={onWithdraw} />,
  );
  await act(async () => withWithdraw.querySelector('button')!.click());
  expect(onWithdraw).toHaveBeenCalledOnce();
});

it('批注气泡里可以逐条编辑和移除', async () => {
  const onChange = vi.fn();
  const items = [
    { quote: '第一段', comment: '原评论' },
    { quote: '第二段', comment: '' },
  ];
  const host = await render(<MessageComments comments={items} onChange={onChange} />);
  await act(async () => host.querySelector<HTMLButtonElement>('button')!.click());
  const button = (label: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  await act(async () => button('编辑第 1 条批注').click());
  const field = document.querySelector('textarea')!;
  expect(field.value).toBe('原评论');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      '新评论',
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('确认').click());
  expect(onChange).toHaveBeenLastCalledWith([{ quote: '第一段', comment: '新评论' }, items[1]]);
  await act(async () => button('移除第 2 条批注').click());
  expect(onChange).toHaveBeenLastCalledWith([items[0]]);
});
