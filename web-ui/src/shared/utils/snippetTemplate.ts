export interface CmdSnippetItem {
  id: string;
  snippet_title: string;
  category_label: string;
  command_body: string;
  scope_type: 'PRIVATE' | 'SHARED';
  owner_user_id: string;
  owner_username: string;
  is_enabled: boolean;
  usage_count: number;
  last_used_at: string | null;
  remark: string;
  created_at: string;
  updated_at: string;
}

export interface TemplateVariable {
  name: string;
  defaultValue: string;
}

export const SNIPPET_CATEGORY_PRESETS = [
  '日常巡检',
  '日志排查',
  '网络诊断',
  '磁盘排查',
  '容器运维',
  '服务管理',
  '默认分组',
] as const;

export const SNIPPET_SCOPE_LABELS: Record<'PRIVATE' | 'SHARED', string> = {
  PRIVATE: '我的命令',
  SHARED: '团队共享',
};

/**
 * 匹配 {{varName}} 或 {{varName:defaultValue}}，要求变量名以字母/下划线/中文开头，
 * 自动忽略 Go Template（如 {{.Names}}）等非变量语法。
 */
const TEMPLATE_VAR_REGEX = /\{\{([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\-\u4e00-\u9fa5]*)(?::([^}]*))?\}\}/g;

export function extractTemplateVariables(text: string): TemplateVariable[] {
  const seen = new Map<string, string>();
  const re = new RegExp(TEMPLATE_VAR_REGEX.source, 'g');
  let match: RegExpExecArray | null = re.exec(text);
  while (match !== null) {
    const name = match[1] ?? '';
    const def = match[2] ?? '';
    if (name && !seen.has(name)) {
      seen.set(name, def);
    }
    match = re.exec(text);
  }
  return Array.from(seen.entries()).map(([name, defaultValue]) => ({ name, defaultValue }));
}

export function renderTemplateCommand(text: string, values: Record<string, string>): string {
  return text.replace(TEMPLATE_VAR_REGEX, (_full, name: string, def?: string) => {
    const val = values[name];
    if (val !== undefined && val !== '') return val;
    if (def !== undefined && def !== '') return def;
    return `{{${name}}}`;
  });
}

export function joinSnippetCommands(commands: string[]): string {
  const cleaned = commands.map((c) => c.trim()).filter(Boolean);
  if (cleaned.length <= 1) return cleaned[0] ?? '';
  // 若任意一条是多行脚本则用换行拼接，单行命令用 && 顺序衔接
  const hasMultiline = cleaned.some((c) => c.includes('\n'));
  return hasMultiline ? cleaned.join('\n') : cleaned.join(' && ');
}

