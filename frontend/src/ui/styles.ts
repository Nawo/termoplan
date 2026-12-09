import { css } from "lit";

/**
 * Design tokens of the mockup mapped onto Home Assistant theme variables, so the cards follow the
 * active theme (light or dark) and user themes.
 */
export const tokens = css`
  :host {
    --tp-ink: var(--primary-text-color, #16202b);
    --tp-muted: var(--secondary-text-color, #5a6777);
    --tp-line: var(--divider-color, #dce2e9);
    --tp-surface: var(--ha-card-background, var(--card-background-color, #fff));
    --tp-surface-2: var(--secondary-background-color, #eaeef3);
    --tp-accent: var(--primary-color, #03a9f4);
    --tp-accent-ink: var(--text-primary-color, #fff);
    --tp-heat: var(--state-climate-heat-color, var(--deep-orange-color, #ff6f22));
    --tp-now: var(--accent-color, #ff9800);
    --tp-cold: var(--blue-color, #2196f3);
    /* Neutral between cold and warm, visible on both light and dark cards. */
    --tp-mid: color-mix(in srgb, var(--secondary-text-color, #727272) 35%, var(--tp-surface));
    --tp-warm: var(--deep-orange-color, #ff6f22);
    --tp-radius: 10px;
  }
`;

/** Controls shared by the cards: buttons, chips, inputs, boxes. */
export const controls = css`
  .seg {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 2px;
    background: var(--tp-surface-2);
    border-radius: 10px;
    padding: 3px;
  }
  .seg button {
    border: 0;
    background: transparent;
    padding: 6px 11px;
    border-radius: 8px;
    cursor: pointer;
    color: var(--tp-muted);
    font-weight: 500;
    white-space: nowrap;
    font-size: 13px;
  }
  .seg button[aria-selected="true"],
  .seg button[aria-pressed="true"] {
    background: var(--tp-surface);
    color: var(--tp-ink);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
  }
  .seg.days button {
    padding: 5px 9px;
  }
  @media (pointer: coarse) {
    .seg button {
      padding: 8px 12px;
    }
  }
  * {
    box-sizing: border-box;
  }
  [hidden] {
    display: none !important;
  }
  /* Read by screen readers, not shown. */
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  button,
  input {
    font: inherit;
    color: inherit;
  }
  :focus-visible {
    outline: 2px solid var(--tp-accent);
    outline-offset: 2px;
  }
  .num-font {
    font-variant-numeric: tabular-nums;
  }
  .sub {
    color: var(--tp-muted);
    font-size: 13px;
  }
  .btn {
    border: 1px solid var(--tp-line);
    background: var(--tp-surface);
    border-radius: 9px;
    padding: 6px 12px;
    cursor: pointer;
    font-weight: 500;
  }
  .btn:hover {
    border-color: var(--tp-muted);
  }
  .btn.primary {
    background: var(--tp-accent);
    border-color: var(--tp-accent);
    color: var(--tp-accent-ink);
  }
  .btn.link {
    border: 0;
    background: none;
    color: var(--tp-muted);
    text-decoration: underline;
    padding: 4px;
  }
  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--tp-line);
    border-radius: 99px;
    padding: 4px 10px;
    cursor: pointer;
    background: var(--tp-surface);
    font-size: 12.5px;
  }
  .chip input {
    accent-color: var(--tp-accent);
    margin: 0;
  }
  .box {
    border: 1px solid var(--tp-line);
    border-radius: 12px;
    padding: 12px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    align-content: start;
    min-width: 0;
  }
  .box-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  h3 {
    font-weight: 500;
    font-size: 14.5px;
    margin: 0;
  }
  .notice {
    padding: 10px 12px;
    border-radius: var(--tp-radius);
    background: var(--tp-surface-2);
    font-size: 13px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    align-items: center;
  }
  .notice.warn {
    border-left: 3px solid var(--warning-color, #ffa600);
  }
  .notice.error {
    border-left: 3px solid var(--error-color, #db4437);
  }
  @media (pointer: coarse) {
    .btn {
      padding: 9px 14px;
    }
    .chip {
      padding: 7px 12px;
    }
  }
`;

/** The room chips, shared by both cards. */
export const roomControls = css`
  /* The chips with the card's tools at the right; aligned with the first row of chips. */
  .topline {
    display: flex;
    align-items: flex-start;
    gap: 8px 10px;
  }
  .topline .roomlist {
    flex: 1;
    min-width: 0;
  }
  .topline .help-btn {
    margin-top: 2px;
  }
  .roomlist {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .rbtn {
    position: relative;
    max-width: 100%;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    border: 1px solid var(--tp-line);
    background: var(--tp-surface);
    border-radius: 10px;
    padding: 6px 11px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 500;
  }
  .rbtn .rn {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rbtn:hover {
    border-color: var(--tp-muted);
  }
  .rbtn[aria-checked="true"],
  .rbtn[aria-pressed="true"] {
    border-color: var(--rc);
    box-shadow: inset 0 0 0 1.5px var(--rc);
    font-weight: 600;
  }
  /* A room off the overview's chart: a hollow dot, full contrast (and its glow) kept. */
  .rbtn[aria-pressed="false"] .dot {
    background: transparent;
    box-shadow: inset 0 0 0 2px var(--rc);
  }
  /* Heating: the chip fills with a glow in the room's colour. */
  .rbtn.heating {
    background: color-mix(in srgb, var(--rc) 22%, var(--tp-surface));
  }
  .rbtn .tv {
    font-size: 12px;
    color: var(--tp-muted);
    font-variant-numeric: tabular-nums;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--rc);
    flex: none;
    display: inline-block;
  }
  @media (pointer: coarse) {
    .rbtn {
      padding: 8px 12px;
    }
  }
`;
