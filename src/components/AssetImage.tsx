import { useEffect, useState } from 'react';
import type { Asset } from '../types';

interface AssetImageProps {
  asset: Asset;
  alt: string;
  className?: string;
  width?: number;
  height?: number;
}

export function AssetImage({ asset, alt, className, width = 1200, height = 800 }: AssetImageProps) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(asset.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [asset.blob]);
  if (!url) return <div className={`image-placeholder ${className || ''}`} role="img" aria-label={alt} />;
  return <img className={className} src={url} alt={alt} width={width} height={height} />;
}
