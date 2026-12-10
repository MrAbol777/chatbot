import { useState } from 'react';
import './ChatTeachingVisuals.css';

type TeachingImage = { title: string; source: string; preview: string };

function readTeachingUrl(value: unknown, host: string, pathname: RegExp): string {
  if (typeof value !== 'string' || value.length > 1024) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === host && !url.port
      && !url.username && !url.password && !url.search && !url.hash && pathname.test(url.pathname)
      ? url.href : '';
  } catch {
    return '';
  }
}

function readTeachingImages(content: string): TeachingImage[] {
  try {
    if (content.length > 5000) return [];
    const images: unknown = JSON.parse(content);
    if (!Array.isArray(images)) return [];
    const read: TeachingImage[] = [];
    for (const candidate of images.slice(0, 2)) {
      if (!candidate || typeof candidate !== 'object' || typeof candidate.title !== 'string') continue;
      const title = candidate.title.trim().slice(0, 150);
      const source = readTeachingUrl(candidate.source, 'commons.wikimedia.org', /^\/wiki\/File(?::|%3a)[^/]+$/i);
      const preview = readTeachingUrl(candidate.preview, 'upload.wikimedia.org', /^\/wikipedia\/commons\/(?:thumb\/)?[\w/%().,+!~=-]+\.(?:jpe?g|png|webp)$/i);
      if (title && source && preview) read.push({ title, source, preview });
    }
    return read;
  } catch {
    return [];
  }
}

function TeachingImageCard({ image }: { image: TeachingImage }) {
  const [unavailable, setUnavailable] = useState(false);
  return (
    <figure className="chat-teaching-image">
      {unavailable ? null : (
        <img
          src={image.preview}
          alt={image.title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setUnavailable(true)}
        />
      )}
      <figcaption>
        <a href={image.source} target="_blank" rel="noopener noreferrer">
          <bdi>{image.title}</bdi>
          <span>ویکی‌مدیا کامنز</span>
        </a>
      </figcaption>
    </figure>
  );
}

export function TeachingImages({ content }: { content: string }) {
  const images = readTeachingImages(content);
  if (!images.length) return null;
  return (
    <div className="chat-teaching-images" dir="rtl" role="group" aria-label="تصاویر مرتبط با توضیح">
      {images.map(image => <TeachingImageCard key={image.source} image={image} />)}
    </div>
  );
}

export function TeachingFlow({ content }: { content: string }) {
  const lines = content.trim().split(/\r?\n/);
  if (lines.length < 2 || lines.length > 8 || content.length > 2000) return null;
  const steps = lines.map(line => {
    const separator = line.indexOf('|');
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
  });
  if (steps.some(([label, detail], index) => !lines[index].includes('|') || !label || !detail || label.length > 80 || detail.length > 180)) return null;

  return (
    <figure className="chat-teaching-flow" dir="rtl" aria-label="روند مرحله‌به‌مرحله">
      <ol>
        {steps.map(([label, detail], index) => (
          <li key={index}>
            <strong><bdi>{label}</bdi></strong>
            <span dir="auto">{detail}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
