import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ready } from '@dela-agent/sdk/client';
import { Button } from '@kynthos/ui/Button';
import { ErrorText } from '@kynthos/ui/ErrorText';
import { Field } from '@kynthos/ui/Field';
import { Textarea } from '@kynthos/ui/Textarea';
import { pageApi } from '../api';
import './style.css';

const root = createRoot(document.getElementById('root')!);
root.render(<p className="p-6 text-ink-2">正在读取速记…</p>);
try {
  const api = pageApi(await ready);
  const saved = await api.backend.call<string>('read');
  root.render(<Note api={api} saved={saved} />);
} catch (error) {
  root.render(
    <ErrorText role="alert" className="p-6">
      {String(error)}
    </ErrorText>,
  );
}

function Note({ api, saved }: { api: ReturnType<typeof pageApi>; saved: string }) {
  const [text, setText] = useState(saved);
  const [last, setLast] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setSaving(true);
    setError('');
    try {
      await api.backend.call('save', text);
      setLast(text);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-6">
      <h1 className="mb-6 text-xl font-semibold">{api.host.app.name}</h1>
      <Field label="速记" error={error || undefined}>
        <Textarea
          id="note"
          maxLength={4000}
          className="min-h-56 w-full resize-y leading-relaxed"
          placeholder="记下一个想法…"
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value);
            setError('');
          }}
        />
      </Field>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span role="status" className="text-sm text-ink-2">
          {last !== text ? '尚未保存' : last ? '已保存' : '可输入 4000 字'}
        </span>
        <Button type="button" isLoading={saving} disabled={last === text} onClick={save}>
          {saving ? '保存中…' : '保存'}
        </Button>
      </div>
    </main>
  );
}
