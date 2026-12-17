// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MailAccountForm } from './MailAccountForm';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function fill(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  await act(async () =>
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
}

it('connects a preset account with the preset servers only when the address is on its domain', async () => {
  const onSubmit = vi.fn();
  await act(async () =>
    root.render(<MailAccountForm error={null} onSubmit={onSubmit} submit={null} />),
  );
  await fill('input[type=email]', 'me@example.com');
  await fill('input[type=password]', 'pw');
  await submit();
  expect(onSubmit).not.toHaveBeenCalled();

  await fill('input[type=email]', ' Me@SJTU.edu.cn ');
  await submit();
  expect(onSubmit).toHaveBeenCalledWith({
    address: 'Me@SJTU.edu.cn',
    password: 'pw',
    server: {
      imapHost: 'mail.sjtu.edu.cn',
      imapPort: 993,
      smtpHost: 'mail.sjtu.edu.cn',
      smtpPort: 465,
    },
  });
});

it('选择其他邮箱后使用用户填写的服务器，不继承交大预设', async () => {
  const onSubmit = vi.fn();
  await act(async () =>
    root.render(<MailAccountForm error={null} onSubmit={onSubmit} submit={null} />),
  );
  const other = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === '其他邮箱',
  )!;
  await act(async () => other.click());
  await fill('input[type=email]', 'me@example.com');
  await fill('input[type=password]', 'pw');
  await fill('[aria-label="IMAP 服务器地址"]', 'imap.example.com');
  await fill('[aria-label="SMTP 服务器地址"]', 'smtp.example.com');
  await fill('[aria-label="SMTP 服务器端口"]', '2465');
  await submit();
  expect(onSubmit).toHaveBeenCalledWith({
    address: 'me@example.com',
    password: 'pw',
    server: {
      imapHost: 'imap.example.com',
      imapPort: 993,
      smtpHost: 'smtp.example.com',
      smtpPort: 2465,
    },
  });
});
