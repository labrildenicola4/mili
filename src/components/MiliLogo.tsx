'use client';

import React from 'react';

interface MiliLogoProps {
  size?: number;
  alt?: string;
  variant?: 'badge' | 'hero';
}

export function MiliLogo({
  size = 40,
  alt = 'Mili mascot',
  variant = 'badge',
}: MiliLogoProps) {
  const isHero = variant === 'hero';

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: isHero ? Math.round(size * 0.32) : Math.round(size * 0.28),
        overflow: 'hidden',
        flexShrink: 0,
        background: isHero
          ? 'radial-gradient(circle at 50% 20%, rgba(196, 163, 90, 0.2), rgba(5, 8, 6, 0.96) 72%)'
          : 'radial-gradient(circle at 50% 24%, rgba(196, 163, 90, 0.16), rgba(5, 8, 6, 0.96) 72%)',
        border: `1px solid ${isHero ? 'rgba(196, 163, 90, 0.14)' : 'rgba(196, 163, 90, 0.18)'}`,
        boxShadow: isHero
          ? '0 0 30px rgba(196, 163, 90, 0.14)'
          : '0 0 16px rgba(196, 163, 90, 0.14)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <img
        src="/mili-fullbodydark.png"
        alt={alt}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          objectFit: isHero ? 'contain' : 'cover',
          objectPosition: isHero ? 'center center' : 'center 26%',
          transform: isHero ? 'scale(1.08)' : 'scale(1.18)',
        }}
      />
    </div>
  );
}
