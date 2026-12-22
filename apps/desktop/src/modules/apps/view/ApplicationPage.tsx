import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { channel } from '@dela-agent/sdk/channel';
import { errorMessage, subscribe } from '@dela-agent/platform/contract';
import { Button } from '@kynthos/ui/Button';
import { Spinner } from '@kynthos/ui/Spinner';
import type { Navigate } from '../../../../../../host/module';
import { appsContract, type AppPage, type AppTarget } from '../contract';
import { appsClient, useApps } from './client';

function Surface({ page }: { page: AppPage }) {
  const [register] = useState(() => (frame: HTMLIFrameElement | null) => {
    if (!frame) return;
    const { token } = page;
    const { port1, port2 } = new MessageChannel();
    const rpc = channel(
      (message) => port1.postMessage(message),
      (method, input) => appsClient.request({ token, method, input }),
      () => {},
    );
    port1.onmessage = (event) => rpc.receive(event.data);
    const unsubscribe = subscribe(appsContract, window.dela?.bridge, 'pageEvent', (event) => {
      if (event.token === token) port1.postMessage({ topic: event.topic, value: event.value });
    });
    let connected = false;
    const connect = () => {
      connected = true;
      frame.contentWindow?.postMessage(
        { type: 'dela.connect', app: page.app, params: page.params },
        '*',
        [port2],
      );
    };
    frame.addEventListener('load', connect, { once: true });
    return () => {
      frame.removeEventListener('load', connect);
      unsubscribe();
      rpc.close();
      port1.close();
      if (connected) void appsClient.close(token).catch(() => {});
    };
  });
  return (
    <iframe
      title={page.app.name}
      key={page.token}
      ref={register}
      className="h-full w-full border-0"
      src={page.url}
      sandbox="allow-scripts"
      allow="fullscreen"
      referrerPolicy="no-referrer"
    />
  );
}

export default function ApplicationPage({
  target,
  navigate,
}: {
  target: AppTarget;
  navigate: Navigate;
}) {
  const list = useApps();
  const app = list.data?.find((a) => a.id === target.id && a.enabled);
  const page = useQuery({
    queryKey: ['apps', 'open', app?.instance, target],
    queryFn: () => appsClient.open(target),
    enabled: !!app,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  if (page.data && app) return <Surface key={page.data.token} page={page.data} />;
  if (list.isLoading || page.isLoading)
    return (
      <div className="grid h-full place-items-center">
        <Spinner />
      </div>
    );
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-sm text-ink-2">
      {page.error ? errorMessage(page.error) : '应用已停用或移除'}
      <Button variant="outline" onClick={() => navigate({ page: 'apps' })}>
        管理应用
      </Button>
    </div>
  );
}
