import { Component } from 'react';
import type { ReactNode } from 'react';
import { updateSafety } from '../pwa/changes';
export class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <section className="card" role="alert">
        <h2>此页面暂时无法打开</h2>
        <p>请确认网络及应用文件完整后重试。已有账本仍保留。</p>
        <button
          className="button button-primary"
          onClick={() => {
            const safety = updateSafety();
            if (safety.busy) return;
            if (
              !safety.dirty ||
              confirm('重新加载会放弃未保存的表单和草稿，已保存账本会保留。确定继续？')
            )
              location.reload();
          }}
        >
          重新加载应用
        </button>
      </section>
    ) : (
      this.props.children
    );
  }
}
