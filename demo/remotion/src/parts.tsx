import React from 'react';
import { Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, MONO, SANS } from './theme';

/** Seconds since the start of the video. Scenes are not nested in sequences, so one clock serves all. */
export function useSeconds(): number {
  return useCurrentFrame() / useVideoConfig().fps;
}

const SMOOTH = Easing.bezier(0.16, 1, 0.3, 1);
export const MOVE = Easing.bezier(0.65, 0, 0.2, 1);

/** 0 before `at`, 1 after `at + seconds`. */
export function rise(now: number, at: number, seconds = 0.5, easing = SMOOTH): number {
  return interpolate(now, [at, at + seconds], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing });
}

export const Appear: React.FC<{ at: number; children: React.ReactNode; style?: React.CSSProperties; from?: number }> = ({ at, children, style, from = 22 }) => {
  const shown = rise(useSeconds(), at);
  return <div style={{ ...style, opacity: shown, translate: `0px ${(1 - shown) * from}px` }}>{children}</div>;
};

export const Typed: React.FC<{ at: number; text: string; speed?: number }> = ({ at, text, speed = 28 }) => {
  const now = useSeconds();
  const count = Math.max(0, Math.min(text.length, Math.floor((now - at) * speed)));
  const typing = count < text.length && now >= at - 0.4;
  return (
    <span>
      {text.slice(0, count)}
      <span style={{ position: 'absolute', width: '0.6em', height: '1.3em', background: typing ? C.amber : 'transparent' }} />
      {/* Reserves the full width so nothing below moves while typing. */}
      <span style={{ visibility: 'hidden' }}>{text.slice(count)}</span>
    </span>
  );
};

export const Window: React.FC<{ title: string; width: number; height: number; children: React.ReactNode }> = ({ title, width, height, children }) => (
  <div style={{ width, height, background: C.window, border: `2px solid ${C.line}`, borderRadius: 16, overflow: 'hidden', boxShadow: '0 40px 90px rgba(0,0,0,0.45)' }}>
    <div style={{ height: 76, background: C.bar, display: 'flex', alignItems: 'center', padding: '0 36px', fontFamily: SANS, fontWeight: 700, fontSize: 36, color: C.text }}>{title}</div>
    <div style={{ padding: '32px 60px 32px 36px', fontFamily: MONO, fontSize: 32, lineHeight: 1.42, color: C.text }}>{children}</div>
  </div>
);

export const Prompt: React.FC<{ at: number; text: string; speed?: number }> = ({ at, text, speed }) => (
  <div style={{ display: 'flex', gap: 20, fontWeight: 600 }}>
    <span style={{ color: C.amber }}>&gt;</span>
    <span><Typed at={at} text={text} speed={speed} /></span>
  </div>
);

export const Mark: React.FC<{ pass: boolean; size: number }> = ({ pass, size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={pass ? C.pass : C.fail} strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>
    <path d={pass ? 'M4 12.5 L10 18.5 L20 6' : 'M6 6 L18 18 M18 6 L6 18'} />
  </svg>
);
