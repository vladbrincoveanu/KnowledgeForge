import React from 'react';

export default function KFLogo({ height }: { height?: number }) {
  return (
    <span className="kf-logo">
      <img
        src="/favicon.svg"
        loading="lazy"
        width={height ?? 32}
        height={height ?? 32}
        alt=""
      />
      KnowledgeForge
    </span>
  );
}
