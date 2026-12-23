//! 基于 vt100 虚拟终端状态机的命令提取器（防 Tab 补全、退格修正与历史翻页绕过）。

/// 同步跟踪远端 PTY 输出屏幕状态，在用户按下回车前还原屏幕光标行上的最终命令。
pub struct VtCommandTracker {
    parser: vt100::Parser,
}

impl VtCommandTracker {
    pub fn new(rows: u16, cols: u16) -> Self {
        Self {
            parser: vt100::Parser::new(rows.max(1), cols.max(1), 0),
        }
    }

    pub fn resize(&mut self, rows: u16, cols: u16) {
        self.parser.set_size(rows.max(1), cols.max(1));
    }

    /// 喂入远端服务器回显的 PTY 字节流。
    pub fn process_output(&mut self, bytes: &[u8]) {
        self.parser.process(bytes);
    }

    /// 当前是否处于全屏备用缓冲区（如 vim / top / less）。
    pub fn is_alternate_screen(&self) -> bool {
        self.parser.screen().alternate_screen()
    }

    /// 提取当前光标所在行去除 Shell 提示符（如 `root@host:~# `、`user$ `、`> `）后的完整命令。
    pub fn current_command(&self) -> String {
        let screen = self.parser.screen();
        if screen.alternate_screen() {
            // 全屏交互应用（vim/less/top）中不提取 Shell 命令
            return String::new();
        }

        let (row, _col) = screen.cursor_position();
        let (_, cols) = screen.size();
        let mut line = String::with_capacity(usize::from(cols));
        for c in 0..cols {
            if let Some(cell) = screen.cell(row, c) {
                line.push_str(&cell.contents());
            }
        }
        strip_shell_prompt(line.trim_end())
    }
}

/// 从终端行首剥离常见 Shell Prompt（`# `、`$ `、`> `、`% `）。
fn strip_shell_prompt(line: &str) -> String {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    for marker in ["# ", "$ ", "% ", "> "] {
        if let Some(pos) = trimmed.find(marker) {
            // 仅把较短前缀当作 Prompt，避免误切命令参数中的符号
            if pos <= 80 {
                return trimmed[pos + marker.len()..].trim().to_owned();
            }
        }
    }
    trimmed.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restores_command_after_backspace_and_tab_completion() {
        let mut tracker = VtCommandTracker::new(24, 120);
        // 模拟远端回显 Prompt + 输入 rm -rx + 退格修正为 f + Tab 补全 /tmp/test_block
        tracker.process_output(b"root@prod-web-01:~# rm -rx\x08f /tmp/test_block");
        assert_eq!(tracker.current_command(), "rm -rf /tmp/test_block");
    }

    #[test]
    fn ignores_alternate_screen_apps() {
        let mut tracker = VtCommandTracker::new(24, 80);
        tracker.process_output(b"\x1b[?1049hvim content");
        assert_eq!(tracker.current_command(), "");
    }
}
