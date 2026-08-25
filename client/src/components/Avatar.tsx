import { useState } from 'react';
import { cn } from './ui';

const PALETTE = ['#6366f1', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#ef4444'];

function colorFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export function Avatar({
  name,
  url,
  size = 32,
  className,
}: {
  name: string;
  url?: string | null;
  size?: number;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size };
  if (url && !broken) {
    return <img src={url} alt={name} style={style} onError={() => setBroken(true)} className={cn('rounded-full object-cover bg-zinc-800', className)} />;
  }
  const initials = name.slice(0, 2).toUpperCase();
  return (
    <span
      style={{ ...style, backgroundColor: colorFor(name), fontSize: size * 0.38 }}
      className={cn('inline-flex items-center justify-center rounded-full font-bold text-white select-none', className)}
    >
      {initials}
    </span>
  );
}
