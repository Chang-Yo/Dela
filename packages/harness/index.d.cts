/** 一进程只运行一个实例。data 专用于本实例，project 是模型工具实际工作的目录。 */
export function startHarness(options: {
  data: string;
  project?: string;
  onEvent?: (channel: string, payload: unknown) => void;
  /** 禁用宿主提供的网页请求。模型连接和 Bash 仍可访问网络。 */
  offline?: boolean;
}): Promise<{
  version: number;
  projectId: string | null;
  call(name: string, input: unknown): unknown;
  close(): Promise<void>;
}>;
