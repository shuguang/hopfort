import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Code,
  Code2,
  Eye,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Redo2,
  Underline,
  Undo2,
} from 'lucide-react';
import * as React from 'react';

import { cn } from '@/shared/utils/cn';

export interface RichTextEditorHandle {
  insertText: (text: string) => void;
}

export interface RichTextEditorProps {
  id?: string;
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  /** 展开模式（如弹窗全屏时自动拉高编辑区域） */
  expanded?: boolean;
  placeholder?: string;
}

interface ToolbarBtnProps {
  active?: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolbarBtn({ active, disabled, title, onClick, children }: ToolbarBtnProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      data-tooltip={title}
      aria-label={title}
      className={cn(
        'inline-flex h-7 w-7 items-center justify-center rounded text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))] disabled:pointer-events-none disabled:opacity-40',
        active && 'bg-[hsl(var(--primary)/0.14)] text-[hsl(var(--primary))]',
      )}
    >
      {children}
    </button>
  );
}

/**
 * 轻量级富文本编辑器（基于 Tiptap，支持可视化编辑与 HTML 源码即时切换，
 * 并暴露 `insertText` 供外部变量标签在当前光标处一键插入占位符）。
 */
export const RichTextEditor = React.forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    { id, value, onChange, disabled = false, invalid = false, expanded = false },
    ref,
  ) {
    const [mode, setMode] = React.useState<'visual' | 'source'>('visual');
    const sourceRef = React.useRef<HTMLTextAreaElement | null>(null);
    const syncingFromEditorRef = React.useRef(false);

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          heading: { levels: [2, 3] },
          link: { openOnClick: false },
        }),
        Table.configure({ resizable: false }),
        TableRow,
        TableHeader,
        TableCell,
      ],
      content: value,
      editable: !disabled,
      onUpdate: ({ editor: ed }) => {
        syncingFromEditorRef.current = true;
        onChange(ed.getHTML());
      },
    });

    React.useEffect(() => {
      if (!editor) return;
      editor.setEditable(!disabled);
    }, [editor, disabled]);

    React.useEffect(() => {
      if (!editor) return;
      if (syncingFromEditorRef.current) {
        syncingFromEditorRef.current = false;
        return;
      }
      if (editor.getHTML() !== value) {
        editor.commands.setContent(value, { emitUpdate: false });
      }
    }, [editor, value]);

    React.useImperativeHandle(
      ref,
      () => ({
        insertText: (token: string) => {
          if (mode === 'source') {
            const el = sourceRef.current;
            if (!el) {
              onChange(`${value}${token}`);
              return;
            }
            const start = el.selectionStart ?? value.length;
            const end = el.selectionEnd ?? value.length;
            const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
            onChange(next);
            window.requestAnimationFrame(() => {
              el.focus();
              el.setSelectionRange(start + token.length, start + token.length);
            });
            return;
          }
          if (editor) {
            editor.chain().focus().insertContent(token).run();
          }
        },
      }),
      [editor, mode, onChange, value],
    );

    const switchMode = (next: 'visual' | 'source') => {
      if (next === mode) return;
      if (next === 'visual' && editor) {
        editor.commands.setContent(value, { emitUpdate: false });
      }
      setMode(next);
    };

    return (
      <div
        id={id}
        className={cn(
          'overflow-hidden rounded-[var(--radius)] border bg-[hsl(var(--background))] transition-colors focus-within:ring-2 focus-within:ring-[hsl(var(--primary))]',
          invalid
            ? 'border-[hsl(var(--danger))] focus-within:ring-[hsl(var(--danger)/0.35)]'
            : 'border-[hsl(var(--border))]',
          disabled && 'opacity-70',
        )}
      >
        {/* 紧凑单行工具栏 */}
        <div className="flex flex-wrap items-center justify-between gap-1 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.35)] px-2 py-1">
          <div className="flex flex-wrap items-center gap-0.5">
            <ToolbarBtn
              title="粗体"
              active={mode === 'visual' && editor?.isActive('bold')}
              disabled={disabled || mode !== 'visual' || !editor}
              onClick={() => editor?.chain().focus().toggleBold().run()}
            >
              <Bold className="h-3.5 w-3.5" />
            </ToolbarBtn>
            <ToolbarBtn
              title="斜体"
              active={mode === 'visual' && editor?.isActive('italic')}
              disabled={disabled || mode !== 'visual' || !editor}
              onClick={() => editor?.chain().focus().toggleItalic().run()}
            >
              <Italic className="h-3.5 w-3.5" />
            </ToolbarBtn>
            <ToolbarBtn
              title="下划线"
              active={mode === 'visual' && editor?.isActive('underline')}
              disabled={disabled || mode !== 'visual' || !editor}
              onClick={() => editor?.chain().focus().toggleUnderline().run()}
            >
              <Underline className="h-3.5 w-3.5" />
            </ToolbarBtn>
            <ToolbarBtn
              title="小标题"
              active={mode === 'visual' && editor?.isActive('heading', { level: 3 })}
              disabled={disabled || mode !== 'visual' || !editor}
              onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
            >
              <Heading3 className="h-3.5 w-3.5" />
            </ToolbarBtn>

            <span className="mx-1 h-4 w-px bg-[hsl(var(--border))]" />

            <ToolbarBtn
              title="无序列表"
              active={mode === 'visual' && editor?.isActive('bulletList')}
              disabled={disabled || mode !== 'visual' || !editor}
              onClick={() => editor?.chain().focus().toggleBulletList().run()}
            >
              <List className="h-3.5 w-3.5" />
            </ToolbarBtn>
            <ToolbarBtn
              title="有序列表"
              active={mode === 'visual' && editor?.isActive('orderedList')}
              disabled={disabled || mode !== 'visual' || !editor}
              onClick={() => editor?.chain().focus().toggleOrderedList().run()}
            >
              <ListOrdered className="h-3.5 w-3.5" />
            </ToolbarBtn>
            <ToolbarBtn
              title="行内代码"
              active={mode === 'visual' && editor?.isActive('code')}
              disabled={disabled || mode !== 'visual' || !editor}
              onClick={() => editor?.chain().focus().toggleCode().run()}
            >
              <Code className="h-3.5 w-3.5" />
            </ToolbarBtn>

            <span className="mx-1 h-4 w-px bg-[hsl(var(--border))]" />

            <ToolbarBtn
              title="撤销"
              disabled={disabled || mode !== 'visual' || !editor?.can().undo()}
              onClick={() => editor?.chain().focus().undo().run()}
            >
              <Undo2 className="h-3.5 w-3.5" />
            </ToolbarBtn>
            <ToolbarBtn
              title="重做"
              disabled={disabled || mode !== 'visual' || !editor?.can().redo()}
              onClick={() => editor?.chain().focus().redo().run()}
            >
              <Redo2 className="h-3.5 w-3.5" />
            </ToolbarBtn>
          </div>

          <div className="inline-flex items-center rounded border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => switchMode('visual')}
              className={cn(
                'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 transition-colors',
                mode === 'visual'
                  ? 'bg-[hsl(var(--primary)/0.14)] font-medium text-[hsl(var(--primary))]'
                  : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              <Eye className="h-3 w-3" />
              可视化
            </button>
            <button
              type="button"
              onClick={() => switchMode('source')}
              className={cn(
                'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 transition-colors',
                mode === 'source'
                  ? 'bg-[hsl(var(--primary)/0.14)] font-medium text-[hsl(var(--primary))]'
                  : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
              )}
            >
              <Code2 className="h-3 w-3" />
              源码
            </button>
          </div>
        </div>

        {/* 编辑区 */}
        {mode === 'visual' ? (
          <div
            className={cn(
              'hopfort-rte overflow-y-auto px-3 py-2.5',
              expanded ? 'min-h-[340px] max-h-[52vh]' : 'min-h-[150px] max-h-[210px]',
            )}
          >
            <EditorContent editor={editor} />
          </div>
        ) : (
          <textarea
            ref={sourceRef}
            rows={expanded ? 16 : 7}
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={cn(
              'block w-full resize-none bg-transparent p-2.5 font-mono text-xs leading-relaxed focus:outline-none',
              expanded ? 'min-h-[340px] max-h-[52vh]' : 'min-h-[150px] max-h-[210px]',
            )}
          />
        )}
      </div>
    );
  },
);
