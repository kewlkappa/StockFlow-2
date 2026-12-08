import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { getPhoto } from '@/lib/photoDb';

interface CoverThumbProps {
  photoId?: string;
  alt: string;
  size?: number;
}

export function CoverThumb({ photoId, alt, size = 40 }: CoverThumbProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!photoId) {
      setUrl(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    getPhoto(photoId)
      .then((rec) => {
        if (!active || !rec?.blob) return;
        objectUrl = URL.createObjectURL(rec.blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photoId]);

  if (url) {
    return (
      <img
        src={url}
        alt={alt}
        width={size}
        height={size}
        className="shrink-0 rounded-lg border object-cover"
        style={{
          width: size,
          height: size,
          borderColor: 'var(--sf-line)',
          background: 'var(--sf-soft)',
        }}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-lg border"
      style={{
        width: size,
        height: size,
        borderColor: 'var(--sf-line)',
        background: 'var(--sf-soft)',
        color: 'var(--sf-subtle)',
      }}
    >
      <Package size={Math.round(size * 0.45)} />
    </div>
  );
}
