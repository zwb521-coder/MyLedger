import { usePwa } from './PwaProvider';
import { Card, SectionHeading } from '../shared/ui';
export function PwaPage() {
  const pwa = usePwa();
  return (
    <div className="page-stack pwa-page">
      <a href="#/settings" className="text-link">
        返回设置
      </a>
      <Card>
        <SectionHeading title="安装与离线" />
        <p>MyLedger {__MYLEDGER_VERSION__}</p>
        <p className="pwa-build">构建 {__MYLEDGER_BUILD__}</p>
        <p role="status">
          {import.meta.env.DEV
            ? '开发环境：离线缓存未启用'
            : pwa.ready
              ? '离线资源已准备，可离线重新打开此站点'
              : '离线资源尚未准备，请保持联网完成下载'}
        </p>
        <p>{pwa.standalone ? '当前以独立应用窗口运行' : '当前在浏览器中运行'}</p>
        {pwa.installable && (
          <button className="button button-primary" onClick={() => void pwa.install()}>
            安装 MyLedger
          </button>
        )}
        <div className="stage6-actions">
          <button
            className="button button-secondary"
            disabled={pwa.checking}
            onClick={() => void pwa.check()}
          >
            {pwa.checking ? '正在检查…' : '检查应用更新'}
          </button>
          {pwa.available && (
            <button className="button button-primary" onClick={pwa.update}>
              更新应用
            </button>
          )}
        </div>
        {pwa.error && pwa.details && (
          <details className="pwa-diagnostics">
            <summary>离线检查详情</summary>
            <pre>{pwa.details}</pre>
          </details>
        )}
      </Card>
      <Card>
        <h2>iPhone / iPad</h2>
        <p>
          用 Safari 打开本站，点“分享”，再选“添加到主屏幕”；如有“作为网页 App 打开”选项，请启用。
        </p>
        <p>
          Windows 可用 Edge 的地址栏安装按钮或“应用 →
          将此站点作为应用安装”。其他浏览器可继续通过网页使用。
        </p>
      </Card>
      <Card>
        <h2>离线使用与数据保护</h2>
        <p>
          完成首次下载后，可离线查看账本、记账、管理预算和处理周期待办。离线期间的云同步操作保存在本机队列，下次打开应用并联网后重试。
        </p>
        <p>
          登录、注册、密码重置和首次从云端下载需要联网。iOS
          关闭应用后不保证后台运行，周期提醒请在应用内查看。
        </p>
        <p>
          缓存只包含公开的应用文件；账户、交易和待同步队列存入独立的本地数据库。浏览器清理网站数据、系统回收存储或卸载应用可能丢失本地数据，请定期导出
          JSON 备份。网页与主屏幕应用的数据是否共享取决于系统，请在安装后核对账本。
        </p>
        <a className="button button-secondary" href="#/settings/data">
          前往备份账本
        </a>
      </Card>
    </div>
  );
}
