import React from 'react';
import { COLORS, SP } from '../theme/tokens';
import { fontFamilyMono } from '../theme/fonts';

/**
 * A styled terminal window with faux chrome, in the dashboard's amber-on-near-
 * black phosphor universe (corner-bracket framing like .panel, mono type).
 * Title-bar dots use the status channel hues, not real macOS traffic lights.
 */
export const TerminalWindow: React.FC<{
  title?: string;
  width?: number;
  children: React.ReactNode;
  fontSize?: number;
}> = ({ title = 'aladeen — session telemetry', width = 1340, children, fontSize = 27 }) => {
  return (
    <div
      style={{
        width,
        background: COLORS.recess,
        border: `1px solid rgba(255,176,0,0.22)`,
        boxShadow:
          '0 0 0 1px rgba(255,176,0,0.06), 0 30px 90px rgba(0,0,0,0.65), inset 0 0 40px rgba(0,0,0,0.55)',
        position: 'relative',
        fontFamily: fontFamilyMono,
      }}
    >
      {/* corner ticks (panel framing) */}
      <CornerTicks />
      {/* title bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: SP[3],
          padding: `${SP[2]}px ${SP[4]}px`,
          borderBottom: `1px solid rgba(255,176,0,0.18)`,
          background: COLORS.surface,
        }}
      >
        <div style={{ display: 'flex', gap: 8 }}>
          <Dot color={COLORS.danger} />
          <Dot color={COLORS.warn} />
          <Dot color={COLORS.ok} />
        </div>
        <span
          style={{
            color: COLORS.dim,
            fontSize: 15,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
          }}
        >
          {title}
        </span>
        <span style={{ marginLeft: 'auto', color: COLORS.dim, fontSize: 13, letterSpacing: '0.1em' }}>
          127.0.0.1 · LOCAL
        </span>
      </div>
      {/* body */}
      <div
        style={{
          padding: `${SP[5]}px ${SP[6]}px ${SP[6]}px`,
          fontSize,
          lineHeight: 1.55,
          color: COLORS.primary,
          minHeight: 120,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {children}
      </div>
    </div>
  );
};

const Dot: React.FC<{ color: string }> = ({ color }) => (
  <span
    style={{
      width: 13,
      height: 13,
      borderRadius: '50%',
      background: color,
      boxShadow: `0 0 6px ${color}88`,
      display: 'inline-block',
    }}
  />
);

const CornerTicks: React.FC = () => {
  const c = COLORS.dim;
  const base: React.CSSProperties = {
    position: 'absolute',
    width: 12,
    height: 12,
    borderColor: c,
    borderStyle: 'solid',
    borderWidth: 0,
    pointerEvents: 'none',
  };
  return (
    <>
      <span style={{ ...base, top: -1, left: -1, borderTopWidth: 1, borderLeftWidth: 1 }} />
      <span style={{ ...base, top: -1, right: -1, borderTopWidth: 1, borderRightWidth: 1 }} />
      <span style={{ ...base, bottom: -1, left: -1, borderBottomWidth: 1, borderLeftWidth: 1 }} />
      <span style={{ ...base, bottom: -1, right: -1, borderBottomWidth: 1, borderRightWidth: 1 }} />
    </>
  );
};

/** A shell prompt line: amber `$` + dim path + the (typed) command. */
export const PromptLine: React.FC<{
  children: React.ReactNode;
  cwd?: string;
}> = ({ children, cwd = '~' }) => (
  <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
    <span style={{ color: COLORS.running }}>{cwd}</span>
    <span style={{ color: COLORS.accent }}> $ </span>
    <span style={{ color: COLORS.accent }}>{children}</span>
  </div>
);
