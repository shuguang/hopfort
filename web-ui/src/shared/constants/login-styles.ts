export const LOGIN_STYLE_KEY = 'hopfort_login_style';
export const DEFAULT_LOGIN_STYLE_ID = 'T';

export interface LoginStyle {
  /** 内部样式标识（与 login.css 选择器保持兼容） */
  id: string;
  /** 面向用户的顺序编号（A ~ H） */
  code: string;
  label: string;
  layout: 'center' | 'split' | 'panel' | 'card';
  heading?: string;
}

export const LOGIN_STYLES = [
  { id: 'T', code: 'A', label: '浅色网络', layout: 'card', heading: '登录工作台' },
  { id: 'U', code: 'B', label: '极简留白', layout: 'center' },
  { id: 'W', code: 'C', label: '横向双栏', layout: 'panel', heading: '登录' },
  { id: 'P', code: 'D', label: '访问节点', layout: 'split', heading: '账号登录' },
  { id: 'O', code: 'E', label: '深色居中', layout: 'center' },
  { id: 'B', code: 'F', label: '层叠曲面', layout: 'center' },
  { id: 'K', code: 'G', label: '云端机房', layout: 'split', heading: '登录工作台' },
  { id: 'G', code: 'H', label: '几何棱镜', layout: 'card', heading: '登录工作台' },
] satisfies [LoginStyle, ...LoginStyle[]];

export function resolveLoginStyle(id: string | null | undefined, fallbackId?: string): LoginStyle {
  return (
    LOGIN_STYLES.find((item) => item.id === id) ??
    LOGIN_STYLES.find((item) => item.id === fallbackId) ??
    LOGIN_STYLES.find((item) => item.id === DEFAULT_LOGIN_STYLE_ID) ??
    LOGIN_STYLES[0]
  );
}
