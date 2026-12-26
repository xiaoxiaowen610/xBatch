import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import type { Asset } from '../types';

export function AssetDownload({ asset, label = '保存图片' }: { asset: Asset; label?: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(asset.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [asset.blob]);
  if (!url) return null;
  return <a className="button button-small" href={url} download={asset.name || `X-Batch-${asset.id}`} title="下载原图；手机浏览器可存储到文件或相册"><Download size={14} />{label}</a>;
}
