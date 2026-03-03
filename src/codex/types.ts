export interface CodexRunOptions {
  prompt: string;
  threadId?: string;
  cwd?: string;
  model?: string | null;
  sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access';
  approvalPolicy?: 'untrusted' | 'on-failure' | 'on-request' | 'never';
  timeout?: number;
}

export interface CodexResult {
  threadId: string;
  output: string;
  success: boolean;
  error?: string;
  durationMs: number;
}

export interface CodexClientConfig {
  mode: 'sdk' | 'exec';
  model?: string | null;
  sandbox: string;
  approvalPolicy: string;
  cwd: string;
}
