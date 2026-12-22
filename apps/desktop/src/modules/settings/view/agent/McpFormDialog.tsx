import { useState } from 'react';
import { Button } from '@kynthos/ui/Button';
import { Checkbox } from '@kynthos/ui/Checkbox';
import { Input } from '@kynthos/ui/Input';
import { Textarea } from '@kynthos/ui/Textarea';
import { SegmentedControl } from '@kynthos/ui/SegmentedControl';
import type { McpServerView, McpTransportConfig } from '@dela-agent/platform/protocol/capabilities';
import { mcpUpdatePatch, parseMcpForm } from './mcp-logic';
import { ErrorText } from '@kynthos/ui/ErrorText';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@kynthos/ui/Dialog';
import { Field } from '@kynthos/ui/Field';
import { capabilitiesClient } from '../../../chat/view';
import { errorMessage } from '@dela-agent/platform/contract';

export type McpEditState = { mode: 'create' } | { mode: 'edit'; server: McpServerView } | null;

const codeAreaClass = 'min-h-20 resize-y py-2 font-mono text-xs';
const transports = ['stdio', 'http'] as const;
const transportLabels = { stdio: '本地命令', http: '远程地址' };
const secretHint = '请求头和环境变量在本机加密保存。请勿把密钥写在地址或命令参数中。';

export function McpFormDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: Exclude<McpEditState, null>;
  onClose: () => void;
  onSaved: (views: McpServerView[]) => void;
}) {
  const isEdit = editing.mode === 'edit';
  const hasHeaders = isEdit && editing.server.hasHeaders;
  const [transport, setTransport] = useState<McpTransportConfig['transport']>(
    isEdit ? editing.server.transport : 'stdio',
  );
  const [name, setName] = useState(isEdit ? editing.server.name : '');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [envText, setEnvText] = useState('');
  const [url, setUrl] = useState('');
  const [headersText, setHeadersText] = useState('');
  const [clearHeaders, setClearHeaders] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!window.dela || busy) return;
    const parsed = parseMcpForm(
      {
        transport,
        name,
        command,
        argsText,
        envText,
        url,
        headersText: clearHeaders ? '' : headersText,
      },
      { isEdit },
    );
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError(null);
    const saveServer = async () => {
      const views = isEdit
        ? await capabilitiesClient.updateMcpServer({
            id: editing.server.id,
            patch: mcpUpdatePatch(parsed.value, clearHeaders),
          })
        : await capabilitiesClient.addMcpServer(parsed.value);
      onSaved(views);
      onClose();
    };
    try {
      await saveServer();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };

  return (
    <Dialog onOpenChange={(open) => !open && !busy && onClose()} open>
      <DialogContent hasCloseButton={false} className="max-w-md max-h-9/10">
        <DialogTitle>{isEdit ? `编辑 ${editing.server.name}` : '添加 MCP 服务器'}</DialogTitle>
        <DialogDescription>
          {isEdit
            ? editing.server.hasLogin
              ? '改名、更换地址或填写 Authorization 请求头会退出当前登录。'
              : hasHeaders
                ? '换地址会清除原请求头。如有需要，请重新填写。'
                : '留空的连接字段保持原值。已启用的服务器保存后会重连。'
            : transport === 'stdio'
              ? '以 stdio 方式启动本地命令进程，为 Agent 提供外部工具；保存后自动连接。'
              : '通过 Streamable HTTP 连接。使用 OAuth 时无需填写授权请求头，保存后在服务器旁点击登录。'}
        </DialogDescription>
        <form
          className="mt-4 grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {!isEdit && (
            <SegmentedControl
              aria-label="连接方式"
              options={transports.map((value) => ({ value, label: transportLabels[value] }))}
              onValueChange={(next) => setTransport(next as McpTransportConfig['transport'])}
              value={transport}
            />
          )}
          <Field label="名称">
            <Input
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              placeholder="weather"
              required
              value={name}
            />
          </Field>
          {transport === 'stdio' ? (
            <>
              <Field label="command">
                <Input
                  autoComplete="off"
                  onChange={(event) => setCommand(event.target.value)}
                  placeholder={isEdit ? '留空保持不变' : 'npx'}
                  required={!isEdit}
                  spellCheck={false}
                  value={command}
                />
              </Field>
              <Field label="参数（每行一个）">
                <Textarea
                  className={codeAreaClass}
                  onChange={(event) => setArgsText(event.target.value)}
                  placeholder={'-y\n@modelcontextprotocol/server-weather'}
                  rows={3}
                  spellCheck={false}
                  value={argsText}
                />
              </Field>
              <Field
                label="环境变量（每行 KEY=VALUE）"
                hint={<>子进程默认继承 Dela 进程的环境变量；{secretHint}</>}
              >
                <Textarea
                  className={codeAreaClass}
                  onChange={(event) => setEnvText(event.target.value)}
                  placeholder={'WEATHER_API_KEY=…'}
                  rows={3}
                  spellCheck={false}
                  value={envText}
                />
              </Field>
            </>
          ) : (
            <>
              <Field
                label="地址"
                hint={hasHeaders && editing.server.hasLogin && '更换地址也会清除旧请求头。'}
              >
                <Input
                  autoComplete="off"
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder={isEdit ? '留空保持不变' : 'https://example.com/mcp'}
                  required={!isEdit}
                  spellCheck={false}
                  value={url}
                />
              </Field>
              <Field label="请求头（每行 Name: value）" hint={secretHint}>
                <Textarea
                  className={codeAreaClass}
                  disabled={clearHeaders}
                  onChange={(event) => setHeadersText(event.target.value)}
                  placeholder={
                    clearHeaders
                      ? '保存后清除'
                      : hasHeaders
                        ? '地址不变时，留空保留原值，填写则全部替换'
                        : 'Authorization: Bearer …'
                  }
                  rows={3}
                  spellCheck={false}
                  value={clearHeaders ? '' : headersText}
                />
              </Field>
              {hasHeaders && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={clearHeaders}
                    onCheckedChange={(next) => setClearHeaders(next === true)}
                  />
                  清除已保存的请求头
                </label>
              )}
            </>
          )}
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-end gap-2">
            <Button disabled={busy} onClick={onClose} variant="ghost">
              取消
            </Button>
            <Button disabled={busy} type="submit">
              {busy ? '处理中…' : '保存'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
