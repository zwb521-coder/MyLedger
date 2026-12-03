import { useEffect, useState } from 'react';
import { Modal } from './finance-ui';

export interface ExportFile {
  filename: string;
  content: string;
  type: string;
}
export function FileActions({ file }: { file: ExportFile }) {
  const [url, setUrl] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(new Blob([file.content], { type: file.type }));
    setUrl(objectUrl);
    setError('');
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return (
    <div className="file-actions">
      <p className="field-help">
        文件已生成：{file.filename}。包含导出的原始数据和金额，请下载或通过系统分享保存。
      </p>
      <div className="stage6-actions">
        {url && (
          <>
            <a className="button button-primary" href={url} download={file.filename}>
              下载文件
            </a>
            <a className="button button-secondary" href={url} target="_blank" rel="noreferrer">
              打开文件
            </a>
          </>
        )}
        <button
          className="button button-secondary"
          onClick={async () => {
            setError('');
            try {
              const output = new File([file.content], file.filename, { type: file.type });
              if (!navigator.share || !navigator.canShare?.({ files: [output] })) {
                setError('当前浏览器不支持文件分享，请使用下载或打开文件。');
                return;
              }
              await navigator.share({ files: [output], title: file.filename });
            } catch (failure) {
              setError(
                (failure as Error).name === 'AbortError'
                  ? '已取消分享，仍可下载或打开文件。'
                  : '系统分享失败，请使用下载或打开文件。',
              );
            }
          }}
        >
          系统分享
        </button>
      </div>
      {error && (
        <p className="field-help" role="status">
          {error}
        </p>
      )}
    </div>
  );
}
export function FileDialog({ file, onClose }: { file: ExportFile; onClose: () => void }) {
  return (
    <Modal title="导出文件" onClose={onClose}>
      <FileActions file={file} />
    </Modal>
  );
}
